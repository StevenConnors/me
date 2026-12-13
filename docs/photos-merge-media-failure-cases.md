# Failure Cases — Merge `/admin/media` into `/admin/photos`

- Admin navigation still exposes two separate top-level surfaces (`Photos` and `Media`), splitting photo upload/hygiene from album authoring.
- Visiting `/admin/media` renders a standalone page with the legacy Collections UI instead of redirecting to `/admin/photos?tab=library`.
- `/admin/photos` lacks an `Albums` / `Library` tab switcher, forcing authors to jump between routes to upload, edit metadata/tags, or filter unplaced assets.
- Reloading `/admin/photos?tab=library` does not stay on the `Library` tab.
- The `Library` tab still shows the legacy `Collections` creation/filtering UI alongside `Albums`, reintroducing a second grouping primitive.
