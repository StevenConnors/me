import type { PhotosMediaBlock, PhotosPageBlock, PhotosPageDocument } from '@/lib/photos/schemas';

import type {
  ApplePhotosImportedAlbum,
  ApplePhotosImportedPhoto,
  ApplePhotosSyncRequest,
} from './schemas';

export type ApplePhotosSyncSummary = {
  albumsAdded: number;
  photosAdded: number;
  photosUpdated: number;
  photosRemoved: number;
  sectionsRemoved: number;
  duplicatePhotoIds: string[];
};

export type ApplePhotosSyncPlan = {
  document: PhotosPageDocument;
  albums: ApplePhotosImportedAlbum[];
  photos: ApplePhotosImportedPhoto[];
  summary: ApplePhotosSyncSummary;
};

/** Index after the last block of the section run that starts at `sectionIndex`. */
function runEnd(blocks: PhotosPageBlock[], sectionIndex: number): number {
  const next = blocks.findIndex((block, index) => index > sectionIndex && block.type === 'section');
  return next === -1 ? blocks.length : next;
}

function runMedia(blocks: PhotosPageBlock[], sectionId: string): PhotosMediaBlock[] {
  const sectionIndex = blocks.findIndex((block) => block.id === sectionId);
  if (sectionIndex === -1) return [];
  return blocks
    .slice(sectionIndex + 1, runEnd(blocks, sectionIndex))
    .filter((block): block is PhotosMediaBlock => block.type === 'media');
}

function placementKey(sourceAlbumId: string | undefined, sourcePhotoId: string): string {
  return sourceAlbumId ? `${sourceAlbumId}\0${sourcePhotoId}` : sourcePhotoId;
}

/**
 * Merge the Photos.app folder into the draft without undoing author edits:
 * blocks the author moved, retitled or annotated keep their place and copy.
 * Only blocks this import created are swapped or removed.
 */
export function planApplePhotosSync(input: {
  document: PhotosPageDocument;
  albums: ApplePhotosImportedAlbum[];
  photos: ApplePhotosImportedPhoto[];
  request: ApplePhotosSyncRequest;
  createId: () => string;
}): ApplePhotosSyncPlan {
  const blocks: PhotosPageBlock[] = [...input.document.blocks];
  const sectionIdByAlbum = new Map(input.albums.map((album) => [album.sourceAlbumId, album.sectionBlockId]));
  const albumIdByBlockId = new Map<string, string>();
  for (const album of input.albums) {
    for (const block of runMedia(blocks, album.sectionBlockId)) {
      albumIdByBlockId.set(block.id, album.sourceAlbumId);
    }
  }
  const previousByKey = new Map<string, ApplePhotosImportedPhoto>();
  const legacyByPhotoId = new Map<string, ApplePhotosImportedPhoto>();
  for (const photo of input.photos) {
    const resolvedAlbumId = photo.sourceAlbumId ?? (photo.blockId ? albumIdByBlockId.get(photo.blockId) : undefined);
    if (resolvedAlbumId) {
      previousByKey.set(placementKey(resolvedAlbumId, photo.sourcePhotoId), { ...photo, sourceAlbumId: resolvedAlbumId });
    } else {
      legacyByPhotoId.set(photo.sourcePhotoId, photo);
    }
  }
  const nextPhotos = new Map<string, ApplePhotosImportedPhoto>(previousByKey);
  const nextAlbums: ApplePhotosImportedAlbum[] = [];
  const syncedKeys = new Set<string>();
  const claimedLegacyIds = new Set<string>();
  const adoptedBlockIds = new Set<string>();
  const requestedKeys = new Set(input.request.albums.flatMap((album) => (
    album.photos.map((photo) => placementKey(album.sourceAlbumId, photo.sourcePhotoId))
  )));
  const requestedPhotoIds = new Set(input.request.albums.flatMap((album) => album.photos.map((photo) => photo.sourcePhotoId)));
  const departingByBlockId = new Map<string, { key?: string; photo: ApplePhotosImportedPhoto }>();
  for (const [key, photo] of Array.from(previousByKey.entries())) {
    if (photo.blockId && !requestedKeys.has(key)) departingByBlockId.set(photo.blockId, { key, photo });
  }
  for (const photo of Array.from(legacyByPhotoId.values())) {
    if (photo.blockId && !requestedPhotoIds.has(photo.sourcePhotoId)) departingByBlockId.set(photo.blockId, { photo });
  }
  // Pre-adopt any departing imported block the author already moved into its destination album,
  // so departingBlockIds excludes it before cover checks run for earlier photos in that album.
  for (const album of input.request.albums) {
    const sectionBlockId = sectionIdByAlbum.get(album.sourceAlbumId);
    if (!sectionBlockId) continue;
    const sectionMedia = runMedia(blocks, sectionBlockId);
    for (const photo of album.photos) {
      const key = placementKey(album.sourceAlbumId, photo.sourcePhotoId);
      if (previousByKey.has(key)) continue;
      const movedHere = sectionMedia.find((block) => {
        const departing = departingByBlockId.get(block.id);
        return departing && departing.photo.sourcePhotoId === photo.sourcePhotoId;
      });
      if (!movedHere) continue;
      const departing = departingByBlockId.get(movedHere.id)!;
      previousByKey.set(key, { ...departing.photo, sourceAlbumId: album.sourceAlbumId });
      adoptedBlockIds.add(movedHere.id);
      departingByBlockId.delete(movedHere.id);
      if (departing.key) nextPhotos.delete(departing.key);
    }
  }
  const departingBlockIds = new Set(departingByBlockId.keys());
  const summary: ApplePhotosSyncSummary = {
    albumsAdded: 0, photosAdded: 0, photosUpdated: 0, photosRemoved: 0, sectionsRemoved: 0, duplicatePhotoIds: [],
  };

  for (const album of input.request.albums) {
    const sectionBlockId = sectionIdByAlbum.get(album.sourceAlbumId) ?? input.createId();
    nextAlbums.push({ sourceAlbumId: album.sourceAlbumId, sectionBlockId });
    if (!blocks.some((block) => block.id === sectionBlockId)) {
      blocks.push({ id: sectionBlockId, type: 'section', title: album.title });
      summary.albumsAdded += 1;
    }

    const seenInAlbum = new Set<string>();
    for (const photo of album.photos) {
      if (seenInAlbum.has(photo.sourcePhotoId)) {
        summary.duplicatePhotoIds.push(photo.sourcePhotoId);
        continue;
      }
      seenInAlbum.add(photo.sourcePhotoId);
      const key = placementKey(album.sourceAlbumId, photo.sourcePhotoId);
      syncedKeys.add(key);

      const sectionMedia = runMedia(blocks, sectionBlockId);
      let previous = previousByKey.get(key);
      if (!previous && !claimedLegacyIds.has(photo.sourcePhotoId)) {
        previous = legacyByPhotoId.get(photo.sourcePhotoId);
        if (previous) claimedLegacyIds.add(photo.sourcePhotoId);
      }

      const previousBlockId = previous?.blockId;
      const existingIndex = previousBlockId ? blocks.findIndex((block) => block.id === previousBlockId) : -1;
      const existing = blocks[existingIndex];

      const coverTaken = sectionMedia
        .some((block) => block.albumRole === 'cover' && !departingBlockIds.has(block.id));
      const placedInSection = sectionMedia.some((block) => block.id !== existing?.id
        && !departingBlockIds.has(block.id)
        && block.mediaAssetId === photo.mediaAssetId);

      if (existing?.type === 'media') {
        // A media asset may appear once per album; keep the old upload if the author already placed the new one here.
        let updated: PhotosMediaBlock = existing;
        if (existing.mediaAssetId !== photo.mediaAssetId && !placedInSection) {
          updated = { ...updated, mediaAssetId: photo.mediaAssetId };
          summary.photosUpdated += 1;
        }
        const inOwnSection = sectionMedia.some((block) => block.id === existing.id);
        const coverTagAdded = photo.cover && !previous?.cover;
        if (coverTagAdded && !coverTaken && !existing.albumRole && inOwnSection) updated = { ...updated, albumRole: 'cover' };
        blocks[existingIndex] = updated;
        nextPhotos.set(key, { ...photo, sourceAlbumId: album.sourceAlbumId, blockId: existing.id });
        continue;
      }
      // The author already placed this upload in this album; leave their block alone and do not add a copy.
      if (placedInSection) {
        nextPhotos.set(key, { ...photo, sourceAlbumId: album.sourceAlbumId });
        continue;
      }

      const block: PhotosMediaBlock = {
        id: input.createId(),
        type: 'media',
        mediaAssetId: photo.mediaAssetId,
        decorative: false,
        ...(photo.caption ? { caption: photo.caption } : {}),
        ...(photo.altText ? { altText: photo.altText } : {}),
        ...(photo.cover && !coverTaken ? { albumRole: 'cover' as const } : {}),
      };
      blocks.splice(runEnd(blocks, blocks.findIndex((candidate) => candidate.id === sectionBlockId)), 0, block);
      nextPhotos.set(key, { ...photo, sourceAlbumId: album.sourceAlbumId, blockId: block.id });
      summary.photosAdded += 1;
    }
  }

  for (const [key, previous] of Array.from(previousByKey.entries())) {
    if (syncedKeys.has(key) || !previous.blockId || adoptedBlockIds.has(previous.blockId)) continue;
    const index = blocks.findIndex((block) => block.id === previous.blockId);
    if (index !== -1) {
      blocks.splice(index, 1);
      summary.photosRemoved += 1;
    }
  }
  for (const [photoId, previous] of Array.from(legacyByPhotoId.entries())) {
    if (claimedLegacyIds.has(photoId) || (previous.blockId && adoptedBlockIds.has(previous.blockId))) continue;
    nextPhotos.set(photoId, previous);
    if (!previous.blockId) continue;
    const index = blocks.findIndex((block) => block.id === previous.blockId);
    if (index !== -1) {
      blocks.splice(index, 1);
      summary.photosRemoved += 1;
    }
  }

  // Departed albums and photos keep their block IDs so a sync whose draft write
  // was lost (author save, crash) can still remove them on the next run.
  const requestedAlbumIds = new Set(nextAlbums.map((album) => album.sourceAlbumId));
  nextAlbums.push(...input.albums.filter((album) => !requestedAlbumIds.has(album.sourceAlbumId)));
  const importedSectionIds = Array.from(new Set(nextAlbums.map((album) => album.sectionBlockId)));
  for (const sectionId of importedSectionIds) {
    const index = blocks.findIndex((block) => block.id === sectionId);
    if (index !== -1 && runMedia(blocks, sectionId).length === 0) {
      blocks.splice(index, 1);
      summary.sectionsRemoved += 1;
    }
  }

  return {
    document: { ...input.document, blocks },
    albums: nextAlbums,
    photos: Array.from(nextPhotos.values()).map((photo) => ({
      ...(photo.sourceAlbumId ? { sourceAlbumId: photo.sourceAlbumId } : {}),
      sourcePhotoId: photo.sourcePhotoId,
      sourceVersion: photo.sourceVersion,
      mediaAssetId: photo.mediaAssetId,
      ...(photo.blockId ? { blockId: photo.blockId } : {}),
      ...(photo.cover ? { cover: true } : {}),
    })),
    summary,
  };
}
