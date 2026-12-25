import { describe, expect, it } from 'vitest';

import { serializeReviewArtwork } from '@/lib/arts/review';
import { ArtistSchema, ArtworkSchema, type Artwork } from '@/lib/arts/schemas';
import { MediaAssetSchema, type MediaAsset } from '@/lib/media/schemas';

const now = new Date('2026-12-24T12:42:37.000Z');

function artwork(photos: Artwork['photos']): Artwork {
  return ArtworkSchema.parse({
    _id: 'review-artwork',
    slug: 'review-artwork',
    clientKey: 'review-artwork-client-key',
    artistSlug: 'review-artist',
    title: 'Review artwork',
    photos,
    labelText: 'Verbatim museum label text.',
    evidence: { tier: 'label', sources: [] },
    status: 'draft',
    createdBy: 'devin',
    createdAt: now,
    updatedAt: now,
  });
}

function mediaAsset(id: string, status: MediaAsset['status'] = 'ready'): MediaAsset {
  return MediaAssetSchema.parse({
    _id: id,
    schemaVersion: 1,
    provider: 'cloudinary',
    providerAssetId: `provider-${id}`,
    providerPublicId: `arts/${id}`,
    resourceType: 'image',
    deliveryType: 'upload',
    version: 1,
    originalFilename: `${id}.jpg`,
    format: 'jpg',
    width: 1200,
    height: 800,
    bytes: 1_000,
    tags: ['arts-inbox'],
    showInPhotos: false,
    status,
    createdAt: now,
    updatedAt: now,
  });
}

const artist = ArtistSchema.parse({
  _id: 'review-artist',
  name: 'Review Artist',
  sortName: 'Review Artist',
  sourceUrls: [],
  createdBy: 'devin',
  createdAt: now,
  updatedAt: now,
});

const provider = {
  buildImageUrl: ({ providerPublicId }: { providerPublicId: string }) => `https://media.example/${providerPublicId}`,
};

describe('serializeReviewArtwork', () => {
  it('skips missing and non-ready assets while keeping the artwork', () => {
    const reviewArtwork = serializeReviewArtwork(
      artwork([
        { mediaAssetId: 'primary-media', role: 'primary' },
        { mediaAssetId: 'missing-detail', role: 'detail' },
        { mediaAssetId: 'pending-wall-text', role: 'wall-text' },
        { mediaAssetId: 'label-media', role: 'label' },
      ]),
      artist,
      new Map([
        ['primary-media', mediaAsset('primary-media')],
        ['pending-wall-text', mediaAsset('pending-wall-text', 'pending')],
        ['label-media', mediaAsset('label-media')],
      ]),
      provider,
    );

    expect(reviewArtwork.title).toBe('Review artwork');
    expect(reviewArtwork.photos.map(({ mediaAssetId }) => mediaAssetId)).toEqual([
      'primary-media',
      'label-media',
    ]);
  });

  it('keeps the card when its primary asset is missing and returns no artwork photos', () => {
    const reviewArtwork = serializeReviewArtwork(
      artwork([
        { mediaAssetId: 'missing-primary', role: 'primary' },
        { mediaAssetId: 'label-media', role: 'label' },
      ]),
      artist,
      new Map([['label-media', mediaAsset('label-media')]]),
      provider,
    );

    expect(reviewArtwork.title).toBe('Review artwork');
    expect(reviewArtwork.photos).toEqual([]);
  });
});
