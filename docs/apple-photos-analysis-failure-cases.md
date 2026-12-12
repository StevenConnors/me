# Apple Photos library analysis failure cases

Before letting `analyze_library.py` batch-score the author's Photos library and `review.py` serve picks:

- A default `next` run triggers Photos.app downloads for every iCloud-only photo in the window — hundreds of originals over the network for a scoring pass that only needs ~1024px derivatives. iCloud originals should download only when `--download` is passed (full-resolution originals are still fetched at `export_folder.py export` time for the selected picks either way).
- An iCloud-only photo with no usable local derivative is dropped silently instead of recorded in `errors`, or marked `scoredFromThumbnail: false`.
- A photo scored from a cached thumbnail is not flagged `thumbnail-only`, so the review UI cannot tell its scores are approximate.
- Photos from different countries or distant places (e.g. India, Tokyo, Las Vegas, Kutchan in one window) are merged into a single segment named after the majority city, because segmentation only splits on time gaps.
- Nearby stops on one stay (Tokyo wards, Kutchan/Kyowa) are split into separate segments because the place label differs, even though the photos are within the same area.
- The review UI orders a segment's photos by score instead of capture time, so a trip reads as a shuffled pile rather than a timeline.
- A long segment's photos wrap into rows or stretch the page instead of scrolling sideways inside the segment.
- A submitted selection that fails server-side (403, 500, non-JSON error page) surfaces a JSON parse error instead of the server's actual message.
- `state.json`'s cursor skips photos between the analyzed window and the previous cursor when advancing.
- `report.json` or `state.json` is left half-written on crash (no atomic replace).
- Two windows overlap or a re-run duplicates a batch entry in `state.json`.
