"""Local review UI for Apple Photos analysis batches.

Serves the oldest `analysis/batch-<start>/` directory that has a `report.json`
and does not yet have a `selected.json`. Displays trip segments with thumbnails
sorted by aestheticScore, quality-flag badges, per-photo checkboxes, and
segment-level select-all / select-none controls.

On submit, writes `selected.json` (list of selected UUIDs) into the batch dir
and prints the follow-up `export_folder.py export ... | apple-photos-sync.mjs`
command to import the selected picks into the Cloudinary media library.

Usage:
  python3 scripts/apple-photos/review.py
  python3 scripts/apple-photos/review.py --port 8765 --analysis-dir analysis
"""

import argparse
import json
import os
import shlex
import sys
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

DEFAULT_ANALYSIS_DIR = Path("analysis")
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765
REPO_ROOT = Path(__file__).resolve().parent.parent.parent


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


def find_pending_batches(analysis_dir):
    """Return batch directories containing report.json and lacking selected.json, oldest first."""
    analysis_dir = Path(analysis_dir)
    if not analysis_dir.is_dir():
        return []

    pending = []
    for entry in analysis_dir.iterdir():
        if not entry.is_dir() or not entry.name.startswith("batch-"):
            continue
        report_path = entry / "report.json"
        selected_path = entry / "selected.json"
        if not report_path.is_file() or selected_path.exists():
            continue
        try:
            report = json.loads(report_path.read_text(encoding="utf-8"))
            sort_key = (report.get("generatedAt") or "", entry.name)
        except Exception:
            sort_key = ("", entry.name)
        pending.append((sort_key, entry))

    pending.sort(key=lambda item: item[0])
    return [entry for _, entry in pending]


def select_batch_dir(analysis_dir, batch_id=None):
    """Pick the requested batch dir, or the oldest pending batch lacking selected.json."""
    analysis_dir = Path(analysis_dir)
    if batch_id:
        candidate = analysis_dir / batch_id
        if not (candidate / "report.json").is_file():
            raise SystemExit(f"Batch not found or missing report.json: {candidate}")
        return candidate

    pending = find_pending_batches(analysis_dir)
    if not pending:
        raise SystemExit(
            f"No unreviewed batches found in {analysis_dir}. "
            "Run `python3 scripts/apple-photos/analyze_library.py next` to generate one."
        )
    return pending[0]


def load_report(batch_dir):
    report = json.loads((Path(batch_dir) / "report.json").read_text(encoding="utf-8"))
    selected_path = Path(batch_dir) / "selected.json"
    if selected_path.is_file():
        try:
            selected = json.loads(selected_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            selected = []
        report["selectedUuids"] = selected if isinstance(selected, list) else []
    return report


def build_import_command(uuids, batch_id, python_bin=None, library_path=None):
    """Build the export_folder.py | apple-photos-sync.mjs follow-up command for selected UUIDs."""
    if not uuids:
        return None
    if not python_bin:
        load_env_local()
    py = python_bin or os.environ.get("APPLE_PHOTOS_PYTHON", "").strip() or "python3"
    out_dir = f"/tmp/apple-photos-picks-{batch_id}"
    export_parts = [
        shlex.quote(py),
        "scripts/apple-photos/export_folder.py",
        "export",
        "--out",
        shlex.quote(out_dir),
    ]
    if library_path:
        export_parts.extend(["--library", shlex.quote(str(library_path))])
    for uuid in uuids:
        export_parts.extend(["--uuid", shlex.quote(uuid)])
    sync_cmd = "node scripts/apple-photos-sync.mjs --upload-exported --apply"
    return f"{' '.join(export_parts)} | {sync_cmd}"


def save_selection(batch_dir, report, uuids):
    """Validate selected UUIDs against report.json, write selected.json, and return the follow-up command."""
    valid_uuids = {photo["uuid"] for photo in report.get("photos", [])}
    deduped = []
    seen = set()
    invalid = []
    for raw in uuids:
        if not isinstance(raw, str) or raw not in valid_uuids:
            invalid.append(raw)
            continue
        if raw not in seen:
            seen.add(raw)
            deduped.append(raw)
    if invalid:
        raise ValueError(f"Unknown photo UUID(s): {', '.join(map(str, invalid[:5]))}")

    selected_path = Path(batch_dir) / "selected.json"
    tmp_path = selected_path.with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(deduped, indent=2) + "\n", encoding="utf-8")
    tmp_path.replace(selected_path)

    batch_id = report.get("batchId") or Path(batch_dir).name
    command = build_import_command(deduped, batch_id, library_path=report.get("library"))
    return {
        "batchId": batch_id,
        "selectedPath": str(selected_path),
        "count": len(deduped),
        "uuids": deduped,
        "command": command,
    }


def render_review_html():
    """Return the self-contained single-page review UI HTML."""
    return """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Apple Photos Batch Review</title>
  <style>
    :root {
      --bg: #f6f4ef;
      --surface: #fffdf9;
      --ink: #1e1d1a;
      --muted: #66625a;
      --border: #ded8cc;
      --accent: #1d5b4c;
      --accent-soft: #e6f1ee;
      --warn: #8c3d1e;
      --warn-bg: #faebe4;
      --flag-bg: #efeae0;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--ink);
      padding-bottom: 96px;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 20;
      background: rgba(246, 244, 239, 0.94);
      backdrop-filter: blur(8px);
      border-bottom: 1px solid var(--border);
      padding: 14px 24px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    header h1 { margin: 0; font-size: 18px; font-weight: 600; }
    .meta { color: var(--muted); font-size: 13px; margin-top: 2px; }
    .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
    button {
      font: inherit;
      font-size: 13px;
      padding: 7px 12px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--ink);
      cursor: pointer;
    }
    button:hover { border-color: #b5ae9f; }
    button.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: #fff;
      font-weight: 600;
    }
    button.primary:disabled { opacity: 0.55; cursor: not-allowed; }
    label.toggle {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      color: var(--muted);
      cursor: pointer;
    }
    main { max-width: 1440px; margin: 0 auto; padding: 20px 24px; }
    section.segment {
      margin-bottom: 32px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 16px 18px;
    }
    .segment-header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 14px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--border);
    }
    .segment-title { margin: 0; font-size: 16px; font-weight: 600; }
    .segment-meta { color: var(--muted); font-size: 12px; margin-left: 8px; }
    .segment-actions { display: flex; gap: 8px; }
    .strip {
      display: flex;
      gap: 12px;
      overflow-x: auto;
      padding: 2px 2px 10px;
      scroll-snap-type: x proximity;
    }
    .strip .card {
      flex: 0 0 320px;
      width: 320px;
      scroll-snap-align: start;
    }
    .card {
      border: 2px solid var(--border);
      border-radius: 8px;
      overflow: hidden;
      background: #fff;
      display: flex;
      flex-direction: column;
      transition: border-color 0.12s ease, box-shadow 0.12s ease;
    }
    .card.selected {
      border-color: var(--accent);
      box-shadow: 0 0 0 2px var(--accent-soft);
    }
    .card.hidden { display: none; }
    .thumb-wrap {
      position: relative;
      aspect-ratio: 4 / 3;
      background: #ece8df;
      overflow: hidden;
      cursor: pointer;
    }
    .thumb-wrap img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .score-pill {
      position: absolute;
      top: 8px;
      right: 8px;
      background: rgba(20, 20, 18, 0.78);
      color: #fff;
      font-size: 12px;
      font-weight: 600;
      padding: 2px 7px;
      border-radius: 999px;
    }
    .zoom-btn {
      position: absolute;
      bottom: 8px;
      right: 8px;
      background: rgba(255, 255, 255, 0.88);
      border: 1px solid rgba(0, 0, 0, 0.15);
      font-size: 11px;
      padding: 3px 7px;
      border-radius: 4px;
    }
    .card-body {
      padding: 8px 10px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      font-size: 12px;
    }
    .card-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .card-check {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-weight: 500;
      cursor: pointer;
      overflow: hidden;
    }
    .card-check span {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 150px;
    }
    .sub { color: var(--muted); font-size: 11px; }
    .badges { display: flex; flex-wrap: wrap; gap: 4px; }
    .badge {
      font-size: 11px;
      padding: 2px 6px;
      border-radius: 4px;
      background: var(--flag-bg);
      color: var(--ink);
    }
    .badge.warn { background: var(--warn-bg); color: var(--warn); }
    .badge.dup { background: #e8ecf7; color: #2b4480; }
    .badge.icloud { background: #e6f2fa; color: #1b567a; }
    .result-banner {
      display: none;
      margin-bottom: 20px;
      padding: 16px 18px;
      border-radius: 10px;
      border: 1px solid var(--accent);
      background: var(--accent-soft);
    }
    .result-banner.visible { display: block; }
    .result-banner pre {
      margin: 10px 0 0;
      padding: 10px 12px;
      background: #1e1d1a;
      color: #f6f4ef;
      border-radius: 6px;
      overflow-x: auto;
      font-size: 12px;
      white-space: pre-wrap;
      word-break: break-all;
    }
    dialog#lightbox {
      border: none;
      border-radius: 10px;
      padding: 12px;
      max-width: 92vw;
      max-height: 92vh;
      background: #161614;
      color: #fff;
    }
    dialog#lightbox::backdrop { background: rgba(0, 0, 0, 0.72); }
    dialog#lightbox img {
      max-width: 86vw;
      max-height: 78vh;
      display: block;
      margin: 0 auto;
    }
    .lightbox-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 8px;
      font-size: 12px;
      gap: 12px;
    }
  </style>
</head>
<body>
  <header>
    <div>
      <h1 id="batch-title">Loading batch…</h1>
      <div class="meta" id="batch-meta"></div>
    </div>
    <div class="controls">
      <label class="toggle"><input type="checkbox" id="hide-dups" /> Hide near-duplicates</label>
      <label class="toggle"><input type="checkbox" id="hide-blurry" /> Hide blurry</label>
      <span id="selected-count" class="meta">0 selected</span>
      <button id="submit-btn" class="primary">Submit selection</button>
    </div>
  </header>
  <main>
    <div id="result-banner" class="result-banner"></div>
    <div id="segments"></div>
  </main>
  <dialog id="lightbox">
    <img id="lightbox-img" alt="Preview" />
    <div class="lightbox-bar">
      <span id="lightbox-caption"></span>
      <button id="lightbox-close">Close</button>
    </div>
  </dialog>

  <script>
    const state = { report: null, selected: new Set() };

    function updateSelectedCount() {
      document.getElementById('selected-count').textContent = `${state.selected.size} selected`;
    }

    function applyFilters() {
      const hideDups = document.getElementById('hide-dups').checked;
      const hideBlurry = document.getElementById('hide-blurry').checked;
      document.querySelectorAll('.card').forEach((card) => {
        const flags = (card.dataset.flags || '').split(',').filter(Boolean);
        const hidden = (hideDups && flags.includes('near-duplicate')) || (hideBlurry && flags.includes('blurry'));
        card.classList.toggle('hidden', hidden);
      });
    }

    function setCardSelected(uuid, checked) {
      if (checked) state.selected.add(uuid);
      else state.selected.delete(uuid);
      const card = document.querySelector(`.card[data-uuid="${CSS.escape(uuid)}"]`);
      if (card) {
        card.classList.toggle('selected', checked);
        const cb = card.querySelector('input[type="checkbox"]');
        if (cb) cb.checked = checked;
      }
      updateSelectedCount();
    }

    function openLightbox(photo) {
      const dlg = document.getElementById('lightbox');
      document.getElementById('lightbox-img').src = `/${photo.thumb}`;
      const score = photo.scores?.aestheticScore ?? '–';
      const rationale = photo.scores?.visionRationale ? ` — ${photo.scores.visionRationale}` : '';
      document.getElementById('lightbox-caption').textContent =
        `${photo.filename} • ${photo.date.slice(0, 10)} • score ${score}${rationale}`;
      dlg.showModal();
    }

    function renderReport(report) {
      state.report = report;
      document.getElementById('batch-title').textContent = `Review ${report.batchId}`;
      const start = (report.window?.start || '').slice(0, 10);
      const end = (report.window?.end || '').slice(0, 10);
      const mode = report.visionEnabled ? `vision (${report.visionModel || 'openai'})` : 'heuristic';
      document.getElementById('batch-meta').textContent =
        `${start} to ${end} • ${report.photos.length} photos in ${report.segments.length} segments • scored via ${mode}`;

      const byUuid = new Map(report.photos.map((p) => [p.uuid, p]));
      const container = document.getElementById('segments');
      container.innerHTML = '';

      for (const segment of report.segments) {
        const section = document.createElement('section');
        section.className = 'segment';
        section.dataset.segmentId = segment.id;

        const segHeader = document.createElement('div');
        segHeader.className = 'segment-header';

        const left = document.createElement('div');
        const h2 = document.createElement('span');
        h2.className = 'segment-title';
        h2.textContent = segment.label;
        const meta = document.createElement('span');
        meta.className = 'segment-meta';
        const segPhotosAll = segment.photos.map((uuid) => byUuid.get(uuid)).filter(Boolean);
        const placeCount = new Set(segPhotosAll.map((p) => p.place).filter(Boolean)).size;
        meta.textContent = `${segment.photoCount} photo${segment.photoCount === 1 ? '' : 's'}`
          + (placeCount > 1 ? ` • ${placeCount} areas` : '');
        left.append(h2, meta);

        const actions = document.createElement('div');
        actions.className = 'segment-actions';
        const btnAll = document.createElement('button');
        btnAll.type = 'button';
        btnAll.textContent = 'Select all';
        btnAll.addEventListener('click', () => {
          for (const uuid of segment.photos) {
            const card = document.querySelector(`.card[data-uuid="${CSS.escape(uuid)}"]`);
            if (card && !card.classList.contains('hidden')) setCardSelected(uuid, true);
          }
        });
        const btnNone = document.createElement('button');
        btnNone.type = 'button';
        btnNone.textContent = 'Select none';
        btnNone.addEventListener('click', () => {
          for (const uuid of segment.photos) setCardSelected(uuid, false);
        });
        actions.append(btnAll, btnNone);
        segHeader.append(left, actions);

        const strip = document.createElement('div');
        strip.className = 'strip';

        const segPhotos = segPhotosAll
          .sort((a, b) => String(a.date).localeCompare(String(b.date)));

        for (const photo of segPhotos) {
          const card = document.createElement('article');
          card.className = 'card';
          card.dataset.uuid = photo.uuid;
          card.dataset.flags = (photo.qualityFlags || []).join(',');

          const thumbWrap = document.createElement('div');
          thumbWrap.className = 'thumb-wrap';
          const img = document.createElement('img');
          img.loading = 'lazy';
          img.src = `/${photo.thumb}`;
          img.alt = photo.filename || photo.uuid;
          thumbWrap.addEventListener('click', () => setCardSelected(photo.uuid, !state.selected.has(photo.uuid)));

          const scorePill = document.createElement('span');
          scorePill.className = 'score-pill';
          scorePill.textContent = `${photo.scores?.aestheticScore ?? '–'}`;

          const zoomBtn = document.createElement('button');
          zoomBtn.type = 'button';
          zoomBtn.className = 'zoom-btn';
          zoomBtn.textContent = 'Zoom';
          zoomBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openLightbox(photo);
          });

          thumbWrap.append(img, scorePill, zoomBtn);

          const body = document.createElement('div');
          body.className = 'card-body';

          const row = document.createElement('div');
          row.className = 'card-row';
          const label = document.createElement('label');
          label.className = 'card-check';
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.value = photo.uuid;
          checkbox.addEventListener('change', () => setCardSelected(photo.uuid, checkbox.checked));
          const fname = document.createElement('span');
          fname.textContent = photo.filename || photo.uuid;
          label.append(checkbox, fname);

          const dt = new Date(photo.date);
          const dateStr = Number.isNaN(dt.getTime())
            ? (photo.date || '').slice(0, 10)
            : dt.toLocaleDateString('en-CA');
          const timeStr = Number.isNaN(dt.getTime())
            ? (photo.date || '').slice(11, 16)
            : dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          const dateEl = document.createElement('span');
          dateEl.className = 'sub';
          dateEl.textContent = dateStr;
          row.append(label, dateEl);

          const details = document.createElement('div');
          details.className = 'sub';
          const s = photo.scores || {};
          const where = photo.place || 'No location';
          details.textContent = `${timeStr} • ${where}`;

          const metrics = document.createElement('div');
          metrics.className = 'sub';
          metrics.textContent = `blur ${s.blur ?? '–'} • clip ${Math.round((s.exposureClipRatio ?? 0) * 100)}% • color ${s.colorfulness ?? '–'}`;

          const badges = document.createElement('div');
          badges.className = 'badges';
          for (const flag of photo.qualityFlags || []) {
            const b = document.createElement('span');
            b.className = flag === 'near-duplicate' ? 'badge dup' : 'badge warn';
            b.textContent = flag;
            badges.append(b);
          }
          if (photo.duplicateGroup) {
            const b = document.createElement('span');
            b.className = 'badge dup';
            b.textContent = photo.duplicateGroup;
            badges.append(b);
          }
          if (photo.isICloudOnly) {
            const b = document.createElement('span');
            b.className = 'badge icloud';
            b.textContent = 'iCloud';
            badges.append(b);
          }

          body.append(row, details, metrics);
          if (badges.childElementCount > 0) body.append(badges);
          card.append(thumbWrap, body);
          strip.append(card);
        }

        section.append(segHeader, strip);
        container.append(section);
      }
      for (const uuid of report.selectedUuids || []) {
        if (byUuid.has(uuid)) setCardSelected(uuid, true);
      }
      updateSelectedCount();
    }

    async function submitSelection() {
      const btn = document.getElementById('submit-btn');
      btn.disabled = true;
      try {
        const res = await fetch('/api/select', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uuids: Array.from(state.selected) }),
        });
        const text = await res.text();
        let data = null;
        try { data = JSON.parse(text); } catch { /* server sent a non-JSON error page */ }
        if (!res.ok) {
          const detail = data?.error
            || text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300)
            || res.statusText;
          throw new Error(detail);
        }
        if (!data) throw new Error('Server returned an unexpected response');

        const banner = document.getElementById('result-banner');
        banner.innerHTML = '';
        const title = document.createElement('strong');
        title.textContent = `Saved ${data.count} photo${data.count === 1 ? '' : 's'} to ${data.selectedPath}.`;
        banner.append(title);

        if (data.command) {
          const hint = document.createElement('div');
          hint.className = 'meta';
          hint.textContent = 'Run this command to export and upload your picks to Cloudinary (also printed in your terminal):';
          const pre = document.createElement('pre');
          pre.textContent = data.command;
          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.style.marginTop = '8px';
          copyBtn.textContent = 'Copy command';
          copyBtn.addEventListener('click', async () => {
            await navigator.clipboard.writeText(data.command);
            copyBtn.textContent = 'Copied';
          });
          banner.append(hint, pre, copyBtn);
        } else {
          const hint = document.createElement('div');
          hint.className = 'meta';
          hint.textContent = 'No photos selected. Restart review.py to move to the next batch.';
          banner.append(hint);
        }
        banner.classList.add('visible');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (err) {
        alert(`Failed to save selection: ${err.message}`);
      } finally {
        btn.disabled = false;
      }
    }

    document.getElementById('hide-dups').addEventListener('change', applyFilters);
    document.getElementById('hide-blurry').addEventListener('change', applyFilters);
    document.getElementById('submit-btn').addEventListener('click', submitSelection);
    document.getElementById('lightbox-close').addEventListener('click', () => {
      document.getElementById('lightbox').close();
    });

    fetch('/api/report')
      .then((res) => res.json())
      .then(renderReport)
      .catch((err) => {
        document.getElementById('batch-title').textContent = `Error loading report: ${err.message}`;
      });
  </script>
</body>
</html>
"""


def create_server(batch_dir, host=DEFAULT_HOST, port=DEFAULT_PORT, on_submit=None):
    """Create a ThreadingHTTPServer serving the review UI for batch_dir."""
    batch_dir = Path(batch_dir).resolve()
    thumbs_dir = (batch_dir / "thumbs").resolve()
    report = load_report(batch_dir)
    html_bytes = render_review_html().encode("utf-8")

    class ReviewHandler(BaseHTTPRequestHandler):
        def log_message(self, format_str, *args):  # noqa: A002
            sys.stderr.write(f"[review] {format_str % args}\n")

        def allowed_hosts(self):
            bound_port = self.server.server_port
            hosts = {f"127.0.0.1:{bound_port}", f"localhost:{bound_port}", f"[::1]:{bound_port}"}
            if host:
                hosts.add(f"{host}:{bound_port}")
            return hosts

        def is_allowed_host(self):
            req_host = (self.headers.get("Host") or "").strip().lower()
            return req_host in self.allowed_hosts()

        def is_allowed_origin(self):
            sec_fetch_site = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
            if sec_fetch_site and sec_fetch_site not in ("same-origin", "none"):
                return False
            allowed_origins = {f"http://{h}" for h in self.allowed_hosts()}
            origin = (self.headers.get("Origin") or "").strip().lower()
            if origin and origin not in allowed_origins:
                return False
            referer = (self.headers.get("Referer") or "").strip()
            if not origin and referer:
                parsed_ref = urlparse(referer)
                ref_origin = f"{parsed_ref.scheme}://{parsed_ref.netloc}".lower()
                if ref_origin not in allowed_origins:
                    return False
            return True

        def send_json(self, status, payload):
            body = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if not self.is_allowed_host():
                self.send_error(HTTPStatus.FORBIDDEN, "Untrusted Host header")
                return
            parsed = urlparse(self.path)
            if parsed.path in ("/", "/index.html"):
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(html_bytes)))
                self.end_headers()
                self.wfile.write(html_bytes)
                return

            if parsed.path == "/api/report":
                self.send_json(HTTPStatus.OK, report)
                return

            if parsed.path.startswith("/thumbs/"):
                rel = unquote(parsed.path[len("/thumbs/"):])
                if not rel or "/" in rel or "\\" in rel or Path(rel).name != rel:
                    self.send_error(HTTPStatus.BAD_REQUEST, "Invalid thumbnail name")
                    return
                file_path = (thumbs_dir / rel).resolve()
                if file_path.parent != thumbs_dir or not file_path.is_file():
                    self.send_error(HTTPStatus.NOT_FOUND, "Thumbnail not found")
                    return
                data = file_path.read_bytes()
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "image/jpeg")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "public, max-age=3600")
                self.end_headers()
                self.wfile.write(data)
                return

            self.send_error(HTTPStatus.NOT_FOUND)

        def do_POST(self):
            if not self.is_allowed_host():
                self.send_error(HTTPStatus.FORBIDDEN, "Untrusted Host header")
                return
            if not self.is_allowed_origin():
                self.send_error(HTTPStatus.FORBIDDEN, "Cross-origin POST rejected")
                return
            parsed = urlparse(self.path)
            if parsed.path != "/api/select":
                self.send_error(HTTPStatus.NOT_FOUND)
                return

            try:
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length)
                payload = json.loads(raw.decode("utf-8"))
                uuids = payload.get("uuids")
                if not isinstance(uuids, list):
                    raise ValueError("Request body must include a `uuids` list")
                result = save_selection(batch_dir, report, uuids)
            except ValueError as err:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})
                return
            except Exception as err:
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(err)})
                return

            if on_submit is not None:
                on_submit(result)
            else:
                print(f"\nSaved {result['count']} selected UUID(s) to {result['selectedPath']}")
                if result["command"]:
                    print("\nFollow-up command to import picks into Cloudinary:")
                    print(result["command"])
                    print()
                sys.stdout.flush()

            self.send_json(HTTPStatus.OK, result)

    return ThreadingHTTPServer((host, port), ReviewHandler)


def build_parser():
    parser = argparse.ArgumentParser(description="Serve the local review UI for an analyzed Apple Photos batch.")
    parser.add_argument("--analysis-dir", type=Path, default=DEFAULT_ANALYSIS_DIR, help="Analysis directory (default: analysis)")
    parser.add_argument("--batch", default=None, help="Specific batch directory name to review (default: oldest lacking selected.json)")
    parser.add_argument("--host", default=DEFAULT_HOST, help=f"Bind host (default: {DEFAULT_HOST})")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"Bind port (default: {DEFAULT_PORT})")
    parser.add_argument("--open", action="store_true", help="Open the review UI in the default browser")
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    batch_dir = select_batch_dir(args.analysis_dir, args.batch)
    server = create_server(batch_dir, host=args.host, port=args.port)
    url = f"http://{args.host}:{server.server_port}/"
    print(f"Reviewing {batch_dir.name} at {url}")
    print("Press Ctrl+C to stop.")
    sys.stdout.flush()
    if args.open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped review server.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
