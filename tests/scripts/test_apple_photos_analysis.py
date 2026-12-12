import io
import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

REPO_ROOT = Path(__file__).resolve().parents[2]
APPLE_PHOTOS_DIR = REPO_ROOT / "scripts" / "apple-photos"
if str(APPLE_PHOTOS_DIR) not in sys.path:
    sys.path.insert(0, str(APPLE_PHOTOS_DIR))

import analyze_library  # noqa: E402
import review  # noqa: E402


def make_sharp_colorful_image(path, seed=1):
    rng = np.random.default_rng(seed)
    img = Image.new("RGB", (320, 240), (40, 120, 200))
    draw = ImageDraw.Draw(img)
    for idx in range(0, 320, 16):
        color = (int(rng.integers(20, 240)), int(rng.integers(20, 240)), int(rng.integers(20, 240)))
        draw.rectangle([idx, 10, idx + 10, 230], fill=color, outline=(255, 255, 255))
    for y in range(20, 220, 24):
        draw.line([(0, y), (320, y)], fill=(250, 200, 30), width=3)
    img.save(path, "JPEG", quality=92)


def make_blurry_gray_image(path):
    img = Image.new("RGB", (320, 240), (128, 128, 128))
    draw = ImageDraw.Draw(img)
    draw.rectangle([60, 60, 260, 180], fill=(138, 138, 138))
    img = img.filter(ImageFilter.GaussianBlur(radius=12))
    img.save(path, "JPEG", quality=90)


def make_overexposed_image(path):
    img = Image.new("RGB", (320, 240), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    draw.rectangle([0, 0, 40, 40], fill=(100, 100, 100))
    img.save(path, "JPEG", quality=90)


def fake_place(city=None, country=None, name=None):
    return SimpleNamespace(
        names=SimpleNamespace(city=[city] if city else [], country=[country] if country else []),
        name=name,
    )


def fake_photo(uuid, dt, *, place=None, ismissing=False, isphoto=True, intrash=False, path_derivatives=None, source_path=None):
    return SimpleNamespace(
        uuid=uuid,
        filename=f"{uuid}.HEIC",
        original_filename=f"IMG_{uuid}.HEIC",
        date=dt,
        place=place,
        ismissing=ismissing,
        isphoto=isphoto,
        intrash=intrash,
        hasadjustments=False,
        path_derivatives=path_derivatives or [],
        _source_path=source_path,
    )


class FakeExportOptions:
    def __init__(self, **kwargs):
        self.kwargs = kwargs


class FakePhotoExporter:
    def __init__(self, photo):
        self.photo = photo

    def export(self, dest, options=None):
        if self.photo._source_path is None:
            return SimpleNamespace(exported=[])
        dest_file = Path(dest) / f"{self.photo.uuid}.jpg"
        dest_file.write_bytes(Path(self.photo._source_path).read_bytes())
        return SimpleNamespace(exported=[str(dest_file)])


class FakeDB:
    def __init__(self, photos):
        self._photos = photos

    def photos(self):
        return list(self._photos)


def fake_to_capped_jpeg(source, target, max_edge):
    with Image.open(source) as img:
        copy = img.convert("RGB")
        copy.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
        copy.save(target, "JPEG", quality=85)


class AnalyzeLibraryTests(unittest.TestCase):
    def test_windowing_steps_backward_in_3_month_windows_without_overlap(self):
        photos = [
            fake_photo("newest", datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)),
            fake_photo("boundary", datetime(2026, 9, 10, 12, 0, tzinfo=timezone.utc)),
            fake_photo("older", datetime(2026, 7, 1, 12, 0, tzinfo=timezone.utc)),
            fake_photo("trashed", datetime(2026, 11, 1, 12, 0, tzinfo=timezone.utc), intrash=True),
            fake_photo("video", datetime(2026, 11, 2, 12, 0, tzinfo=timezone.utc), isphoto=False),
        ]

        start1, end1, batch1, exhausted1 = analyze_library.select_next_window(photos, cursor=None, months=3)
        self.assertEqual([p.uuid for p in batch1], ["newest", "boundary"])
        self.assertEqual(start1, datetime(2026, 9, 10, 12, 0, tzinfo=timezone.utc))
        self.assertEqual(end1, datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc))
        self.assertFalse(exhausted1)

        start2, end2, batch2, exhausted2 = analyze_library.select_next_window(photos, cursor=start1.isoformat(), months=3)
        self.assertEqual([p.uuid for p in batch2], ["older"])
        self.assertEqual(end2, start1)
        self.assertTrue(exhausted2)

        _, _, batch3, exhausted3 = analyze_library.select_next_window(photos, cursor=start2.isoformat(), months=3)
        self.assertEqual(batch3, [])
        self.assertTrue(exhausted3)

        with self.assertRaises(ValueError):
            analyze_library.select_next_window(photos, cursor=start1.isoformat(), months=0)

    def test_scoring_detects_blur_clipping_colorfulness_and_duplicates(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            sharp = tmp_dir / "sharp.jpg"
            sharp_copy = tmp_dir / "sharp_copy.jpg"
            blurry = tmp_dir / "blurry.jpg"
            over = tmp_dir / "over.jpg"

            make_sharp_colorful_image(sharp, seed=42)
            make_sharp_colorful_image(sharp_copy, seed=42)
            make_blurry_gray_image(blurry)
            make_overexposed_image(over)

            s_sharp = analyze_library.score_image(sharp)
            s_copy = analyze_library.score_image(sharp_copy)
            s_blurry = analyze_library.score_image(blurry, scored_from_thumbnail=True)
            s_over = analyze_library.score_image(over)

            self.assertGreater(s_sharp["scores"]["blur"], 100.0)
            self.assertGreater(s_sharp["scores"]["colorfulness"], 20.0)
            self.assertNotIn("blurry", s_sharp["qualityFlags"])

            self.assertIn("blurry", s_blurry["qualityFlags"])
            self.assertIn("low-color", s_blurry["qualityFlags"])
            self.assertIn("thumbnail-only", s_blurry["qualityFlags"])
            self.assertGreater(s_sharp["scores"]["aestheticScore"], s_blurry["scores"]["aestheticScore"])

            self.assertIn("overexposed", s_over["qualityFlags"])
            self.assertEqual(analyze_library.phash_distance(s_sharp["phash"], s_copy["phash"]), 0)

            records = [
                {"uuid": "u1", **s_sharp},
                {"uuid": "u2", **s_copy},
                {"uuid": "u3", **s_blurry},
            ]
            analyze_library.cluster_duplicates(records, max_distance=8)
            self.assertEqual(records[0]["duplicateGroup"], "dup-1")
            self.assertEqual(records[1]["duplicateGroup"], "dup-1")
            self.assertIsNone(records[2]["duplicateGroup"])
            self.assertNotIn("near-duplicate", records[0]["qualityFlags"])
            self.assertIn("near-duplicate", records[1]["qualityFlags"])

    def test_run_next_batch_writes_report_state_segments_and_thumbnail_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            img_a = tmp_dir / "a.jpg"
            img_b = tmp_dir / "b.jpg"
            img_c = tmp_dir / "c.jpg"
            make_sharp_colorful_image(img_a, seed=1)
            make_sharp_colorful_image(img_b, seed=2)
            make_blurry_gray_image(img_c)

            photos = [
                fake_photo(
                    "p-kyoto-1",
                    datetime(2026, 10, 2, 10, 0, tzinfo=timezone.utc),
                    place=fake_place("Kyoto", "Japan"),
                    source_path=img_a,
                ),
                fake_photo(
                    "p-kyoto-2",
                    datetime(2026, 10, 4, 15, 0, tzinfo=timezone.utc),
                    place=fake_place("Kyoto", "Japan"),
                    ismissing=True,
                    source_path=None,  # simulates failed iCloud download
                    path_derivatives=[str(img_c)],
                ),
                fake_photo(
                    "p-osaka-1",
                    datetime(2026, 10, 12, 9, 0, tzinfo=timezone.utc),
                    place=fake_place("Osaka", "Japan"),
                    source_path=img_b,
                ),
            ]
            analysis_dir = tmp_dir / "analysis"

            with mock.patch.object(analyze_library, "to_capped_jpeg", side_effect=fake_to_capped_jpeg):
                summary = analyze_library.run_next_batch(
                    FakeDB(photos),
                    analysis_dir=analysis_dir,
                    months=3,
                    gap_days=4.0,
                    exporter_cls=FakePhotoExporter,
                    options_cls=FakeExportOptions,
                )

            self.assertEqual(summary["photoCount"], 3)
            self.assertEqual(summary["segmentCount"], 2)
            self.assertTrue(summary["exhausted"])

            batch_dir = Path(summary["batchDir"])
            report = json.loads((batch_dir / "report.json").read_text(encoding="utf-8"))
            state = json.loads((analysis_dir / "state.json").read_text(encoding="utf-8"))

            self.assertEqual(len(report["segments"]), 2)
            self.assertEqual(report["segments"][0]["label"], "Kyoto, Japan (2026-10-02 – 2026-10-04)")
            self.assertEqual(report["segments"][1]["label"], "Osaka, Japan (2026-10-12)")

            by_uuid = {p["uuid"]: p for p in report["photos"]}
            self.assertEqual(by_uuid["p-kyoto-1"]["segmentId"], "seg-01")
            self.assertEqual(by_uuid["p-osaka-1"]["segmentId"], "seg-02")
            self.assertTrue(by_uuid["p-kyoto-2"]["isICloudOnly"])
            self.assertTrue(by_uuid["p-kyoto-2"]["scoredFromThumbnail"])
            self.assertIn("thumbnail-only", by_uuid["p-kyoto-2"]["qualityFlags"])
            self.assertTrue((batch_dir / "thumbs" / "p-kyoto-1.jpg").is_file())
            self.assertEqual(state["cursor"], report["window"]["start"])

    def test_segmentation_splits_on_country_and_distance_not_just_time(self):
        def rec(uuid, dt, place=None, country=None, lat=None, lon=None):
            return {
                "uuid": uuid,
                "date": dt.isoformat(),
                "place": place,
                "country": country,
                "latitude": lat,
                "longitude": lon,
            }

        # Real-world shape from the Nov 28 - Dec 11 window: India -> Tokyo ->
        # SF -> Las Vegas -> Kutchan, with no >4-day gap anywhere.
        records = [
            rec("dehradun-1", datetime(2026, 11, 28, 2, 0, tzinfo=timezone.utc), "Dehradun, India", "India", 30.32, 78.03),
            rec("dehradun-2", datetime(2026, 11, 28, 5, 0, tzinfo=timezone.utc), "Bhopalpani Grant, India", "India", 30.34, 78.05),
            rec("dehradun-3", datetime(2026, 11, 28, 8, 0, tzinfo=timezone.utc), "Dehradun, India", "India", 30.31, 78.04),
            rec("delhi-1", datetime(2026, 11, 28, 10, 0, tzinfo=timezone.utc), "New Delhi, India", "India", 28.56, 77.10),
            rec("tokyo-1", datetime(2026, 11, 30, 5, 0, tzinfo=timezone.utc), "Tokorozawa, Japan", "Japan", 35.80, 139.47),
            rec("tokyo-2", datetime(2026, 12, 1, 4, 0, tzinfo=timezone.utc), "Nakano, Japan", "Japan", 35.71, 139.66),
            rec("tokyo-3", datetime(2026, 12, 3, 12, 0, tzinfo=timezone.utc), "Ota, Japan", "Japan", 35.55, 139.72),
            rec("tokyo-4", datetime(2026, 12, 3, 14, 0, tzinfo=timezone.utc), "Ota, Japan", "Japan", 35.55, 139.73),
            rec("sf-1", datetime(2026, 12, 3, 23, 0, tzinfo=timezone.utc), "San Francisco, United States", "United States", 37.62, -122.38),
            rec("vegas-1", datetime(2026, 12, 5, 4, 0, tzinfo=timezone.utc), "Las Vegas, United States", "United States", 36.08, -115.15),
            rec("noloc-1", datetime(2026, 12, 5, 12, 0, tzinfo=timezone.utc)),
            rec("vegas-2", datetime(2026, 12, 7, 8, 0, tzinfo=timezone.utc), "Las Vegas, United States", "United States", 36.10, -115.17),
            rec("kutchan-1", datetime(2026, 12, 9, 6, 0, tzinfo=timezone.utc), "Kyowa, Japan", "Japan", 42.98, 140.55),
            rec("kutchan-2", datetime(2026, 12, 9, 6, 30, tzinfo=timezone.utc), "Kutchan, Japan", "Japan", 42.90, 140.76),
        ]

        segments = analyze_library.segment_photos(records, gap_days=4.0)

        # Dehradun<->Bhopalpani Grant (~3km) stays together; New Delhi (~200km) splits.
        # Tokorozawa -> Nakano -> Ota (<30km hops, same country) stay together.
        # Japan -> US splits on country; SF -> Vegas (~660km same country) splits on distance.
        # The unlocated photo attaches to the surrounding Vegas run; Kyowa<->Kutchan (~20km) merges.
        self.assertEqual(
            [(s["dominantPlace"], s["photos"]) for s in segments],
            [
                ("Dehradun, India", ["dehradun-1", "dehradun-2", "dehradun-3"]),
                ("New Delhi, India", ["delhi-1"]),
                ("Ota, Japan", ["tokyo-1", "tokyo-2", "tokyo-3", "tokyo-4"]),
                ("San Francisco, United States", ["sf-1"]),
                ("Las Vegas, United States", ["vegas-1", "noloc-1", "vegas-2"]),
                ("Kutchan, Japan", ["kutchan-1", "kutchan-2"]),
            ],
        )

    def test_icloud_downloads_are_opt_in_not_default(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            thumb = tmp_dir / "thumb.jpg"
            src = tmp_dir / "src.jpg"
            make_sharp_colorful_image(thumb, seed=5)
            make_sharp_colorful_image(src, seed=6)

            class RecordingExporter(FakePhotoExporter):
                calls = []

                def export(self, dest, options=None):
                    RecordingExporter.calls.append(dict(options.kwargs) if options else {})
                    return super().export(dest, options=options)

            icloud_photo = fake_photo(
                "icloud-1",
                datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc),
                ismissing=True,
                source_path=src,
                path_derivatives=[str(thumb)],
            )

            with mock.patch.object(analyze_library, "to_capped_jpeg", side_effect=fake_to_capped_jpeg):
                summary = analyze_library.run_next_batch(
                    FakeDB([icloud_photo]),
                    analysis_dir=tmp_dir / "analysis",
                    months=1,
                    exporter_cls=RecordingExporter,
                    options_cls=FakeExportOptions,
                )

            photo = json.loads((Path(summary["batchDir"]) / "report.json").read_text(encoding="utf-8"))["photos"][0]
            self.assertEqual(RecordingExporter.calls, [])
            self.assertTrue(photo["scoredFromThumbnail"])
            self.assertIn("thumbnail-only", photo["qualityFlags"])

            with mock.patch.object(analyze_library, "to_capped_jpeg", side_effect=fake_to_capped_jpeg):
                summary = analyze_library.run_next_batch(
                    FakeDB([icloud_photo]),
                    analysis_dir=tmp_dir / "analysis-download",
                    months=1,
                    skip_download=False,
                    exporter_cls=RecordingExporter,
                    options_cls=FakeExportOptions,
                )

            photo = json.loads((Path(summary["batchDir"]) / "report.json").read_text(encoding="utf-8"))["photos"][0]
            self.assertEqual(len(RecordingExporter.calls), 1)
            self.assertTrue(RecordingExporter.calls[0]["download_missing"])
            self.assertFalse(photo["scoredFromThumbnail"])

    def test_cli_download_flag_defaults_off(self):
        parser = analyze_library.build_parser()
        self.assertFalse(parser.parse_args(["next"]).download)
        self.assertTrue(parser.parse_args(["next", "--download"]).download)
        with self.assertRaises(SystemExit):
            parser.parse_args(["next", "--skip-download"])

    def test_vision_scoring_uses_responses_api_structured_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            img_path = Path(tmp) / "shot.jpg"
            make_sharp_colorful_image(img_path, seed=7)

            captured = {}

            class FakeResponse:
                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

                def read(self):
                    return json.dumps({
                        "output_text": json.dumps({
                            "aestheticScore": 88.5,
                            "rationale": "Strong leading lines and balanced color.",
                        })
                    }).encode("utf-8")

            def fake_urlopen(req, timeout=None):
                captured["url"] = req.full_url
                captured["body"] = json.loads(req.data.decode("utf-8"))
                return FakeResponse()

            result = analyze_library.score_image_vision(img_path, api_key="sk-test", model="gpt-4.1-mini", opener=fake_urlopen)
            self.assertEqual(captured["url"], analyze_library.OPENAI_RESPONSES_URL)
            self.assertEqual(captured["body"]["model"], "gpt-4.1-mini")
            self.assertEqual(captured["body"]["text"]["format"]["type"], "json_schema")
            self.assertEqual(result["visionScore"], 88.5)
            self.assertIn("leading lines", result["visionRationale"])

    def test_run_next_batch_reads_vision_model_from_env_local(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            img = tmp_dir / "a.jpg"
            make_sharp_colorful_image(img, seed=9)
            (tmp_dir / ".env.local").write_text(
                'OPENAI_API_KEY="sk-local"\nMEDIA_ENRICHMENT_OPENAI_MODEL="gpt-4.1"\n',
                encoding="utf-8",
            )
            photos = [fake_photo("p1", datetime(2026, 10, 2, 10, 0, tzinfo=timezone.utc), source_path=img)]
            seen_models = []

            class FakeResponse:
                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

                def read(self):
                    return json.dumps({
                        "output_text": json.dumps({"aestheticScore": 91.0, "rationale": "Crisp light."})
                    }).encode("utf-8")

            def fake_urlopen(req, timeout=None):
                seen_models.append(json.loads(req.data.decode("utf-8"))["model"])
                return FakeResponse()

            with (
                mock.patch.dict("os.environ", {}, clear=True),
                mock.patch.object(analyze_library, "REPO_ROOT", tmp_dir),
                mock.patch.object(analyze_library, "to_capped_jpeg", side_effect=fake_to_capped_jpeg),
            ):
                summary = analyze_library.run_next_batch(
                    FakeDB(photos),
                    analysis_dir=tmp_dir / "analysis",
                    vision=True,
                    exporter_cls=FakePhotoExporter,
                    options_cls=FakeExportOptions,
                    vision_opener=fake_urlopen,
                )

            report = json.loads((Path(summary["batchDir"]) / "report.json").read_text(encoding="utf-8"))
            self.assertEqual(seen_models, ["gpt-4.1"])
            self.assertEqual(report["visionModel"], "gpt-4.1")


class ReviewServerTests(unittest.TestCase):
    def test_selects_oldest_batch_lacking_selected_json_and_handles_submit(self):
        with tempfile.TemporaryDirectory() as tmp:
            analysis_dir = Path(tmp) / "analysis"
            for batch_name, generated_at, has_selected in [
                ("batch-2026-09-11", "2026-12-11T10:00:00+00:00", True),
                ("batch-2026-06-11", "2026-12-11T11:00:00+00:00", False),
                ("batch-2026-03-11", "2026-12-11T12:00:00+00:00", False),
            ]:
                bdir = analysis_dir / batch_name
                (bdir / "thumbs").mkdir(parents=True)
                make_sharp_colorful_image(bdir / "thumbs" / "UUID-1.jpg", seed=3)
                report = {
                    "batchId": batch_name,
                    "window": {"start": "2026-06-11T00:00:00+00:00", "end": "2026-09-11T00:00:00+00:00"},
                    "generatedAt": generated_at,
                    "segments": [
                        {
                            "id": "seg-01",
                            "label": "Tokyo, Japan (2026-07-01)",
                            "dominantPlace": "Tokyo, Japan",
                            "dateRange": {"start": "2026-07-01", "end": "2026-07-01"},
                            "photoCount": 1,
                            "photos": ["UUID-1"],
                        }
                    ],
                    "photos": [
                        {
                            "uuid": "UUID-1",
                            "filename": "IMG_0001.HEIC",
                            "date": "2026-07-01T12:00:00+00:00",
                            "place": "Tokyo, Japan",
                            "segmentId": "seg-01",
                            "thumb": "thumbs/UUID-1.jpg",
                            "isICloudOnly": False,
                            "scoredFromThumbnail": False,
                            "scores": {"aestheticScore": 81.2, "blur": 320.0, "exposureClipRatio": 0.01, "colorfulness": 45.0},
                            "qualityFlags": [],
                            "phash": "0000000000000000",
                            "duplicateGroup": None,
                        }
                    ],
                }
                (bdir / "report.json").write_text(json.dumps(report), encoding="utf-8")
                if has_selected:
                    (bdir / "selected.json").write_text("[]\n", encoding="utf-8")

            chosen = review.select_batch_dir(analysis_dir)
            self.assertEqual(chosen.name, "batch-2026-06-11")

            submitted = []
            server = review.create_server(chosen, host="127.0.0.1", port=0, on_submit=submitted.append)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            base_url = f"http://127.0.0.1:{server.server_port}"
            try:
                with urllib.request.urlopen(f"{base_url}/") as res:
                    self.assertEqual(res.status, 200)
                    html = res.read().decode("utf-8")
                    self.assertIn("Submit selection", html)

                with urllib.request.urlopen(f"{base_url}/thumbs/UUID-1.jpg") as res:
                    self.assertEqual(res.status, 200)
                    self.assertEqual(res.headers["Content-Type"], "image/jpeg")

                # Reject untrusted Host header (DNS rebinding protection)
                evil_host_req = urllib.request.Request(
                    f"{base_url}/api/report",
                    headers={"Host": "evil.example:8765"},
                    method="GET",
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(evil_host_req)
                self.assertEqual(ctx.exception.code, 403)

                # Reject cross-origin POST requests
                cross_origin_req = urllib.request.Request(
                    f"{base_url}/api/select",
                    data=json.dumps({"uuids": []}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Origin": "https://evil.example"},
                    method="POST",
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(cross_origin_req)
                self.assertEqual(ctx.exception.code, 403)

                # Reject unknown UUIDs
                bad_req = urllib.request.Request(
                    f"{base_url}/api/select",
                    data=json.dumps({"uuids": ["NOT-REAL"]}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(bad_req)
                self.assertEqual(ctx.exception.code, 400)

                # Submit valid selection
                good_req = urllib.request.Request(
                    f"{base_url}/api/select",
                    data=json.dumps({"uuids": ["UUID-1"]}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(good_req) as res:
                    self.assertEqual(res.status, 200)
                    payload = json.loads(res.read().decode("utf-8"))

                self.assertEqual(payload["count"], 1)
                self.assertIn("export_folder.py export", payload["command"])
                self.assertIn("--uuid UUID-1", payload["command"])
                self.assertIn("apple-photos-sync.mjs --upload-exported --apply", payload["command"])
                self.assertEqual(json.loads((chosen / "selected.json").read_text(encoding="utf-8")), ["UUID-1"])
                self.assertEqual(len(submitted), 1)
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=2)

            # Next pending batch should now be batch-2026-03-11
            self.assertEqual(review.select_batch_dir(analysis_dir).name, "batch-2026-03-11")

    def test_build_import_command_preserves_library_path(self):
        cmd = review.build_import_command(
            ["UUID-1"],
            "batch-2026-09-11",
            python_bin="/opt/venv/bin/python",
            library_path="/Volumes/Archive/Photos Library.photoslibrary",
        )
        self.assertIn("--library '/Volumes/Archive/Photos Library.photoslibrary'", cmd)
        self.assertTrue(cmd.startswith("/opt/venv/bin/python "))

    def test_build_import_command_reads_apple_photos_python_from_env_local(self):
        with tempfile.TemporaryDirectory() as tmp:
            env_file = Path(tmp) / ".env.local"
            env_file.write_text('APPLE_PHOTOS_PYTHON=/custom/venv/bin/python # macOS osxphotos venv\n', encoding="utf-8")
            with mock.patch.dict("os.environ", {}, clear=True), mock.patch.object(review, "REPO_ROOT", Path(tmp)):
                cmd = review.build_import_command(["UUID-1"], "batch-2026-09-11")
            self.assertTrue(cmd.startswith("/custom/venv/bin/python scripts/apple-photos/export_folder.py"))


if __name__ == "__main__":
    unittest.main()
