import { NextRequest, NextResponse } from 'next/server';
import { ZodError } from 'zod';

import { PUBLIC_CACHE_TAGS, revalidatePublicTags } from '@/lib/cache/public-data';
import { ArtsRepository, ArtEditConflictError } from '@/lib/arts/repository';
import { ArtworkAuthorPatchSchema } from '@/lib/arts/schemas';
import { apiError, requireAuthorApi } from '@/lib/http/admin-api';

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
    const artwork = await (await ArtsRepository.connect()).updateArtwork(id, parsed.data);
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
