import { z } from 'zod';

import { GeoPointSchema } from '@/lib/media/schemas';

const nonEmptyString = z.string().trim().min(1);
const httpsUrl = z.string().url().refine(
  (value) => value.toLowerCase().startsWith('https://'),
  'URL must use HTTPS',
);
const slug = z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export const ArtPhotoStatusSchema = z.enum(['pending', 'processed', 'ignored']);

export const ArtPhotoSchema = z.object({
  _id: nonEmptyString,
  mediaAssetId: nonEmptyString,
  checksum: z.string().regex(/^[a-f0-9]{64}$/),
  takenAt: z.string().datetime({ offset: true }).optional(),
  location: GeoPointSchema.optional(),
  album: nonEmptyString.max(200).optional(),
  batchId: nonEmptyString.max(200).optional(),
  status: ArtPhotoStatusSchema,
  createdAt: z.date(),
  processedAt: z.date().optional(),
}).strict();
export type ArtPhoto = z.infer<typeof ArtPhotoSchema>;

export const ArtistSchema = z.object({
  _id: slug,
  name: nonEmptyString.max(200),
  sortName: nonEmptyString.max(200),
  bio: z.string().trim().max(4_000).optional(),
  nationality: nonEmptyString.max(120).optional(),
  birthYear: z.number().int().min(0).max(3000).optional(),
  deathYear: z.number().int().min(0).max(3000).optional(),
  sourceUrls: z.array(httpsUrl).max(100),
  createdBy: z.enum(['devin', 'author']),
  createdAt: z.date(),
  updatedAt: z.date(),
}).strict();
export type Artist = z.infer<typeof ArtistSchema>;

export const ArtistInputSchema = z.object({
  slug,
  name: nonEmptyString.max(200),
  sortName: nonEmptyString.max(200),
  bio: z.string().trim().max(4_000).optional(),
  nationality: nonEmptyString.max(120).optional(),
  birthYear: z.number().int().min(0).max(3000).optional(),
  deathYear: z.number().int().min(0).max(3000).optional(),
  sourceUrls: z.array(httpsUrl).max(100).default([]),
}).strict();
export type ArtistInput = z.infer<typeof ArtistInputSchema>;

export const ArtistAuthorPatchSchema = z.object({
  name: nonEmptyString.max(200).optional(),
  sortName: nonEmptyString.max(200).optional(),
  bio: z.string().trim().max(4_000).nullable().optional(),
  nationality: nonEmptyString.max(120).nullable().optional(),
  birthYear: z.number().int().min(0).max(3000).nullable().optional(),
  deathYear: z.number().int().min(0).max(3000).nullable().optional(),
  sourceUrls: z.array(httpsUrl).max(100).optional(),
}).strict().refine((patch) => Object.keys(patch).length > 0, 'At least one artist field must be updated');
export type ArtistAuthorPatch = z.infer<typeof ArtistAuthorPatchSchema>;

export const ArtworkPhotoSchema = z.object({
  mediaAssetId: nonEmptyString,
  role: z.enum(['primary', 'detail', 'label', 'wall-text']),
}).strict();

export const ArtEvidenceSourceSchema = z.object({
  url: httpsUrl,
  title: nonEmptyString.max(300),
  kind: z.enum(['museum', 'gallery', 'artist', 'press', 'other']),
  referenceImageUrl: httpsUrl.optional(),
}).strict();

export const ArtEvidenceSchema = z.object({
  tier: z.enum(['label', 'visual-match', 'unverified']),
  sources: z.array(ArtEvidenceSourceSchema).max(100),
  notes: z.string().trim().max(4_000).optional(),
}).strict();
export type ArtEvidence = z.infer<typeof ArtEvidenceSchema>;

const venueSchema = z.object({
  name: nonEmptyString.max(200),
  city: nonEmptyString.max(200).optional(),
  country: nonEmptyString.max(200).optional(),
}).strict();

const exhibitionSchema = z.object({
  title: nonEmptyString.max(300),
  startDate: z.string().date().optional(),
  endDate: z.string().date().optional(),
  url: httpsUrl.optional(),
}).strict();

const artworkContentSchema = z.object({
  slug,
  clientKey: nonEmptyString.max(200),
  artistSlug: slug,
  title: nonEmptyString.max(300),
  year: nonEmptyString.max(120).optional(),
  medium: nonEmptyString.max(500).optional(),
  dimensions: nonEmptyString.max(200).optional(),
  venue: venueSchema.optional(),
  exhibition: exhibitionSchema.optional(),
  viewedOn: z.string().date().optional(),
  photos: z.array(ArtworkPhotoSchema).min(1).max(100),
  labelText: z.string().trim().max(10_000).optional(),
  wallTextExcerpt: z.string().trim().max(10_000).optional(),
  summary: z.string().trim().max(1_200).optional(),
  evidence: ArtEvidenceSchema,
  personalNote: z.string().trim().max(4_000).optional(),
  devinSessionUrl: z.string().url().optional(),
}).strict();

export const ArtworkStatusSchema = z.enum(['draft', 'published', 'rejected']);

export const ArtworkAuthorPatchSchema = z.object({
  title: nonEmptyString.max(300).optional(),
  year: z.string().trim().max(120).nullable().optional(),
  medium: z.string().trim().max(500).nullable().optional(),
  dimensions: z.string().trim().max(200).nullable().optional(),
  venue: venueSchema.nullable().optional(),
  exhibition: exhibitionSchema.nullable().optional(),
  viewedOn: z.string().date().nullable().optional(),
  labelText: z.string().trim().max(10_000).nullable().optional(),
  wallTextExcerpt: z.string().trim().max(10_000).nullable().optional(),
  summary: z.string().trim().max(1_200).nullable().optional(),
  personalNote: z.string().trim().max(4_000).nullable().optional(),
  devinSessionUrl: z.string().url().nullable().optional(),
  status: z.enum(['published', 'rejected']).optional(),
}).strict().refine((patch) => Object.keys(patch).length > 0, 'At least one artwork field must be updated');
export type ArtworkAuthorPatch = z.infer<typeof ArtworkAuthorPatchSchema>;

function refineArtwork(
  artwork: z.infer<typeof artworkContentSchema> & { status?: 'draft' | 'published' | 'rejected' },
  context: z.RefinementCtx,
) {
  const primaryCount = artwork.photos.filter((photo) => photo.role === 'primary').length;
  if (primaryCount !== 1) {
    context.addIssue({
      code: 'custom',
      path: ['photos'],
      message: 'Exactly one photo must have the primary role',
    });
  }
  if (artwork.evidence.tier === 'label') {
    if (!artwork.photos.some((photo) => photo.role === 'label')) {
      context.addIssue({
        code: 'custom',
        path: ['photos'],
        message: 'Label evidence requires a label photo',
      });
    }
    if (!artwork.labelText?.trim()) {
      context.addIssue({
        code: 'custom',
        path: ['labelText'],
        message: 'Label evidence requires verbatim label text',
      });
    }
  }
  if (
    artwork.evidence.tier === 'visual-match'
    && !artwork.evidence.sources.some((source) => source.referenceImageUrl)
  ) {
    context.addIssue({
      code: 'custom',
      path: ['evidence', 'sources'],
      message: 'Visual-match evidence requires a reference image URL',
    });
  }
  if (artwork.status === 'published' && artwork.evidence.tier === 'unverified') {
    context.addIssue({
      code: 'custom',
      path: ['status'],
      message: 'Unverified artwork cannot be published',
    });
  }
}

export const ArtworkSchema = artworkContentSchema.extend({
  _id: nonEmptyString,
  status: ArtworkStatusSchema,
  createdBy: z.enum(['devin', 'author']),
  createdAt: z.date(),
  updatedAt: z.date(),
  publishedAt: z.date().optional(),
}).strict().superRefine(refineArtwork);
export type Artwork = z.infer<typeof ArtworkSchema>;

export const ArtworkDraftInputSchema = artworkContentSchema.superRefine(refineArtwork);
export type ArtworkDraftInput = z.infer<typeof ArtworkDraftInputSchema>;

export const ArtDraftBatchSchema = z.object({
  artists: z.array(ArtistInputSchema).max(100),
  artworks: z.array(ArtworkDraftInputSchema).max(100),
  processedPhotoIds: z.array(nonEmptyString).max(500),
  ignoredPhotoIds: z.array(nonEmptyString).max(500),
}).strict().superRefine((input, context) => {
  for (const field of ['processedPhotoIds', 'ignoredPhotoIds'] as const) {
    if (new Set(input[field]).size !== input[field].length) {
      context.addIssue({
        code: 'custom',
        path: [field],
        message: 'Photo IDs must be unique',
      });
    }
  }
  const processed = new Set(input.processedPhotoIds);
  if (input.ignoredPhotoIds.some((photoId) => processed.has(photoId))) {
    context.addIssue({
      code: 'custom',
      path: ['ignoredPhotoIds'],
      message: 'A photo cannot be both processed and ignored',
    });
  }
  if (new Set(input.artists.map((artist) => artist.slug)).size !== input.artists.length) {
    context.addIssue({
      code: 'custom',
      path: ['artists'],
      message: 'Artist slugs must be unique within the batch',
    });
  }
  if (new Set(input.artworks.map((artwork) => artwork.slug)).size !== input.artworks.length) {
    context.addIssue({
      code: 'custom',
      path: ['artworks'],
      message: 'Artwork slugs must be unique within the batch',
    });
  }
  if (new Set(input.artworks.map((artwork) => artwork.clientKey)).size !== input.artworks.length) {
    context.addIssue({
      code: 'custom',
      path: ['artworks'],
      message: 'Client keys must be unique within the batch',
    });
  }
});
export type ArtDraftBatch = z.infer<typeof ArtDraftBatchSchema>;

export const ArtPhotoUploadMetadataSchema = z.object({
  takenAt: z.string().datetime({ offset: true }).optional(),
  location: GeoPointSchema.optional(),
  album: nonEmptyString.max(200).optional(),
  batchId: nonEmptyString.max(200).optional(),
}).strict();
export type ArtPhotoUploadMetadata = z.infer<typeof ArtPhotoUploadMetadataSchema>;
