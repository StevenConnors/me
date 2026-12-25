import 'server-only';

import { ArtsRepository } from '@/lib/arts/repository';
import {
  PublicArtsArtistSchema,
  PublicArtworkSchema,
  type PublicArtsArtist,
  type PublicArtwork,
} from '@/lib/arts/presentation';
import { getCloudinaryMediaProvider } from '@/lib/media/provider';
import type { Artist } from '@/lib/arts/schemas';

export async function loadPublicArts(): Promise<PublicArtsArtist[]> {
  const repository = await ArtsRepository.connect();
  const artworks = (await repository.listArtworksByStatus('published'))
    .filter((artwork) => artwork.evidence.tier !== 'unverified');
  const [artists, mediaAssets] = await Promise.all([
    repository.findArtistsBySlugs(artworks.map((artwork) => artwork.artistSlug)),
    repository.findMediaAssetsByIds(artworks.flatMap((artwork) => artwork.photos.map((photo) => photo.mediaAssetId))),
  ]);
  const artistsBySlug = new Map(artists.map((artist) => [artist._id, artist]));
  const assetsById = new Map(mediaAssets.map((asset) => [asset._id, asset]));
  const provider = getCloudinaryMediaProvider();
  const groups = new Map<string, { artist: Artist; artworks: PublicArtwork[] }>();

  for (const artwork of artworks) {
    const artist = artistsBySlug.get(artwork.artistSlug);
    if (!artist) continue;
    const photos = artwork.photos.flatMap((photo) => {
      const asset = assetsById.get(photo.mediaAssetId);
      if (!asset || asset.status !== 'ready' || asset.resourceType !== 'image') return [];
      return [{
        ...photo,
        imageUrl: provider.buildImageUrl({
          providerPublicId: asset.providerPublicId,
          version: asset.version,
          width: 1400,
          sourceWidth: asset.width,
          sourceHeight: asset.height,
        }),
        width: asset.width,
        height: asset.height,
      }];
    });
    if (!photos.some((photo) => photo.role === 'primary')) continue;

    const publicArtwork = PublicArtworkSchema.parse({
      slug: artwork.slug,
      title: artwork.title,
      ...(artwork.year ? { year: artwork.year } : {}),
      ...(artwork.medium ? { medium: artwork.medium } : {}),
      ...(artwork.dimensions ? { dimensions: artwork.dimensions } : {}),
      ...(artwork.venue ? { venue: artwork.venue } : {}),
      ...(artwork.exhibition ? { exhibition: artwork.exhibition } : {}),
      ...(artwork.viewedOn ? { viewedOn: artwork.viewedOn } : {}),
      photos,
      ...(artwork.labelText ? { labelText: artwork.labelText } : {}),
      ...(artwork.wallTextExcerpt ? { wallTextExcerpt: artwork.wallTextExcerpt } : {}),
      ...(artwork.summary ? { summary: artwork.summary } : {}),
      sources: artwork.evidence.sources.map((source) => ({
        url: source.url,
        title: source.title,
        kind: source.kind,
        ...(source.referenceImageUrl ? { referenceImageUrl: source.referenceImageUrl } : {}),
      })),
      ...(artwork.personalNote ? { personalNote: artwork.personalNote } : {}),
    });

    const group = groups.get(artist._id) ?? { artist, artworks: [] };
    group.artworks.push(publicArtwork);
    groups.set(artist._id, group);
  }

  return Array.from(groups.values())
    .sort((left, right) => left.artist.sortName.localeCompare(right.artist.sortName))
    .map(({ artist, artworks: publishedArtworks }) => PublicArtsArtistSchema.parse({
      _id: artist._id,
      name: artist.name,
      sortName: artist.sortName,
      ...(artist.bio ? { bio: artist.bio } : {}),
      ...(artist.nationality ? { nationality: artist.nationality } : {}),
      ...(artist.birthYear !== undefined ? { birthYear: artist.birthYear } : {}),
      ...(artist.deathYear !== undefined ? { deathYear: artist.deathYear } : {}),
      artworks: publishedArtworks,
    }));
}

export function findPublicArtwork(groups: PublicArtsArtist[], slug: string): {
  artist: PublicArtsArtist;
  artwork: PublicArtwork;
} | null {
  for (const artist of groups) {
    const artwork = artist.artworks.find((candidate) => candidate.slug === slug);
    if (artwork) return { artist, artwork };
  }
  return null;
}
