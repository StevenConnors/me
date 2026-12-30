import 'server-only';

import { ObjectId, type Collection, type Db, type MongoClient } from 'mongodb';

import { getArtsCollections, getDatabase } from '@/lib/db/collections';
import { MediaAssetSchema, type MediaAsset } from '@/lib/media/schemas';
import {
  ArtPhotoSchema,
  ArtistAuthorPatchSchema,
  ArtistInputSchema,
  ArtistSchema,
  ArtworkAuthorPatchSchema,
  ArtworkSchema,
  type ArtistAuthorPatch,
  type ArtPhoto,
  type Artist,
  type ArtistInput,
  type ArtworkAuthorPatch,
  type Artwork,
  type ArtworkDraftInput,
} from '@/lib/arts/schemas';

const indexReadyByClient = new WeakMap<MongoClient, Map<string, Promise<void>>>();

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

export class ArtEditConflictError extends Error {
  readonly code = 'ART_EDIT_CONFLICT';

  constructor(readonly recordType: 'artist' | 'artwork') {
    super(`This ${recordType} changed in another session`);
    this.name = 'ArtEditConflictError';
  }
}

export class ArtsRepository {
  constructor(
    readonly artPhotos: Collection<ArtPhoto>,
    readonly artists: Collection<Artist>,
    readonly artworks: Collection<Artwork>,
    readonly mediaAssets: Collection<MediaAsset>,
  ) {}

  static async connect(db?: Db): Promise<ArtsRepository> {
    const database = db ?? (await getDatabase());
    const collections = await getArtsCollections(database);
    const repository = new ArtsRepository(
      collections.artPhotos,
      collections.artists,
      collections.artworks,
      collections.mediaAssets,
    );
    const indexReadyByDatabase = indexReadyByClient.get(database.client)
      ?? new Map<string, Promise<void>>();
    const databaseName = database.databaseName;
    let indexReady = indexReadyByDatabase.get(databaseName);
    if (!indexReady) {
      indexReady = repository.ensureIndexes().catch((error: unknown) => {
        indexReadyByDatabase.delete(databaseName);
        throw error;
      });
      indexReadyByDatabase.set(databaseName, indexReady);
      indexReadyByClient.set(database.client, indexReadyByDatabase);
    }
    await indexReady;
    return repository;
  }

  private async ensureIndexes(): Promise<void> {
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

  async listPhotosByStatus(status: 'pending' | 'ignored', limit: number): Promise<ArtPhoto[]> {
    const photos = await this.artPhotos.find({ status })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .toArray();
    return photos.map((photo) => ArtPhotoSchema.parse(photo));
  }

  async listArtworksByStatus(status: Artwork['status']): Promise<Artwork[]> {
    const artworks = await this.artworks.find({ status })
      .sort({ updatedAt: -1, _id: 1 })
      .toArray();
    return artworks.map((artwork) => ArtworkSchema.parse(artwork));
  }

  async findArtworkById(id: string): Promise<Artwork | null> {
    const artwork = await this.artworks.findOne({ _id: id });
    return artwork ? ArtworkSchema.parse(artwork) : null;
  }

  async updateArtwork(id: string, unparsedPatch: ArtworkAuthorPatch): Promise<Artwork | null> {
    const patch = ArtworkAuthorPatchSchema.parse(unparsedPatch);
    const current = await this.findArtworkById(id);
    if (!current) return null;

    const now = new Date();
    const artwork = ArtworkSchema.parse(omitUndefinedFields({
      ...current,
      title: patch.title ?? current.title,
      year: patch.year === null ? undefined : patch.year ?? current.year,
      medium: patch.medium === null ? undefined : patch.medium ?? current.medium,
      dimensions: patch.dimensions === null ? undefined : patch.dimensions ?? current.dimensions,
      venue: patch.venue === null ? undefined : patch.venue ?? current.venue,
      exhibition: patch.exhibition === null ? undefined : patch.exhibition ?? current.exhibition,
      viewedOn: patch.viewedOn === null ? undefined : patch.viewedOn ?? current.viewedOn,
      labelText: patch.labelText === null ? undefined : patch.labelText ?? current.labelText,
      wallTextExcerpt: patch.wallTextExcerpt === null ? undefined : patch.wallTextExcerpt ?? current.wallTextExcerpt,
      summary: patch.summary === null ? undefined : patch.summary ?? current.summary,
      personalNote: patch.personalNote === null ? undefined : patch.personalNote ?? current.personalNote,
      devinSessionUrl: patch.devinSessionUrl === null ? undefined : patch.devinSessionUrl ?? current.devinSessionUrl,
      status: patch.status ?? current.status,
      updatedAt: now,
      publishedAt: patch.status === 'published'
        ? now
        : patch.status === 'rejected'
          ? undefined
          : current.publishedAt,
    }));
    const result = await this.artworks.replaceOne(
      { _id: id, updatedAt: current.updatedAt },
      artwork,
    );
    if (result.matchedCount === 0) throw new ArtEditConflictError('artwork');
    return artwork;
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

  async updateArtist(slug: string, unparsedPatch: ArtistAuthorPatch): Promise<Artist | null> {
    const patch = ArtistAuthorPatchSchema.parse(unparsedPatch);
    const current = await this.findArtistBySlug(slug);
    if (!current) return null;

    const artist = ArtistSchema.parse(omitUndefinedFields({
      ...current,
      name: patch.name ?? current.name,
      sortName: patch.sortName ?? current.sortName,
      bio: patch.bio === null ? undefined : patch.bio ?? current.bio,
      nationality: patch.nationality === null ? undefined : patch.nationality ?? current.nationality,
      birthYear: patch.birthYear === null ? undefined : patch.birthYear ?? current.birthYear,
      deathYear: patch.deathYear === null ? undefined : patch.deathYear ?? current.deathYear,
      sourceUrls: patch.sourceUrls ?? current.sourceUrls,
      createdBy: 'author',
      updatedAt: new Date(),
    }));
    const result = await this.artists.replaceOne(
      { _id: slug, updatedAt: current.updatedAt },
      artist,
    );
    if (result.matchedCount === 0) throw new ArtEditConflictError('artist');
    return artist;
  }

  async upsertAgentArtist(unparsedInput: ArtistInput): Promise<Artist> {
    const input = ArtistInputSchema.parse(unparsedInput);
    const existing = await this.findArtistBySlug(input.slug);
    if (existing) return existing;

    const now = new Date();

    const { slug, ...fields } = input;
    const artist = ArtistSchema.parse(omitUndefinedFields({
      _id: slug,
      ...fields,
      createdBy: 'devin',
      createdAt: now,
      updatedAt: now,
    }));

    try {
      await this.artists.insertOne(artist);
      return artist;
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      const concurrent = await this.findArtistBySlug(input.slug);
      if (!concurrent) throw error;
      return concurrent;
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

  async isMediaReferenced(mediaAssetId: string): Promise<boolean> {
    return Boolean(await this.artworks.findOne({ 'photos.mediaAssetId': mediaAssetId }));
  }
}
