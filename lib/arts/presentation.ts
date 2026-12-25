import { z } from 'zod';

import { ArtEvidenceSchema, ArtworkPhotoSchema } from '@/lib/arts/schemas';

const artistViewSchema = z.object({
  _id: z.string(),
  name: z.string(),
  sortName: z.string(),
  bio: z.string().optional(),
  nationality: z.string().optional(),
  birthYear: z.number().optional(),
  deathYear: z.number().optional(),
}).strict();

export const AdminReviewArtworkSchema = z.object({
  _id: z.string(),
  slug: z.string(),
  artistSlug: z.string(),
  title: z.string(),
  status: z.enum(['draft', 'published', 'rejected']),
  year: z.string().optional(),
  medium: z.string().optional(),
  dimensions: z.string().optional(),
  venue: z.object({
    name: z.string(),
    city: z.string().optional(),
    country: z.string().optional(),
  }).strict().optional(),
  exhibition: z.object({
    title: z.string(),
    startDate: z.string().optional(),
    endDate: z.string().optional(),
    url: z.string().optional(),
  }).strict().optional(),
  viewedOn: z.string().optional(),
  photos: z.array(ArtworkPhotoSchema.extend({
    imageUrl: z.string(),
    width: z.number(),
    height: z.number(),
  })),
  labelText: z.string().optional(),
  wallTextExcerpt: z.string().optional(),
  summary: z.string().optional(),
  evidence: ArtEvidenceSchema,
  personalNote: z.string().optional(),
  artist: artistViewSchema.nullable(),
}).strict();
export type AdminReviewArtwork = z.infer<typeof AdminReviewArtworkSchema>;

export const AdminReviewResponseSchema = z.object({
  artworks: z.array(AdminReviewArtworkSchema),
}).strict();

export const PublicArtsPhotoSchema = ArtworkPhotoSchema.extend({
  imageUrl: z.string(),
  width: z.number().positive(),
  height: z.number().positive(),
}).strict();
export type PublicArtsPhoto = z.infer<typeof PublicArtsPhotoSchema>;

export const PublicArtworkSchema = z.object({
  slug: z.string(),
  title: z.string(),
  year: z.string().optional(),
  medium: z.string().optional(),
  dimensions: z.string().optional(),
  venue: z.object({
    name: z.string(),
    city: z.string().optional(),
    country: z.string().optional(),
  }).strict().optional(),
  exhibition: z.object({
    title: z.string(),
    startDate: z.string().optional(),
    endDate: z.string().optional(),
    url: z.string().optional(),
  }).strict().optional(),
  viewedOn: z.string().optional(),
  photos: z.array(PublicArtsPhotoSchema).min(1),
  labelText: z.string().optional(),
  wallTextExcerpt: z.string().optional(),
  summary: z.string().optional(),
  sources: z.array(z.object({
    url: z.string(),
    title: z.string(),
    kind: z.enum(['museum', 'gallery', 'artist', 'press', 'other']),
    referenceImageUrl: z.string().optional(),
  }).strict()),
  personalNote: z.string().optional(),
}).strict();
export type PublicArtwork = z.infer<typeof PublicArtworkSchema>;

export const PublicArtsArtistSchema = artistViewSchema.extend({
  artworks: z.array(PublicArtworkSchema),
}).strict();
export type PublicArtsArtist = z.infer<typeof PublicArtsArtistSchema>;
