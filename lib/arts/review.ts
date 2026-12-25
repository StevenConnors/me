import 'server-only';

import { AdminReviewArtworkSchema, type AdminReviewArtwork } from '@/lib/arts/presentation';
import type { Artist, Artwork } from '@/lib/arts/schemas';
import type { MediaAsset } from '@/lib/media/schemas';
import type { MediaProvider } from '@/lib/media/providers/MediaProvider';

export function serializeReviewArtwork(
  artwork: Artwork,
  artist: Artist | null,
  mediaById: Map<string, MediaAsset>,
  provider: Pick<MediaProvider, 'buildImageUrl'>,
): AdminReviewArtwork {
  const photos = artwork.photos.flatMap((photo) => {
    const asset = mediaById.get(photo.mediaAssetId);
    if (!asset || asset.status !== 'ready' || asset.resourceType !== 'image') return [];
    return [{
      ...photo,
      imageUrl: provider.buildImageUrl({
        providerPublicId: asset.providerPublicId,
        version: asset.version,
        width: 1200,
        sourceWidth: asset.width,
        sourceHeight: asset.height,
      }),
      width: asset.width,
      height: asset.height,
    }];
  });
  const hasPrimaryPhoto = photos.some((photo) => photo.role === 'primary');

  return AdminReviewArtworkSchema.parse({
    _id: artwork._id,
    slug: artwork.slug,
    artistSlug: artwork.artistSlug,
    title: artwork.title,
    status: artwork.status,
    ...(artwork.year ? { year: artwork.year } : {}),
    ...(artwork.medium ? { medium: artwork.medium } : {}),
    ...(artwork.dimensions ? { dimensions: artwork.dimensions } : {}),
    ...(artwork.venue ? { venue: artwork.venue } : {}),
    ...(artwork.exhibition ? { exhibition: artwork.exhibition } : {}),
    ...(artwork.viewedOn ? { viewedOn: artwork.viewedOn } : {}),
    photos: hasPrimaryPhoto ? photos : [],
    ...(artwork.labelText ? { labelText: artwork.labelText } : {}),
    ...(artwork.wallTextExcerpt ? { wallTextExcerpt: artwork.wallTextExcerpt } : {}),
    ...(artwork.summary ? { summary: artwork.summary } : {}),
    evidence: artwork.evidence,
    ...(artwork.personalNote ? { personalNote: artwork.personalNote } : {}),
    artist: artist ? {
      _id: artist._id,
      name: artist.name,
      sortName: artist.sortName,
      ...(artist.bio ? { bio: artist.bio } : {}),
      ...(artist.nationality ? { nationality: artist.nationality } : {}),
      ...(artist.birthYear !== undefined ? { birthYear: artist.birthYear } : {}),
      ...(artist.deathYear !== undefined ? { deathYear: artist.deathYear } : {}),
    } : null,
  });
}
