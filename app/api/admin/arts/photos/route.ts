import { NextResponse } from 'next/server';

import { ArtsRepository } from '@/lib/arts/repository';
import type { ArtPhoto } from '@/lib/arts/schemas';
import { apiError, requireAuthorApi } from '@/lib/http/admin-api';
import { getCloudinaryMediaProvider } from '@/lib/media/provider';

export const runtime = 'nodejs';

const MAX_PHOTOS = 200;

export async function GET() {
  const authorization = await requireAuthorApi();
  if (authorization.response) return authorization.response;

  try {
    const repository = await ArtsRepository.connect();
    const [waiting, skipped] = await Promise.all([
      repository.listPhotosByStatus('pending', MAX_PHOTOS + 1),
      repository.listPhotosByStatus('ignored', MAX_PHOTOS + 1),
    ]);
    const mediaAssets = await repository.findMediaAssetsByIds(
      [...waiting, ...skipped].map((photo) => photo.mediaAssetId),
    );
    const mediaById = new Map(mediaAssets.map((asset) => [asset._id, asset]));
    const provider = getCloudinaryMediaProvider();
    const serialize = (photos: ArtPhoto[]) => ({
      hasMore: photos.length > MAX_PHOTOS,
      photos: photos.slice(0, MAX_PHOTOS).flatMap((photo) => {
        const asset = mediaById.get(photo.mediaAssetId);
        if (!asset) return [];
        return [{
          photoId: photo._id,
          filename: asset.originalFilename,
          imageUrl: provider.buildImageUrl({
            providerPublicId: asset.providerPublicId,
            version: asset.version,
            width: 320,
            sourceWidth: asset.width,
            sourceHeight: asset.height,
          }),
          ...(photo.takenAt ? { takenAt: photo.takenAt } : {}),
        }];
      }),
    });

    return NextResponse.json({ waiting: serialize(waiting), skipped: serialize(skipped) });
  } catch (error) {
    console.error('Unable to list art photos', error);
    return apiError('ART_PHOTOS_FAILED', 'Unable to load your uploaded photos right now', 503);
  }
}
