import { NextResponse } from 'next/server';
import { ZodError } from 'zod';

import { apiError, requireImportApi } from '@/lib/http/admin-api';
import { ArtsRepository, ArtSlugConflictError } from '@/lib/arts/repository';
import { ArtDraftBatchSchema } from '@/lib/arts/schemas';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const authorization = requireImportApi(request);
  if (authorization.response) return authorization.response;

  try {
    const input = ArtDraftBatchSchema.parse(await request.json());
    const repository = await ArtsRepository.connect();
    const referencedMediaIds = Array.from(new Set(
      input.artworks.flatMap((artwork) => artwork.photos.map((photo) => photo.mediaAssetId)),
    ));
    const photosToMark = [...input.processedPhotoIds, ...input.ignoredPhotoIds];
    const [referencedPhotos, markingPhotos] = await Promise.all([
      repository.findPhotosByMediaAssetIds(referencedMediaIds),
      repository.findPhotosByIds(photosToMark),
    ]);
    const foundMediaIds = new Set(referencedPhotos.map((photo) => photo.mediaAssetId));
    if (referencedMediaIds.some((mediaAssetId) => !foundMediaIds.has(mediaAssetId))) {
      return apiError('ART_PHOTO_NOT_FOUND', 'Every artwork photo must come from the art-photo inbox', 400);
    }
    const foundPhotoIds = new Set(markingPhotos.map((photo) => photo._id));
    if (photosToMark.some((photoId) => !foundPhotoIds.has(photoId))) {
      return apiError('ART_PHOTO_NOT_FOUND', 'A processed or ignored photo is not in the art-photo inbox', 400);
    }

    const requestedArtistSlugs = new Set(input.artists.map((artist) => artist.slug));
    const referencedArtistSlugs = Array.from(new Set(
      input.artworks
        .map((artwork) => artwork.artistSlug)
        .filter((artistSlug) => !requestedArtistSlugs.has(artistSlug)),
    ));
    const [existingArtists, existingArtworks, existingClientKeys] = await Promise.all([
      repository.findArtistsBySlugs(referencedArtistSlugs),
      repository.findArtworksBySlugs(input.artworks.map((artwork) => artwork.slug)),
      repository.findArtworksByClientKeys(input.artworks.map((artwork) => artwork.clientKey)),
    ]);
    const existingArtistSlugs = new Set(existingArtists.map((artist) => artist._id));
    const missingArtistSlug = referencedArtistSlugs.find((slug) => !existingArtistSlugs.has(slug));
    if (missingArtistSlug) {
      return apiError('ARTIST_NOT_FOUND', `Artist ${missingArtistSlug} does not exist`, 400);
    }

    const knownClientKeys = new Set(existingClientKeys.map((artwork) => artwork.clientKey));
    const artworksBySlug = new Map(existingArtworks.map((artwork) => [artwork.slug, artwork]));
    for (const artwork of input.artworks) {
      if (knownClientKeys.has(artwork.clientKey)) continue;
      const existing = artworksBySlug.get(artwork.slug);
      if (existing && existing.clientKey !== artwork.clientKey) {
        throw new ArtSlugConflictError(artwork.slug);
      }
    }

    await Promise.all(input.artists.map((artist) => repository.upsertAgentArtist(artist)));
    const results = await Promise.all(input.artworks.map((artwork) => repository.insertDraftArtwork(artwork)));
    await Promise.all([
      repository.markPhotos(input.processedPhotoIds, 'processed'),
      repository.markPhotos(input.ignoredPhotoIds, 'ignored'),
    ]);
    return NextResponse.json({
      createdArtworkIds: results.filter((result) => result.created).map((result) => result.artwork._id),
      skippedClientKeys: results.filter((result) => !result.created).map((result) => result.artwork.clientKey),
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return apiError('INVALID_ART_DRAFTS', 'The draft batch is invalid', 400, error.issues);
    }
    if (error instanceof ArtSlugConflictError) {
      return apiError(error.code, 'An artwork with that slug already exists', 409);
    }
    console.error('Unable to save art drafts', error);
    return apiError('ART_DRAFTS_FAILED', 'Unable to save art drafts right now', 503);
  }
}
