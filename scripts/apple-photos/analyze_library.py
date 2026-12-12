"""Batched whole-library Apple Photos analysis pipeline.

Scores photos in 3-month windows (newest to oldest), exports ~1024px JPEG
derivatives for local review, clusters near-duplicates by perceptual hash,
and segments each batch into trips by time gaps and dominant place.

Usage:
  python3 scripts/apple-photos/analyze_library.py next
  python3 scripts/apple-photos/analyze_library.py next --vision --gap-days 5
  python3 scripts/apple-photos/analyze_library.py status

Run `analyze_library.py next` in the background while reviewing the previous
batch with `scripts/apple-photos/review.py`.
"""

import argparse
import base64
import calendar
import json
import math
import os
import shutil
import sys
import urllib.error
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from export_folder import to_capped_jpeg  # noqa: E402

DEFAULT_ANALYSIS_DIR = Path("analysis")
DEFAULT_MONTHS = 3
DEFAULT_MAX_EDGE = 1024
DEFAULT_GAP_DAYS = 4.0
DEFAULT_SEGMENT_MAX_KM = 150.0
DEFAULT_PHASH_DISTANCE = 8
OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses"
DEFAULT_VISION_MODEL = "gpt-4.1-mini"
VISION_TIMEOUT_SECONDS = 30
VISION_PROMPT = (
    "Rate this photograph's overall aesthetic and photographic quality from 0 to 100 "
    "for a personal travel photography gallery. Consider composition, lighting, subject "
    "clarity, mood, and storytelling. Penalize accidental shots, screenshots, heavy blur, "
    "and cluttered framing. Provide a brief one-sentence rationale."
)

# Precomputed 32x32 1D DCT-II basis matrix for 64-bit perceptual hashing.
_DCT_N = 32
_DCT_K = np.arange(_DCT_N, dtype=np.float64)[:, None]
_DCT_X = np.arange(_DCT_N, dtype=np.float64)[None, :]
_DCT_BASIS = np.cos(math.pi * (2.0 * _DCT_X + 1.0) * _DCT_K / (2.0 * _DCT_N))


def to_utc(dt):
    """Normalize a datetime (naive or aware) to UTC."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def parse_iso_utc(value):
    return to_utc(datetime.fromisoformat(value))


def subtract_months(dt, months):
    """Subtract calendar months from a datetime, clamping day to month length."""
    total_months = dt.year * 12 + (dt.month - 1) - months
    year = total_months // 12
    month = total_months % 12 + 1
    day = min(dt.day, calendar.monthrange(year, month)[1])
    return dt.replace(year=year, month=month, day=day)


def load_env_local(root=None):
    """Populate unset environment variables from .env.local if present."""
    env_path = Path(root if root is not None else REPO_ROOT) / ".env.local"
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] in ('"', "'"):
            quote = value[0]
            end_quote = value.find(quote, 1)
            value = value[1:end_quote] if end_quote != -1 else value[1:]
        elif "#" in value:
            value = value.split("#", 1)[0].strip()
        if key and key not in os.environ:
            os.environ[key] = value


def read_state(analysis_dir):
    state_path = Path(analysis_dir) / "state.json"
    if not state_path.is_file():
        return {"cursor": None, "exhausted": False, "batches": []}
    return json.loads(state_path.read_text(encoding="utf-8"))


def write_json_atomic(path, payload):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    tmp_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    tmp_path.replace(path)


def extract_place_parts(photo):
    """Extract {'label', 'country'} from osxphotos photo.place for display and segmentation."""
    place = getattr(photo, "place", None)
    if place is None:
        return {"label": None, "country": None}

    names = getattr(place, "names", None)
    city = None
    country = None
    if names is not None:
        if isinstance(names, dict):
            cities = names.get("city") or []
            countries = names.get("country") or []
        else:
            cities = getattr(names, "city", None) or []
            countries = getattr(names, "country", None) or []
        city = next((c.strip() for c in cities if isinstance(c, str) and c.strip()), None)
        country = next((c.strip() for c in countries if isinstance(c, str) and c.strip()), None)

    if city and country:
        label = f"{city}, {country}"
    elif city:
        label = city
    elif country:
        label = country
    else:
        full_name = getattr(place, "name", None)
        label = full_name.strip() if isinstance(full_name, str) and full_name.strip() else None
    return {"label": label, "country": country}


def haversine_km(lat1, lon1, lat2, lon2):
    """Great-circle distance in km between two WGS84 coordinates."""
    radius = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(a))


def select_next_window(photos, cursor, months=DEFAULT_MONTHS):
    """Select the next non-empty backward window of eligible photos.

    Returns (window_start, window_end, selected_photos, exhausted).
    """
    if months < 1:
        raise ValueError("months must be a positive integer")
    eligible = [
        (to_utc(photo.date), photo)
        for photo in photos
        if getattr(photo, "isphoto", False)
        and not getattr(photo, "intrash", False)
        and getattr(photo, "date", None) is not None
    ]
    if not eligible:
        return None, None, [], True

    earliest_dt = min(dt for dt, _ in eligible)
    if cursor is None:
        window_end = max(dt for dt, _ in eligible)
        include_end = True
    else:
        window_end = parse_iso_utc(cursor)
        include_end = False

    while True:
        has_remaining = any(
            (dt <= window_end if include_end else dt < window_end)
            for dt, _ in eligible
        )
        if not has_remaining:
            return None, None, [], True

        window_start = subtract_months(window_end, months)
        selected = [
            photo
            for dt, photo in eligible
            if dt >= window_start and (dt <= window_end if include_end else dt < window_end)
        ]
        if selected:
            more_older = any(dt < window_start for dt, _ in eligible)
            return window_start, window_end, selected, not more_older

        if window_start <= earliest_dt:
            return None, None, [], True
        window_end = window_start
        include_end = False


def find_local_thumbnail(photo):
    """Return the largest existing local derivative/thumbnail path for an iCloud-only photo."""
    candidates = getattr(photo, "path_derivatives", None) or []
    existing = []
    for candidate in candidates:
        path = Path(candidate)
        if path.is_file():
            existing.append((path.stat().st_size, path))
    if not existing:
        return None
    existing.sort(key=lambda item: item[0], reverse=True)
    return existing[0][1]


def export_derivative(photo, thumbs_dir, max_edge=DEFAULT_MAX_EDGE, skip_download=False, exporter_cls=None, options_cls=None):
    """Export a ~1024px JPEG derivative into thumbs_dir.

    Returns (target_path, scored_from_thumbnail).
    """
    thumbs_dir = Path(thumbs_dir)
    thumbs_dir.mkdir(parents=True, exist_ok=True)
    target = thumbs_dir / f"{photo.uuid}.jpg"
    is_missing = bool(getattr(photo, "ismissing", False))

    if is_missing and skip_download:
        local_thumb = find_local_thumbnail(photo)
        if local_thumb is not None:
            to_capped_jpeg(local_thumb, target, max_edge)
            return target, True
        raise RuntimeError("iCloud-only photo has no local thumbnail and --skip-download is set")

    if exporter_cls is None or options_cls is None:
        from osxphotos import ExportOptions, PhotoExporter
        exporter_cls = exporter_cls or PhotoExporter
        options_cls = options_cls or ExportOptions

    staging = thumbs_dir / ".staging" / photo.uuid
    staging.mkdir(parents=True, exist_ok=True)
    try:
        options = options_cls(
            convert_to_jpeg=True,
            jpeg_quality=0.85,
            edited=bool(getattr(photo, "hasadjustments", False)),
            download_missing=is_missing,
            use_photos_export=is_missing,
            overwrite=True,
        )
        exported = []
        export_error = None
        try:
            exported = exporter_cls(photo).export(str(staging), options=options).exported
        except Exception as err:
            export_error = err

        if exported:
            to_capped_jpeg(Path(exported[0]), target, max_edge)
            return target, False

        # Fall back to Photos' cached local derivative/thumbnail if full download was unavailable.
        local_thumb = find_local_thumbnail(photo)
        if local_thumb is not None:
            to_capped_jpeg(local_thumb, target, max_edge)
            return target, True

        if export_error is not None:
            raise export_error
        raise RuntimeError("Photos did not export a file and no local thumbnail is available")
    finally:
        shutil.rmtree(staging, ignore_errors=True)
        staging_root = thumbs_dir / ".staging"
        if staging_root.exists() and not any(staging_root.iterdir()):
            staging_root.rmdir()


def compute_phash(image):
    """Compute a 64-bit DCT perceptual hash as a 16-char lowercase hex string."""
    gray = image.convert("L").resize((_DCT_N, _DCT_N), Image.Resampling.LANCZOS)
    pixels = np.asarray(gray, dtype=np.float64)
    dct = _DCT_BASIS @ pixels @ _DCT_BASIS.T
    low = dct[:8, :8].flatten()
    median = float(np.median(low[1:]))
    bits = 0
    for idx, val in enumerate(low):
        if val > median:
            bits |= 1 << (63 - idx)
    return f"{bits:016x}"


def phash_distance(hash_a, hash_b):
    """Hamming distance between two 16-char hex perceptual hashes."""
    return (int(hash_a, 16) ^ int(hash_b, 16)).bit_count()


def score_image(image_path, scored_from_thumbnail=False):
    """Score a JPEG derivative for blur, exposure clipping, colorfulness, and pHash."""
    with Image.open(image_path) as raw:
        img = ImageOps.exif_transpose(raw).convert("RGB")
        phash = compute_phash(img)

        # Resize to <= 512px long edge for fast, resolution-consistent metrics.
        work = img.copy()
        work.thumbnail((512, 512), Image.Resampling.BILINEAR)
        rgb = np.asarray(work, dtype=np.float64)
        gray = np.asarray(work.convert("L"), dtype=np.float64)

    # Blur: 3x3 discrete Laplacian variance (higher = sharper).
    if gray.shape[0] >= 3 and gray.shape[1] >= 3:
        lap = (
            gray[:-2, 1:-1]
            + gray[2:, 1:-1]
            + gray[1:-1, :-2]
            + gray[1:-1, 2:]
            - 4.0 * gray[1:-1, 1:-1]
        )
        blur = float(np.var(lap))
    else:
        blur = 0.0

    # Exposure clipping ratios.
    highlight_clip = float(np.mean(gray >= 250.0))
    shadow_clip = float(np.mean(gray <= 5.0))
    exposure_clip = highlight_clip + shadow_clip

    # Colorfulness (Hasler & Süsstrunk, 2003).
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    rg = r - g
    yb = 0.5 * (r + g) - b
    std_root = math.sqrt(float(np.var(rg)) + float(np.var(yb)))
    mean_root = math.sqrt(float(np.mean(rg)) ** 2 + float(np.mean(yb)) ** 2)
    colorfulness = std_root + 0.3 * mean_root

    sharpness_pts = 45.0 * min(1.0, math.log1p(max(0.0, blur)) / math.log1p(600.0))
    exposure_pts = 30.0 * max(0.0, 1.0 - exposure_clip * 2.5)
    color_pts = 25.0 * min(1.0, colorfulness / 65.0)
    heuristic_score = round(min(100.0, max(0.0, sharpness_pts + exposure_pts + color_pts)), 1)

    flags = []
    if blur < 60.0:
        flags.append("blurry")
    if highlight_clip > 0.15:
        flags.append("overexposed")
    if shadow_clip > 0.25:
        flags.append("underexposed")
    if colorfulness < 12.0:
        flags.append("low-color")
    if scored_from_thumbnail:
        flags.append("thumbnail-only")

    return {
        "scores": {
            "blur": round(blur, 2),
            "exposureClipRatio": round(exposure_clip, 4),
            "highlightClipRatio": round(highlight_clip, 4),
            "shadowClipRatio": round(shadow_clip, 4),
            "colorfulness": round(colorfulness, 2),
            "heuristicScore": heuristic_score,
            "aestheticScore": heuristic_score,
        },
        "qualityFlags": flags,
        "phash": phash,
    }


def score_image_vision(image_path, api_key, model=DEFAULT_VISION_MODEL, opener=None):
    """Score a derivative using OpenAI Responses API structured output (pattern from lib/media/enrichment.ts)."""
    encoded = base64.b64encode(Path(image_path).read_bytes()).decode("ascii")
    payload = {
        "model": model,
        "store": False,
        "input": [
            {
                "role": "user",
                "content": [
                    {"type": "input_text", "text": VISION_PROMPT},
                    {
                        "type": "input_image",
                        "image_url": f"data:image/jpeg;base64,{encoded}",
                        "detail": "low",
                    },
                ],
            }
        ],
        "text": {
            "format": {
                "type": "json_schema",
                "name": "photo_aesthetic_score",
                "strict": True,
                "schema": {
                    "type": "object",
                    "additionalProperties": False,
                    "properties": {
                        "aestheticScore": {"type": "number"},
                        "rationale": {"type": "string"},
                    },
                    "required": ["aestheticScore", "rationale"],
                },
            }
        },
    }
    request = urllib.request.Request(
        OPENAI_RESPONSES_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    fetch = opener or urllib.request.urlopen
    with fetch(request, timeout=VISION_TIMEOUT_SECONDS) as response:
        body = json.loads(response.read().decode("utf-8"))

    output_text = body.get("output_text")
    if not isinstance(output_text, str):
        for item in body.get("output") or []:
            for part in item.get("content") or []:
                if isinstance(part.get("text"), str):
                    output_text = part["text"]
                    break
            if isinstance(output_text, str):
                break
    if not isinstance(output_text, str):
        raise RuntimeError("OpenAI response did not contain structured output")

    parsed = json.loads(output_text)
    score = float(parsed["aestheticScore"])
    score = round(min(100.0, max(0.0, score)), 1)
    rationale = str(parsed.get("rationale", "")).strip()[:300]
    return {"visionScore": score, "visionRationale": rationale}


def cluster_duplicates(photo_records, max_distance=DEFAULT_PHASH_DISTANCE):
    """Assign duplicateGroup IDs to near-duplicate clusters using single-linkage pHash clustering."""
    count = len(photo_records)
    parent = list(range(count))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    hashes = [int(record["phash"], 16) for record in photo_records]
    for i in range(count):
        for j in range(i + 1, count):
            if (hashes[i] ^ hashes[j]).bit_count() <= max_distance:
                union(i, j)

    groups = {}
    for i in range(count):
        root = find(i)
        groups.setdefault(root, []).append(i)

    # Order multi-photo groups deterministically by earliest photo index.
    multi_groups = [indices for indices in groups.values() if len(indices) >= 2]
    multi_groups.sort(key=lambda indices: indices[0])

    for record in photo_records:
        record["duplicateGroup"] = None

    for group_num, indices in enumerate(multi_groups, start=1):
        group_id = f"dup-{group_num}"
        best_idx = max(
            indices,
            key=lambda idx: (photo_records[idx]["scores"]["aestheticScore"], -idx),
        )
        for idx in indices:
            photo_records[idx]["duplicateGroup"] = group_id
            if idx != best_idx and "near-duplicate" not in photo_records[idx]["qualityFlags"]:
                photo_records[idx]["qualityFlags"].append("near-duplicate")


def _has_place_info(record):
    return bool(record.get("country")) or (
        record.get("latitude") is not None and record.get("longitude") is not None
    )


def segment_photos(photo_records, gap_days=DEFAULT_GAP_DAYS, max_km=DEFAULT_SEGMENT_MAX_KM):
    """Sort photos by date and split into trip segments.

    A new segment starts when consecutive photos are more than gap_days apart,
    when the country changes, or when the photo is more than max_km from the
    previous located photo (e.g. a same-country flight). Photos without any
    place info attach to the surrounding segment without breaking the run.
    """
    if not photo_records:
        return []

    photo_records.sort(key=lambda record: (record["date"], record["uuid"]))
    gap_seconds = float(gap_days) * 86400.0

    raw_segments = []
    prev_dt = None
    ref = None  # most recent record carrying usable place info
    for record in photo_records:
        curr_dt = parse_iso_utc(record["date"])
        split = prev_dt is not None and (curr_dt - prev_dt).total_seconds() > gap_seconds
        if not split and ref is not None and _has_place_info(record):
            if ref.get("country") and record.get("country") and ref["country"] != record["country"]:
                split = True
            elif (
                ref.get("latitude") is not None
                and record.get("latitude") is not None
                and haversine_km(ref["latitude"], ref["longitude"], record["latitude"], record["longitude"]) > max_km
            ):
                split = True
        if not raw_segments or split:
            raw_segments.append([record])
        else:
            raw_segments[-1].append(record)
        if _has_place_info(record):
            ref = record
        prev_dt = curr_dt

    segments = []
    for seg_idx, members in enumerate(raw_segments, start=1):
        seg_id = f"seg-{seg_idx:02d}"
        places = Counter(m["place"] for m in members if m.get("place"))
        if places:
            dominant_place = sorted(places.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]
        else:
            dominant_place = "Unknown Location"

        start_date = parse_iso_utc(members[0]["date"]).strftime("%Y-%m-%d")
        end_date = parse_iso_utc(members[-1]["date"]).strftime("%Y-%m-%d")
        date_span = start_date if start_date == end_date else f"{start_date} – {end_date}"
        label = f"{dominant_place} ({date_span})"

        for member in members:
            member["segmentId"] = seg_id

        segments.append({
            "id": seg_id,
            "label": label,
            "dominantPlace": dominant_place,
            "dateRange": {"start": start_date, "end": end_date},
            "photoCount": len(members),
            "photos": [member["uuid"] for member in members],
        })

    return segments


def run_next_batch(
    db,
    analysis_dir=DEFAULT_ANALYSIS_DIR,
    months=DEFAULT_MONTHS,
    max_edge=DEFAULT_MAX_EDGE,
    gap_days=DEFAULT_GAP_DAYS,
    max_km=DEFAULT_SEGMENT_MAX_KM,
    phash_distance=DEFAULT_PHASH_DISTANCE,
    vision=False,
    vision_model=None,
    skip_download=True,
    library_path=None,
    exporter_cls=None,
    options_cls=None,
    vision_opener=None,
):
    """Run the `next` analysis window, write report.json, and advance state.json."""
    analysis_dir = Path(analysis_dir)
    analysis_dir.mkdir(parents=True, exist_ok=True)
    state = read_state(analysis_dir)

    api_key = None
    selected_model = vision_model
    if vision:
        load_env_local()
        selected_model = vision_model or os.environ.get("MEDIA_ENRICHMENT_OPENAI_MODEL") or DEFAULT_VISION_MODEL
        api_key = os.environ.get("OPENAI_API_KEY", "").strip()
        if not api_key:
            raise SystemExit("OPENAI_API_KEY must be set in the environment or .env.local when using --vision")

    window_start, window_end, selected_photos, exhausted = select_next_window(
        db.photos(), state.get("cursor"), months=months
    )
    if not selected_photos:
        state["exhausted"] = True
        write_json_atomic(analysis_dir / "state.json", state)
        return {"exhausted": True, "batchId": None, "photoCount": 0, "segmentCount": 0}

    batch_id = f"batch-{window_start.strftime('%Y-%m-%d')}"
    batch_dir = analysis_dir / batch_id
    thumbs_dir = batch_dir / "thumbs"
    thumbs_dir.mkdir(parents=True, exist_ok=True)

    photo_records = []
    errors = []
    for photo in selected_photos:
        try:
            thumb_path, scored_from_thumbnail = export_derivative(
                photo,
                thumbs_dir,
                max_edge=max_edge,
                skip_download=skip_download,
                exporter_cls=exporter_cls,
                options_cls=options_cls,
            )
            metrics = score_image(thumb_path, scored_from_thumbnail=scored_from_thumbnail)
            if vision:
                try:
                    vision_result = score_image_vision(
                        thumb_path, api_key=api_key, model=selected_model, opener=vision_opener
                    )
                    metrics["scores"]["visionScore"] = vision_result["visionScore"]
                    metrics["scores"]["visionRationale"] = vision_result["visionRationale"]
                    metrics["scores"]["aestheticScore"] = vision_result["visionScore"]
                except Exception as err:
                    metrics["scores"]["visionError"] = str(err)[:300]

            place_parts = extract_place_parts(photo)
            photo_records.append({
                "uuid": photo.uuid,
                "filename": getattr(photo, "original_filename", None) or getattr(photo, "filename", None) or f"{photo.uuid}.jpg",
                "date": to_utc(photo.date).isoformat(),
                "place": place_parts["label"],
                "country": place_parts["country"],
                "latitude": getattr(photo, "latitude", None),
                "longitude": getattr(photo, "longitude", None),
                "segmentId": None,
                "thumb": f"thumbs/{photo.uuid}.jpg",
                "isICloudOnly": bool(getattr(photo, "ismissing", False)),
                "scoredFromThumbnail": scored_from_thumbnail,
                "scores": metrics["scores"],
                "qualityFlags": metrics["qualityFlags"],
                "phash": metrics["phash"],
                "duplicateGroup": None,
            })
        except Exception as err:
            errors.append({"uuid": photo.uuid, "message": str(err)})

    segments = segment_photos(photo_records, gap_days=gap_days, max_km=max_km)
    cluster_duplicates(photo_records, max_distance=phash_distance)

    generated_at = datetime.now(timezone.utc).isoformat()
    report = {
        "batchId": batch_id,
        **({"library": str(library_path)} if library_path else {}),
        "window": {
            "start": window_start.isoformat(),
            "end": window_end.isoformat(),
        },
        "generatedAt": generated_at,
        "gapDays": gap_days,
        "visionEnabled": bool(vision),
        **({"visionModel": selected_model} if vision else {}),
        "segments": segments,
        "photos": photo_records,
        "errors": errors,
    }
    write_json_atomic(batch_dir / "report.json", report)

    batches = [b for b in state.get("batches", []) if b.get("batchId") != batch_id]
    batches.append({
        "batchId": batch_id,
        "windowStart": window_start.isoformat(),
        "windowEnd": window_end.isoformat(),
        "photoCount": len(photo_records),
        "segmentCount": len(segments),
        "errorCount": len(errors),
        "generatedAt": generated_at,
    })
    state = {
        "cursor": window_start.isoformat(),
        "exhausted": exhausted,
        "batches": batches,
    }
    write_json_atomic(analysis_dir / "state.json", state)

    return {
        "exhausted": exhausted,
        "batchId": batch_id,
        "batchDir": str(batch_dir),
        "photoCount": len(photo_records),
        "segmentCount": len(segments),
        "errorCount": len(errors),
    }


def open_photos_db(library_path=None):
    from osxphotos import PhotosDB
    return PhotosDB(dbfile=str(library_path)) if library_path else PhotosDB()


def positive_int(value):
    parsed = int(value)
    if parsed < 1:
        raise argparse.ArgumentTypeError("must be >= 1")
    return parsed


def build_parser():
    parser = argparse.ArgumentParser(
        description="Analyze an Apple Photos library in 3-month windows (newest to oldest)."
    )
    parser.add_argument(
        "--analysis-dir",
        type=Path,
        default=DEFAULT_ANALYSIS_DIR,
        help="Directory holding state.json and batch-<start>/ outputs (default: analysis)",
    )
    subcommands = parser.add_subparsers(dest="command", required=True)

    next_cmd = subcommands.add_parser("next", help="Export and score the next 3-month window.")
    next_cmd.add_argument("--library", type=Path, default=None, help="Optional path to Photos library")
    next_cmd.add_argument("--months", type=positive_int, default=DEFAULT_MONTHS, help="Window size in months (default: 3)")
    next_cmd.add_argument("--max-edge", type=int, default=DEFAULT_MAX_EDGE, help="Derivative max edge in px (default: 1024)")
    next_cmd.add_argument("--gap-days", type=float, default=DEFAULT_GAP_DAYS, help="Trip split gap in days (default: 4)")
    next_cmd.add_argument("--split-km", type=float, default=DEFAULT_SEGMENT_MAX_KM, help="Max km between consecutive located photos before starting a new trip (default: 150)")
    next_cmd.add_argument("--phash-distance", type=int, default=DEFAULT_PHASH_DISTANCE, help="Max pHash Hamming distance for duplicates (default: 8)")
    next_cmd.add_argument("--vision", action="store_true", help="Score aesthetics with OpenAI Vision (requires OPENAI_API_KEY)")
    next_cmd.add_argument("--vision-model", default=None, help=f"OpenAI model for --vision (default: {DEFAULT_VISION_MODEL})")
    next_cmd.add_argument("--download", action="store_true", help="Download iCloud originals via Photos for iCloud-only photos (slower; scored from local thumbnails by default)")

    subcommands.add_parser("status", help="Show current cursor and analyzed batches.")
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    if args.command == "status":
        state = read_state(args.analysis_dir)
        json.dump(state, sys.stdout, indent=2)
        sys.stdout.write("\n")
        return

    db = open_photos_db(args.library)
    summary = run_next_batch(
        db,
        analysis_dir=args.analysis_dir,
        months=args.months,
        max_edge=args.max_edge,
        gap_days=args.gap_days,
        max_km=args.split_km,
        phash_distance=args.phash_distance,
        vision=args.vision,
        vision_model=args.vision_model,
        skip_download=not args.download,
        library_path=args.library,
    )
    json.dump(summary, sys.stdout, indent=2)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
