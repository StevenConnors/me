# Apple Photos unified dedupe failure cases

Before unifying pick (`--upload-exported`) and album sync on `<uuid>@<version>`:

- A photo uploaded via `--upload-exported --apply` is recorded only under `pick:<uuid>` in the local journal and never registered in the server manifest, so a later album sync uploads a duplicate `media_assets` document.
- A photo already uploaded via album sync (`<uuid>@<version>`) is uploaded a second time when passed to `--upload-exported --apply` because pick mode ignores the server manifest and `<uuid>@<version>` keys.
- Legacy `pick:<uuid>` entries in an existing local journal cause a second upload instead of being reused when migrating to `<uuid>@<version>`.
- Registering pick uploads in the server manifest modifies `PhotosPage.draftDocument` or removes existing album placements instead of leaving the draft untouched.
- Running the media deduplication script without `--apply` mutates `media_assets` or page references instead of reporting a dry-run plan.
- Running the media deduplication script with `--apply` drops references in `photos_pages`, `media_collections`, or `apple_photos_imports`, or deletes a canonical asset that is still referenced.
