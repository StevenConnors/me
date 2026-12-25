import { NextRequest, NextResponse } from 'next/server';

import { ArtworkStatusSchema } from '@/lib/arts/schemas';
import { ArtsRepository } from '@/lib/arts/repository';
import { serializeReviewArtwork } from '@/lib/arts/review';
import { apiError, requireAuthorApi } from '@/lib/http/admin-api';
import { getCloudinaryMediaProvider } from '@/lib/media/provider';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const authorization = await requireAuthorApi();
  if (authorization.response) return authorization.response;

  const parsedStatus = ArtworkStatusSchema.safeParse(request.nextUrl.searchParams.get('status') ?? 'draft');
  if (!parsedStatus.success) {
    return apiError('INVALID_ARTWORK_STATUS', 'status must be draft, published, or rejected', 400);
  }

  try {
    const repository = await ArtsRepository.connect();
    const artworks = await repository.listArtworksByStatus(parsedStatus.data);
    const mediaIds = Array.from(new Set(artworks.flatMap((artwork) => artwork.photos.map((photo) => photo.mediaAssetId))));
    const [artists, mediaAssets] = await Promise.all([
      repository.findArtistsBySlugs(artworks.map((artwork) => artwork.artistSlug)),
      repository.findMediaAssetsByIds(mediaIds),
    ]);
    const artistsBySlug = new Map(artists.map((artist) => [artist._id, artist]));
    const mediaById = new Map(mediaAssets.map((asset) => [asset._id, asset]));
    const provider = getCloudinaryMediaProvider();

    return NextResponse.json({
      artworks: artworks.map((artwork) => serializeReviewArtwork(
        artwork,
        artistsBySlug.get(artwork.artistSlug) ?? null,
        mediaById,
        provider,
      )),
    });
  } catch (error) {
    console.error('Unable to load Arts review queue', error);
    return apiError('ART_REVIEW_FAILED', 'Unable to load the Arts review queue right now', 503);
  }
}
