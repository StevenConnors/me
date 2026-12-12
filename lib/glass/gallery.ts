import 'server-only';

import type { GalleryMediaItem } from '@/components/MediaGrid';
import { MediaCollectionRepository } from '@/lib/media/collections';
import { getCloudinaryMediaProvider } from '@/lib/media/provider';
import { MediaRepository } from '@/lib/media/repository';
import { PhotosPageRepository } from '@/lib/photos/repository';
import type { PhotosMediaBlock, PhotosPageBlock } from '@/lib/photos/schemas';

/**
 * Glass is an ordered view over assets in the application media library.
 * Reads the published "Glass" Album on PhotosPage first, falling back to the
 * legacy "Glass" media_collections document when no Glass album is published.
 */
const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function extractGlassAlbumBlocks(blocks: PhotosPageBlock[]): PhotosMediaBlock[] {
  const result: PhotosMediaBlock[] = [];
  let inGlassAlbum = false;
  for (const block of blocks) {
    if (block.type === 'section') {
      inGlassAlbum = (block.title ?? '').trim().toLowerCase() === 'glass';
      continue;
    }
    if (inGlassAlbum && block.type === 'media') {
      result.push(block);
    }
  }
  return result;
}

export async function loadGlassGallery(): Promise<GalleryMediaItem[]> {
  const photosRepository = await PhotosPageRepository.connect();
  const photosPage = await photosRepository.get();
  const albumBlocks = extractGlassAlbumBlocks(photosPage?.publishedDocument?.blocks ?? []);

  let orderedIds: string[] = [];
  const blockAltByMediaId = new Map<string, string>();
  if (albumBlocks.length) {
    orderedIds = albumBlocks.map((block) => block.mediaAssetId);
    for (const block of albumBlocks) {
      if (block.altText?.trim()) blockAltByMediaId.set(block.mediaAssetId, block.altText.trim());
    }
  } else {
    const collectionRepository = await MediaCollectionRepository.connect();
    const glassCollection = (await collectionRepository.list()).find((collection) => collection.name === 'Glass');
    if (!glassCollection?.mediaAssetIds.length) return [];
    orderedIds = glassCollection.mediaAssetIds;
  }

  const mediaRepository = await MediaRepository.connect();
  const records = await mediaRepository.findByIds(orderedIds);
  const recordsById = new Map(records.map((record) => [record._id, record]));
  const images = orderedIds
    .map((id) => recordsById.get(id))
    .filter((record): record is NonNullable<typeof record> => Boolean(
      record && record.status === 'ready' && record.resourceType === 'image',
    ));
  if (!images.length) return [];

  const provider = getCloudinaryMediaProvider();
  return images.map((asset, index) => {
    const image = {
      providerPublicId: asset.providerPublicId,
      version: asset.version,
      sourceWidth: asset.width,
      sourceHeight: asset.height,
    };
    return {
      id: asset._id,
      kind: 'photo',
      src: provider.buildImageUrl({ ...image, width: 1920 }),
      thumbnailSrc: provider.buildImageUrl({ ...image, width: 768 }),
      width: asset.width,
      height: asset.height,
      alt: blockAltByMediaId.get(asset._id) || asset.altText?.trim() || asset.title?.trim() || `Glass photograph ${index + 1}`,
      group: monthLabel.format(asset.captureDate ? new Date(`${asset.captureDate}T00:00:00Z`) : asset.createdAt),
    };
  });
}
