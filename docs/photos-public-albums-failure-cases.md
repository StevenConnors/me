# Public Photos albums view failure cases

Before updating `/photos` for "Browse all photos" and multi-album rendering:

- `/photos` shows "Browse by theme" instead of a top "Browse all photos" link to `/photos/themes`.
- When a photo belongs to two albums across a pagination boundary, clicking Load More drops the second album's copy because `PhotosGallery` deduplicates incoming items by `photo.id` instead of placement `blockId`.
- Clicking the second album's tile for a shared photo opens the lightbox at the first album's index instead of the clicked placement.
- Sharing a cover photo across two albums or rendering repeated placements triggers React duplicate-key warnings or hides the wrong tile.
- Performance: updating `/photos` increases LCP, CLS, TBT, or JS bundle size beyond budget.
