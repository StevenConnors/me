# Photos Library Contact Sheet & Inspector — Failure Cases

## User-visible failure cases

1. **Inline card forms blow up grid rows**: Opening metadata editing on one photo expands a tall form inside the 3-column grid card, stretching sibling cards into blank white space and leaving only ~3 photos visible on screen.
2. **Photos pushed below the fold**: Full-width upload and Cloudinary video import boxes sit permanently above the Library grid.
3. **Noisy cards & cropped portraits**: Raw internal filenames (`journey-editor/...`) render as large serif headings on every card, and landscape crops hide portrait compositions.
4. **Bookkeeping tags leak into the Tags field**: Internal `upload-session-*` tags appear in the author's editable Tags input; saving shouldn't expose them or accidentally drop them.
5. **Stale list and full-page reload on delete**: Saving metadata does not update the visible grid item in place, and deleting calls `window.location.reload()`, losing scroll position and filters.
6. **Slow photo-by-photo triage**: Authors cannot click through photos with Prev/Next (or arrow keys) inside a persistent side inspector, nor multi-select for bulk deletion.
7. **Long Albums canvas has no quick jump**: On `/admin/photos` (Albums tab), navigating between many albums requires scrolling the entire masonry canvas without an album jump strip.
