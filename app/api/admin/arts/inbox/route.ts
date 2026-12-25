import { NextRequest, NextResponse } from 'next/server';

import { apiError, requireImportApi } from '@/lib/http/admin-api';
import { ArtsRepository } from '@/lib/arts/repository';
import type { ArtPhoto } from '@/lib/arts/schemas';
import { getCloudinaryMediaProvider } from '@/lib/media/provider';
import type { MediaAsset } from '@/lib/media/schemas';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const authorization = requireImportApi(request);
  if (authorization.response) return authorization.response;

  const limitValue = request.nextUrl.searchParams.get('limit');
  const limit = limitValue === null ? 50 : Number(limitValue);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return apiError('INVALID_LIMIT', 'limit must be an integer from 1 to 100', 400);
  }

  try {
    const repository = await ArtsRepository.connect();
    const photos: ArtPhoto[] = [];
    const mediaById = new Map<string, MediaAsset>();
    while (photos.length < limit) {
      const remaining = limit - photos.length;
      const batch = await repository.listInbox(remaining);
      if (!batch.length) break;

      const mediaAssets = await repository.findMediaAssetsByIds(batch.map((photo) => photo.mediaAssetId));
      const batchMediaById = new Map(mediaAssets.map((asset) => [asset._id, asset]));
      const stalePhotoIds = batch
        .filter((photo) => !batchMediaById.has(photo.mediaAssetId))
        .map((photo) => photo._id);
      await repository.markPhotos(stalePhotoIds, 'ignored');

      for (const photo of batch) {
        const asset = batchMediaById.get(photo.mediaAssetId);
        if (!asset) continue;
        photos.push(photo);
        mediaById.set(asset._id, asset);
      }

      if (batch.length < remaining) break;
    }

    const provider = getCloudinaryMediaProvider();
    return NextResponse.json({
      photos: photos.flatMap((photo) => {
        const asset = mediaById.get(photo.mediaAssetId);
        if (!asset) return [];
        return [{
          photoId: photo._id,
          mediaAssetId: photo.mediaAssetId,
          imageUrl: provider.buildImageUrl({
            providerPublicId: asset.providerPublicId,
            version: asset.version,
            width: 1600,
            sourceWidth: asset.width,
            sourceHeight: asset.height,
          }),
          ...(photo.takenAt ? { takenAt: photo.takenAt } : {}),
          ...(photo.location ? { location: photo.location } : {}),
          ...(photo.album ? { album: photo.album } : {}),
          ...(photo.batchId ? { batchId: photo.batchId } : {}),
        }];
      }),
    });
  } catch (error) {
    console.error('Unable to load art inbox', error);
    return apiError('ART_INBOX_FAILED', 'Unable to load the art inbox right now', 503);
  }
}
