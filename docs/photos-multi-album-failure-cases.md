# Photos multi-album membership failure cases

Before allowing a single media asset to belong to more than one album on the Photos page:

- Saving or publishing a `PhotosPage` draft with the same `mediaAssetId` in two different albums is rejected with a validation error instead of succeeding.
- Saving or publishing a `PhotosPage` draft with the same `mediaAssetId` twice inside the same album succeeds instead of failing validation.
- Existing `PhotosPage` documents (single-album placements, opening unsectioned photos, or legacy cursors without `blockId`) fail to parse or paginate.
- Paginating `/api/photos` across a page boundary when a photo appears in two albums loops infinitely, skips photos, or returns duplicate block placements.
- `/photos/themes` double-counts tags or renders duplicate tiles when a published photo belongs to more than one album.
- Two albums sharing the same cover photo lose one of their covers or show the wrong album metadata.
- Syncing a Photos.app photo that belongs to two synced albums drops it from the second album instead of placing it in both, or fails when it leaves only one of the two albums.
- Performance: multi-album resolution adds extra database round trips or increases public page JS.
