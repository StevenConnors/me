import 'server-only';

import { ObjectId, type Collection } from 'mongodb';

import { getArtsCollections } from '@/lib/db/collections';
import { MediaAssetSchema, type MediaAsset } from '@/lib/media/schemas';
import {
  ArtPhotoSchema,
  ArtistInputSchema,
  ArtistSchema,
  ArtworkSchema,
  type ArtPhoto,
  type Artist,
  type ArtistInput,
  type Artwork,
  type ArtworkDraftInput,
} from '@/lib/arts/schemas';

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'code' in error
    && error.code === 11000;
}

function omitUndefinedFields(input: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
}

export class ArtSlugConflictError extends Error {
  readonly code = 'ART_SLUG_EXISTS';

  constructor(readonly slug: string) {
    super(`An artwork with slug ${slug} already exists`);
    this.name = 'ArtSlugConflictError';
  }
}

export class ArtsRepository {
  constructor(
    readonly artPhotos: Collection<ArtPhoto>,
    readonly artists: Collection<Artist>,
    readonly artworks: Collection<Artwork>,
    readonly mediaAssets: Collection<MediaAsset>,
  ) {}

  static async connect(): Promise<ArtsRepository> {
    const collections = await getArtsCollections();
    const repository = new ArtsRepository(
      collections.artPhotos,
      collections.artists,
      collections.artworks,
      collections.mediaAssets,
    );
    await repository.ensureIndexes();
    return repository;
  }

  async ensureIndexes(): Promise<void> {
    await Promise.all([
      this.artPhotos.createIndex({ checksum: 1 }, { unique: true }),
      this.artworks.createIndex({ slug: 1 }, { unique: true }),
      this.artworks.createIndex({ clientKey: 1 }, { unique: true }),
      this.artworks.createIndex({ status: 1, artistSlug: 1 }),
    ]);
  }

  async findPhotoByChecksum(checksum: string): Promise<ArtPhoto | null> {
    const photo = await this.artPhotos.findOne({ checksum });
    return photo ? ArtPhotoSchema.parse(photo) : null;
  }

  async hasMediaAsset(id: string): Promise<boolean> {
    return Boolean(await this.mediaAssets.findOne({ _id: id }));
  }

  async restoreMissingMediaPhoto(
    existingInput: ArtPhoto,
    photoInput: ArtPhoto,
    mediaAssetInput: MediaAsset,
  ): Promise<ArtPhoto> {
    const existing = ArtPhotoSchema.parse(omitUndefinedFields(existingInput));
    const photo = ArtPhotoSchema.parse(omitUndefinedFields(photoInput));
    const mediaAsset = MediaAssetSchema.parse(omitUndefinedFields(mediaAssetInput));
    if (photo._id !== existing._id || photo.checksum !== existing.checksum || photo.mediaAssetId !== mediaAsset._id) {
      throw new Error('The restored art photo must retain its identity and checksum');
    }

    await this.mediaAssets.insertOne(mediaAsset);
    try {
      const result = await this.artPhotos.replaceOne(
        { _id: existing._id, mediaAssetId: existing.mediaAssetId },
        photo,
      );
      if (result.matchedCount === 0) throw new Error('The art photo changed while its media was restored');
      return photo;
    } catch (error) {
      await this.mediaAssets.deleteOne({ _id: mediaAsset._id });
      throw error;
    }
  }

  async insertUploadedPhoto(
    photoInput: ArtPhoto,
    mediaAssetInput: MediaAsset,
  ): Promise<{ photo: ArtPhoto; created: boolean }> {
    const photo = ArtPhotoSchema.parse(omitUndefinedFields(photoInput));
    const mediaAsset = MediaAssetSchema.parse(omitUndefinedFields(mediaAssetInput));
    const existing = await this.findPhotoByChecksum(photo.checksum);
    if (existing) return { photo: existing, created: false };

    await this.mediaAssets.insertOne(mediaAsset);
    try {
      await this.artPhotos.insertOne(photo);
      return { photo, created: true };
    } catch (error) {
      await this.mediaAssets.deleteOne({ _id: mediaAsset._id });
      if (isDuplicateKeyError(error)) {
        const concurrent = await this.findPhotoByChecksum(photo.checksum);
        if (concurrent) return { photo: concurrent, created: false };
      }
      throw error;
    }
  }

  async listInbox(limit: number): Promise<ArtPhoto[]> {
    const photos = await this.artPhotos.find({ status: 'pending' })
      .sort({ createdAt: 1, _id: 1 })
      .limit(limit)
      .toArray();
    return photos.map((photo) => ArtPhotoSchema.parse(photo));
  }

  async findPhotoById(id: string): Promise<ArtPhoto | null> {
    const photo = await this.artPhotos.findOne({ _id: id });
    return photo ? ArtPhotoSchema.parse(photo) : null;
  }

  async findPhotosByIds(ids: string[]): Promise<ArtPhoto[]> {
    if (!ids.length) return [];
    const photos = await this.artPhotos.find({ _id: { $in: Array.from(new Set(ids)) } }).toArray();
    return photos.map((photo) => ArtPhotoSchema.parse(photo));
  }

  async findPhotosByMediaAssetIds(ids: string[]): Promise<ArtPhoto[]> {
    if (!ids.length) return [];
    const photos = await this.artPhotos.find({
      mediaAssetId: { $in: Array.from(new Set(ids)) },
    }).toArray();
    return photos.map((photo) => ArtPhotoSchema.parse(photo));
  }

  async findMediaAssetsByIds(ids: string[]): Promise<MediaAsset[]> {
    if (!ids.length) return [];
    const assets = await this.mediaAssets.find({ _id: { $in: Array.from(new Set(ids)) } }).toArray();
    return assets.map((asset) => MediaAssetSchema.parse(asset));
  }

  async findArtistBySlug(slug: string): Promise<Artist | null> {
    const artist = await this.artists.findOne({ _id: slug });
    return artist ? ArtistSchema.parse(artist) : null;
  }

  async findArtistsBySlugs(slugs: string[]): Promise<Artist[]> {
    if (!slugs.length) return [];
    const artists = await this.artists.find({ _id: { $in: Array.from(new Set(slugs)) } }).toArray();
    return artists.map((artist) => ArtistSchema.parse(artist));
  }

  async findArtworksBySlugs(slugs: string[]): Promise<Artwork[]> {
    if (!slugs.length) return [];
    const artworks = await this.artworks.find({ slug: { $in: Array.from(new Set(slugs)) } }).toArray();
    return artworks.map((artwork) => ArtworkSchema.parse(artwork));
  }

  async findArtworksByClientKeys(clientKeys: string[]): Promise<Artwork[]> {
    if (!clientKeys.length) return [];
    const artworks = await this.artworks.find({ clientKey: { $in: Array.from(new Set(clientKeys)) } }).toArray();
    return artworks.map((artwork) => ArtworkSchema.parse(artwork));
  }

  async upsertAgentArtist(unparsedInput: ArtistInput): Promise<Artist> {
    const input = ArtistInputSchema.parse(unparsedInput);
    const existing = await this.findArtistBySlug(input.slug);
    const now = new Date();
    if (existing?.createdBy === 'author') return existing;

    const { slug, ...fields } = input;
    const artist = ArtistSchema.parse(omitUndefinedFields({
      _id: slug,
      ...fields,
      createdBy: 'devin',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }));
    if (existing) {
      await this.artists.replaceOne(
        { _id: artist._id, createdBy: 'devin' },
        artist,
      );
      const current = await this.findArtistBySlug(input.slug);
      return current ?? artist;
    }

    try {
      await this.artists.insertOne(artist);
      return artist;
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      const concurrent = await this.findArtistBySlug(input.slug);
      if (!concurrent) throw error;
      if (concurrent.createdBy === 'author') return concurrent;
      await this.artists.replaceOne(
        { _id: concurrent._id, createdBy: 'devin' },
        artist,
      );
      return (await this.findArtistBySlug(input.slug)) ?? concurrent;
    }
  }

  async insertDraftArtwork(input: ArtworkDraftInput): Promise<{ artwork: Artwork; created: boolean }> {
    const existing = await this.artworks.findOne({ clientKey: input.clientKey });
    if (existing) return { artwork: ArtworkSchema.parse(existing), created: false };

    const now = new Date();
    const artwork = ArtworkSchema.parse(omitUndefinedFields({
      _id: new ObjectId().toHexString(),
      ...input,
      status: 'draft',
      createdBy: 'devin',
      createdAt: now,
      updatedAt: now,
    }));
    try {
      await this.artworks.insertOne(artwork);
      return { artwork, created: true };
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      const concurrent = await this.artworks.findOne({ clientKey: input.clientKey });
      if (concurrent) return { artwork: ArtworkSchema.parse(concurrent), created: false };
      throw new ArtSlugConflictError(input.slug);
    }
  }

  async markPhotos(ids: string[], status: 'processed' | 'ignored'): Promise<void> {
    if (!ids.length) return;
    await this.artPhotos.updateMany(
      { _id: { $in: ids }, status: 'pending' },
      { $set: { status, processedAt: new Date() } },
    );
  }
}
