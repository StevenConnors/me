import { describe, expect, it } from 'vitest';

import {
  ArtPhotoUploadMetadataSchema,
  ArtworkDraftInputSchema,
  ArtworkSchema,
} from '@/lib/arts/schemas';

const validDraft = {
  slug: 'gallery-work',
  clientKey: 'gallery-work-import-1',
  artistSlug: 'test-artist',
  title: 'Gallery work',
  photos: [{ mediaAssetId: 'media-primary', role: 'primary' }],
  evidence: {
    tier: 'unverified',
    sources: [],
  },
};

describe('artwork evidence invariants', () => {
  it('accepts ISO 8601 upload timestamps with timezone offsets', () => {
    const takenAt = '2026-12-24T12:42:37+09:00';

    expect(ArtPhotoUploadMetadataSchema.parse({ takenAt }).takenAt).toBe(takenAt);
  });

  it('requires exactly one primary photo', () => {
    expect(ArtworkDraftInputSchema.safeParse({
      ...validDraft,
      photos: [{ mediaAssetId: 'media-detail', role: 'detail' }],
    }).success).toBe(false);
    expect(ArtworkDraftInputSchema.safeParse({
      ...validDraft,
      photos: [
        { mediaAssetId: 'media-primary-1', role: 'primary' },
        { mediaAssetId: 'media-primary-2', role: 'primary' },
      ],
    }).success).toBe(false);
    expect(ArtworkDraftInputSchema.safeParse(validDraft).success).toBe(true);
  });

  it('requires a label photo and verbatim label text for label evidence', () => {
    expect(ArtworkDraftInputSchema.safeParse({
      ...validDraft,
      evidence: { tier: 'label', sources: [] },
      labelText: 'Museum transcription',
    }).success).toBe(false);
    expect(ArtworkDraftInputSchema.safeParse({
      ...validDraft,
      photos: [
        { mediaAssetId: 'media-primary', role: 'primary' },
        { mediaAssetId: 'media-label', role: 'label' },
      ],
      evidence: { tier: 'label', sources: [] },
    }).success).toBe(false);
    expect(ArtworkDraftInputSchema.safeParse({
      ...validDraft,
      photos: [
        { mediaAssetId: 'media-primary', role: 'primary' },
        { mediaAssetId: 'media-label', role: 'label' },
      ],
      labelText: 'Museum transcription',
      evidence: { tier: 'label', sources: [] },
    }).success).toBe(true);
  });

  it('requires a reference image for visual-match evidence', () => {
    expect(ArtworkDraftInputSchema.safeParse({
      ...validDraft,
      evidence: { tier: 'visual-match', sources: [{ url: 'https://museum.example/work', title: 'Record', kind: 'museum' }] },
    }).success).toBe(false);
    expect(ArtworkDraftInputSchema.safeParse({
      ...validDraft,
      evidence: {
        tier: 'visual-match',
        sources: [{
          url: 'https://museum.example/work',
          title: 'Record',
          kind: 'museum',
          referenceImageUrl: 'https://museum.example/work/image.jpg',
        }],
      },
    }).success).toBe(true);
  });

  it('rejects publishing unverified artwork', () => {
    expect(ArtworkSchema.safeParse({
      ...validDraft,
      _id: 'artwork-id',
      status: 'published',
      createdBy: 'author',
      createdAt: new Date(),
      updatedAt: new Date(),
    }).success).toBe(false);
  });

  it('requires HTTPS evidence source URLs', () => {
    expect(ArtworkDraftInputSchema.safeParse({
      ...validDraft,
      evidence: {
        tier: 'unverified',
        sources: [{ url: 'http://museum.example/work', title: 'Record', kind: 'museum' }],
      },
    }).success).toBe(false);
  });

  it('requires HTTPS exhibition URLs', () => {
    expect(ArtworkDraftInputSchema.safeParse({
      ...validDraft,
      exhibition: { title: 'Museum retrospective', url: 'http://museum.example/exhibitions/retrospective' },
    }).success).toBe(false);
    expect(ArtworkDraftInputSchema.safeParse({
      ...validDraft,
      exhibition: { title: 'Museum retrospective', url: 'https://museum.example/exhibitions/retrospective' },
    }).success).toBe(true);
  });
});
