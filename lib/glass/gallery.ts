import 'server-only';

import type { GalleryMediaItem } from '@/components/MediaGrid';
import { MediaCollectionRepository } from '@/lib/media/collections';
import { getCloudinaryMediaProvider } from '@/lib/media/provider';
import { MediaRepository } from '@/lib/media/repository';
import type { MediaAsset } from '@/lib/media/schemas';
import { PhotosPageRepository } from '@/lib/photos/repository';
import type { PhotosMediaBlock, PhotosPageBlock } from '@/lib/photos/schemas';

/**
 * Glass is an ordered view over assets in the application media library.
 * Reads the published "Glass" Album on PhotosPage first, falling back to the
 * legacy "Glass" media_collections document when no ready Glass album images
 * are published.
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

export function resolveGlassItemMetadata(
  asset: Pick<MediaAsset, 'altText' | 'title' | 'captureDate' | 'createdAt'>,
  index: number,
  block?: Pick<PhotosMediaBlock, 'decorative' | 'altText' | 'displayDate'>,
): { alt: string; group: string } {
  const alt = block?.decorative
    ? ''
    : block?.altText?.trim() || asset.altText?.trim() || asset.title?.trim() || `Glass photograph ${index + 1}`;
  const dateString = block?.displayDate || asset.captureDate;
  const group = monthLabel.format(dateString ? new Date(`${dateString}T00:00:00Z`) : asset.createdAt);
  return { alt, group };
}

async function resolveReadyImages(
  mediaRepository: MediaRepository,
  orderedIds: string[],
): Promise<MediaAsset[]> {
  if (!orderedIds.length) return [];
  const records = await mediaRepository.findByIds(orderedIds);
  const recordsById = new Map(records.map((record) => [record._id, record]));
  return orderedIds
    .map((id) => recordsById.get(id))
    .filter((record): record is MediaAsset => Boolean(
      record && record.status === 'ready' && record.resourceType === 'image',
    ));
}

export async function loadGlassGallery(): Promise<GalleryMediaItem[]> {
  const [photosRepository, mediaRepository] = await Promise.all([
    PhotosPageRepository.connect(),
    MediaRepository.connect(),
  ]);
  const photosPage = await photosRepository.get();
  const albumBlocks = extractGlassAlbumBlocks(photosPage?.publishedDocument?.blocks ?? []);

  let entries: Array<{ asset: MediaAsset; block?: PhotosMediaBlock }> = [];
  if (albumBlocks.length) {
    const albumImages = await resolveReadyImages(
      mediaRepository,
      albumBlocks.map((block) => block.mediaAssetId),
    );
    const imagesById = new Map(albumImages.map((asset) => [asset._id, asset]));
    entries = albumBlocks
      .map((block) => {
        const asset = imagesById.get(block.mediaAssetId);
        return asset ? { asset, block } : null;
      })
      .filter((entry): entry is { asset: MediaAsset; block: PhotosMediaBlock } => entry !== null);
  }

  if (!entries.length) {
    const collectionRepository = await MediaCollectionRepository.connect();
    const glassCollection = (await collectionRepository.list()).find((collection) => collection.name === 'Glass');
    if (!glassCollection?.mediaAssetIds.length) return [];
    const collectionImages = await resolveReadyImages(mediaRepository, glassCollection.mediaAssetIds);
    entries = collectionImages.map((asset) => ({ asset }));
  }

  if (!entries.length) return [];

  const provider = getCloudinaryMediaProvider();
  return entries.map(({ asset, block }, index) => {
    const image = {
      providerPublicId: asset.providerPublicId,
      version: asset.version,
      sourceWidth: asset.width,
      sourceHeight: asset.height,
    };
    const { alt, group } = resolveGlassItemMetadata(asset, index, block);
    return {
      id: block?.id ?? asset._id,
      kind: 'photo',
      src: provider.buildImageUrl({ ...image, width: 1920 }),
      thumbnailSrc: provider.buildImageUrl({ ...image, width: 768 }),
      width: asset.width,
      height: asset.height,
      alt,
      group,
    };
  });
}
