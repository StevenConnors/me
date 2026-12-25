import { NextRequest, NextResponse } from 'next/server';

import { apiError, requireImportApi } from '@/lib/http/admin-api';
import { ArtsRepository } from '@/lib/arts/repository';
import { getCloudinaryMediaProvider } from '@/lib/media/provider';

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
    const photos = await repository.listInbox(limit);
    const mediaAssets = await repository.findMediaAssetsByIds(photos.map((photo) => photo.mediaAssetId));
    const mediaById = new Map(mediaAssets.map((asset) => [asset._id, asset]));
    if (mediaById.size !== photos.length) {
      return apiError('ART_MEDIA_UNAVAILABLE', 'An inbox image is temporarily unavailable', 503);
    }
    const provider = getCloudinaryMediaProvider();
    return NextResponse.json({
      photos: photos.map((photo) => {
        const asset = mediaById.get(photo.mediaAssetId);
        if (!asset) throw new Error('Art inbox media lookup was incomplete');
        return {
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
        };
      }),
    });
  } catch (error) {
    console.error('Unable to load art inbox', error);
    return apiError('ART_INBOX_FAILED', 'Unable to load the art inbox right now', 503);
  }
}
