import { NextRequest, NextResponse } from 'next/server';
import { ZodError } from 'zod';

import { PUBLIC_CACHE_TAGS, revalidatePublicTags } from '@/lib/cache/public-data';
import { ArtsRepository, ArtEditConflictError } from '@/lib/arts/repository';
import { ArtistAuthorPatchSchema } from '@/lib/arts/schemas';
import { apiError, requireAuthorApi } from '@/lib/http/admin-api';

export const runtime = 'nodejs';

type RouteContext = { params: Promise<{ slug: string }> };

export async function PATCH(request: NextRequest, context: RouteContext) {
  const authorization = await requireAuthorApi();
  if (authorization.response) return authorization.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('INVALID_ARTIST_UPDATE', 'The artist update must be valid JSON', 400);
  }
  const parsed = ArtistAuthorPatchSchema.safeParse(body);
  if (!parsed.success) {
    return apiError('INVALID_ARTIST_UPDATE', 'The artist update is invalid', 400, parsed.error.issues);
  }

  try {
    const { slug } = await context.params;
    const artist = await (await ArtsRepository.connect()).updateArtist(slug, parsed.data);
    if (!artist) return apiError('ARTIST_NOT_FOUND', 'This artist no longer exists', 404);
    revalidatePublicTags(PUBLIC_CACHE_TAGS.arts);
    return NextResponse.json({ artist });
  } catch (error) {
    if (error instanceof ArtEditConflictError) {
      return apiError(error.code, 'This artist changed in another session', 409);
    }
    if (error instanceof ZodError) {
      return apiError('INVALID_ARTIST_UPDATE', 'The artist update is invalid', 400, error.issues);
    }
    console.error('Unable to update artist', error);
    return apiError('ARTIST_UPDATE_FAILED', 'Unable to update this artist right now', 503);
  }
}
