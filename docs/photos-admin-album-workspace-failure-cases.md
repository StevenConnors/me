# Admin Photos album workspace failure cases

Before adding the unplaced library panel and unifying `/admin/photos` on Album vocabulary:

- Uploaded picks in `media_assets` that are not yet in `PhotosPage.draftDocument` do not appear as unplaced assets in `/admin/photos`.
- The author cannot select unplaced library photos in `/admin/photos` and group them into a new or existing album in one step.
- Adding a photo that already belongs to one album into a second album is blocked because `MediaPicker` disables every asset already on the page instead of only assets already in the target album.
- `/admin/photos` mixes "section" and "album" terminology across toolbar buttons, move controls, and headings instead of using "Album" consistently.
- `GET /api/admin/media?unplaced=true` is unsupported, forcing the client to download the entire library to find unplaced uploads.
