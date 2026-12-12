# Apple Photos Library Analysis & Review Pipeline

Batch-analyze a macOS Photos library in 3-month windows (newest to oldest), group photos into trips by time and place, review thumbnails locally, and upload only selected picks to the Cloudinary media library.

## Prerequisites

- macOS with Photos.app and `sips`
- Python venv with `osxphotos`, `Pillow`, and `numpy`:
  ```bash
  ~/.venvs/osxphotos/bin/pip install osxphotos pillow numpy
  ```
- Optional: `OPENAI_API_KEY` in `.env.local` (or shell environment) when running with `--vision`
- `.env.local` with `PHOTOS_IMPORT_SITE_URL` and `PHOTOS_IMPORT_TOKEN` for uploading picks to Cloudinary (same credentials used by `npm run photos:apple-sync`)

## Workflow

Overlap downloading/scoring the next 3-month window in the background while reviewing the current batch in your browser.

### 1. Analyze the first 3-month window

```bash
~/.venvs/osxphotos/bin/python scripts/apple-photos/analyze_library.py next
```

Options:
- `--vision`: score aesthetics with OpenAI Vision (`gpt-4.1-mini` by default, override with `--vision-model` or `MEDIA_ENRICHMENT_OPENAI_MODEL`). Without `--vision`, uses the local heuristic score (Laplacian blur, exposure clipping, colorfulness).
- `--gap-days 4`: split trips when consecutive photos are more than N days apart (default: `4`).
- `--months 3`: window size in months (default: `3`).
- `--max-edge 1024`: derivative max edge in pixels (default: `1024`).
- `--download`: download iCloud originals via Photos.app for iCloud-only photos before scoring. Off by default — without it, iCloud-only photos are scored from cached local thumbnails (`scoredFromThumbnail: true`, flagged `thumbnail-only`), which keeps analysis passes fast. Selected picks are still downloaded at full resolution during `export_folder.py export`.
- `--analysis-dir analysis`: output root directory (default: `analysis`, gitignored).

Check progress at any time:

```bash
~/.venvs/osxphotos/bin/python scripts/apple-photos/analyze_library.py status
```

### 2. Start the next batch in the background while reviewing

Kick off the next 3-month window in the background:

```bash
~/.venvs/osxphotos/bin/python scripts/apple-photos/analyze_library.py next > analysis/next.log 2>&1 &
```

Launch the local review server (automatically opens the oldest batch directory lacking `selected.json`):

```bash
python3 scripts/apple-photos/review.py --open
```

In the review UI:
- Photos are grouped into trip segments and sorted by `aestheticScore` descending.
- Quality badges highlight `blurry`, `overexposed`, `underexposed`, `low-color`, `thumbnail-only`, `near-duplicate`, duplicate group IDs (`dup-N`), and `iCloud`.
- Use per-photo checkboxes or segment-level **Select all** / **Select none**, then click **Submit selection**.

### 3. Import selected picks into Cloudinary

Submitting writes `analysis/batch-<start>/selected.json` and prints the exact follow-up command in both the terminal and the browser:

```bash
python3 scripts/apple-photos/export_folder.py export \
  --out /tmp/apple-photos-picks-batch-2026-09-11 \
  --uuid <UUID-1> --uuid <UUID-2> \
  | node scripts/apple-photos-sync.mjs --upload-exported --apply
```

Omit `--apply` to dry-run and inspect how many exported files are ready before uploading. Only the selected UUIDs are exported at full resolution (up to 4096px) and uploaded to Cloudinary.

## Output layout

```text
analysis/
  state.json                    # date cursor and completed batch summaries
  batch-2026-09-11/
    thumbs/
      <UUID>.jpg                # ~1024px review derivatives
    report.json                 # segments, per-photo scores, qualityFlags, phash, duplicateGroup
    selected.json               # written by review.py on submit (list of UUIDs)
```
