import { NextRequest, NextResponse } from 'next/server';
import { ZodError } from 'zod';

import { PUBLIC_CACHE_TAGS, revalidatePublicTags } from '@/lib/cache/public-data';
import { ArtsRepository, ArtEditConflictError } from '@/lib/arts/repository';
import { ArtworkAuthorPatchSchema } from '@/lib/arts/schemas';
import { apiError, requireAuthorApi } from '@/lib/http/admin-api';
import { MediaRepository } from '@/lib/media/repository';

export const runtime = 'nodejs';

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: RouteContext) {
  const authorization = await requireAuthorApi();
  if (authorization.response) return authorization.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('INVALID_ARTWORK_UPDATE', 'The artwork update must be valid JSON', 400);
  }
  const parsed = ArtworkAuthorPatchSchema.safeParse(body);
  if (!parsed.success) {
    return apiError('INVALID_ARTWORK_UPDATE', 'The artwork update is invalid', 400, parsed.error.issues);
  }

  try {
    const { id } = await context.params;
    const artsRepository = await ArtsRepository.connect();
    if (parsed.data.status === 'published') {
      const current = await artsRepository.findArtworkById(id);
      if (!current) return apiError('ARTWORK_NOT_FOUND', 'This artwork no longer exists', 404);
      const primaryPhoto = current.photos.find((photo) => photo.role === 'primary');
      const primaryAsset = primaryPhoto
        ? await (await MediaRepository.connect()).findById(primaryPhoto.mediaAssetId)
        : null;
      if (!primaryAsset || primaryAsset.status !== 'ready' || primaryAsset.resourceType !== 'image') {
        return apiError(
          'PRIMARY_PHOTO_NOT_READY',
          'The primary photo must be a ready image before this artwork can be published',
          409,
        );
      }
    }
    const artwork = await artsRepository.updateArtwork(id, parsed.data);
    if (!artwork) return apiError('ARTWORK_NOT_FOUND', 'This artwork no longer exists', 404);
    revalidatePublicTags(PUBLIC_CACHE_TAGS.arts);
    return NextResponse.json({ artwork });
  } catch (error) {
    if (error instanceof ArtEditConflictError) {
      return apiError(error.code, 'This artwork changed in another session', 409);
    }
    if (error instanceof ZodError) {
      return apiError('INVALID_ARTWORK_UPDATE', 'The artwork update violates its evidence requirements', 400, error.issues);
    }
    console.error('Unable to update artwork', error);
    return apiError('ARTWORK_UPDATE_FAILED', 'Unable to update this artwork right now', 503);
  }
}
