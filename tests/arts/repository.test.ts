import type { Collection } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';

import { ArtsRepository } from '@/lib/arts/repository';
import type { ArtPhoto, Artist, Artwork } from '@/lib/arts/schemas';
import type { MediaAsset } from '@/lib/media/schemas';

class DuplicateKeyError extends Error {
  readonly code = 11000;
}

function recordMatches(record: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, condition]) => {
    const value = record[key];
    if (value instanceof Date && condition instanceof Date) {
      return value.getTime() === condition.getTime();
    }
    if (typeof condition === 'object' && condition !== null && '$in' in condition) {
      const options = condition.$in;
      return Array.isArray(options) && options.some((option) => option === value);
    }
    return value === condition;
  });
}

class MemoryCursor<T> {
  constructor(private records: T[]) {}

  sort(): this {
    return this;
  }

  limit(count: number): this {
    this.records = this.records.slice(0, count);
    return this;
  }

  async toArray(): Promise<T[]> {
    return this.records;
  }
}

class MemoryCollection<T extends { _id: string }> {
  constructor(
    readonly records: T[] = [],
    private readonly uniqueFields: string[] = [],
  ) {}

  async findOne(filter: Record<string, unknown>): Promise<T | null> {
    return this.records.find((record) => recordMatches(record, filter)) ?? null;
  }

  find(filter: Record<string, unknown>): MemoryCursor<T> {
    return new MemoryCursor(this.records.filter((record) => recordMatches(record, filter)));
  }

  async insertOne(record: T): Promise<void> {
    const duplicate = this.records.some((current) => current._id === record._id
      || this.uniqueFields.some((field) => current[field as keyof T] === record[field as keyof T]));
    if (duplicate) throw new DuplicateKeyError();
    this.records.push(record);
  }

  async replaceOne(filter: Record<string, unknown>, replacement: T): Promise<{ matchedCount: number }> {
    const index = this.records.findIndex((record) => recordMatches(record, filter));
    if (index < 0) return { matchedCount: 0 };
    this.records[index] = replacement;
    return { matchedCount: 1 };
  }

  async deleteOne(filter: Record<string, unknown>): Promise<void> {
    const index = this.records.findIndex((record) => recordMatches(record, filter));
    if (index >= 0) this.records.splice(index, 1);
  }

  async updateMany(
    filter: Record<string, unknown>,
    update: { $set: Record<string, unknown> },
  ): Promise<void> {
    this.records
      .filter((record) => recordMatches(record, filter))
      .forEach((record) => Object.assign(record, update.$set));
  }
}

const now = new Date('2025-05-10T12:30:00.000Z');

function artPhoto(id: string, status: ArtPhoto['status'] = 'pending', checksum = 'a'.repeat(64)): ArtPhoto {
  return {
    _id: id,
    mediaAssetId: `media-${id}`,
    checksum,
    status,
    createdAt: now,
  };
}

function mediaAsset(id: string): MediaAsset {
  return {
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
    status: 'ready',
    createdAt: now,
    updatedAt: now,
  };
}

function repository(options: {
  artPhotos?: MemoryCollection<ArtPhoto>;
  artists?: MemoryCollection<Artist>;
  artworks?: MemoryCollection<Artwork>;
  mediaAssets?: MemoryCollection<MediaAsset>;
} = {}): ArtsRepository {
  const artPhotos = options.artPhotos ?? new MemoryCollection<ArtPhoto>([], ['checksum']);
  const artists = options.artists ?? new MemoryCollection<Artist>();
  const artworks = options.artworks ?? new MemoryCollection<Artwork>([], ['slug', 'clientKey']);
  const mediaAssets = options.mediaAssets ?? new MemoryCollection<MediaAsset>();
  return new ArtsRepository(
    artPhotos as unknown as Collection<ArtPhoto>,
    artists as unknown as Collection<Artist>,
    artworks as unknown as Collection<Artwork>,
    mediaAssets as unknown as Collection<MediaAsset>,
  );
}

describe('ArtsRepository', () => {
  it('reuses the photo and media IDs for an existing checksum', async () => {
    const photos = new MemoryCollection<ArtPhoto>();
    const media = new MemoryCollection<MediaAsset>();
    const arts = repository({ artPhotos: photos, mediaAssets: media });

    const first = await arts.insertUploadedPhoto(artPhoto('photo-one'), mediaAsset('media-photo-one'));
    const duplicate = await arts.insertUploadedPhoto(
      { ...artPhoto('photo-two'), mediaAssetId: 'media-photo-two' },
      mediaAsset('media-photo-two'),
    );

    expect(first.created).toBe(true);
    expect(duplicate).toEqual({ photo: first.photo, created: false });
    expect(photos.records).toHaveLength(1);
    expect(media.records).toHaveLength(1);
  });

  it('restores a missing media asset without changing the photo identity', async () => {
    const checksum = 'b'.repeat(64);
    const orphan = {
      ...artPhoto('photo-orphan', 'processed', checksum),
      mediaAssetId: 'media-orphan',
      takenAt: '2026-12-24T12:42:37+09:00',
      location: { latitude: 48.8606, longitude: 2.3376 },
      album: 'Museum visit',
      batchId: 'shortcut-batch',
      processedAt: now,
    };
    const photos = new MemoryCollection<ArtPhoto>([orphan], ['checksum']);
    const media = new MemoryCollection<MediaAsset>();
    const arts = repository({ artPhotos: photos, mediaAssets: media });
    const replacementAsset = mediaAsset('media-replacement');
    const replacement: ArtPhoto = {
      _id: orphan._id,
      mediaAssetId: replacementAsset._id,
      checksum,
      takenAt: orphan.takenAt,
      location: orphan.location,
      album: orphan.album,
      batchId: orphan.batchId,
      status: 'pending',
      createdAt: orphan.createdAt,
    };

    expect(await arts.findPhotoByChecksum(checksum)).toEqual(orphan);
    expect(photos.records).toEqual([orphan]);
    expect(await arts.hasMediaAsset('media-orphan')).toBe(false);

    const restored = await arts.restoreMissingMediaPhoto(orphan, replacement, replacementAsset);

    expect(restored).toMatchObject({
      _id: 'photo-orphan',
      mediaAssetId: 'media-replacement',
      status: 'pending',
      takenAt: '2026-12-24T12:42:37+09:00',
      location: { latitude: 48.8606, longitude: 2.3376 },
      album: 'Museum visit',
      batchId: 'shortcut-batch',
    });
    expect(Object.prototype.hasOwnProperty.call(restored, 'processedAt')).toBe(false);
    expect(photos.records).toEqual([restored]);
    expect(media.records).toEqual([replacementAsset]);
    expect(await arts.hasMediaAsset('media-replacement')).toBe(true);
  });

  it('does not create another draft when a client key is repeated', async () => {
    const artworks = new MemoryCollection<Artwork>([], ['slug', 'clientKey']);
    const arts = repository({ artworks });
    const input = {
      slug: 'test-artist-work',
      clientKey: 'import-key-1',
      artistSlug: 'test-artist',
      title: 'Test work',
      photos: [{ mediaAssetId: 'media-primary', role: 'primary' as const }],
      evidence: { tier: 'unverified' as const, sources: [] },
    };

    const first = await arts.insertDraftArtwork(input);
    const duplicate = await arts.insertDraftArtwork(input);

    expect(first.created).toBe(true);
    expect(duplicate).toEqual({ artwork: first.artwork, created: false });
    expect(artworks.records).toHaveLength(1);
  });

  it('preserves an author-owned artist during agent upserts', async () => {
    const existing: Artist = {
      _id: 'test-artist',
      name: 'Author name',
      sortName: 'Author sort name',
      bio: 'Author-written biography',
      sourceUrls: [],
      createdBy: 'author',
      createdAt: now,
      updatedAt: now,
    };
    const artists = new MemoryCollection<Artist>([existing]);
    const arts = repository({ artists });

    const result = await arts.upsertAgentArtist({
      slug: 'test-artist',
      name: 'Agent name',
      sortName: 'Agent sort name',
      bio: 'Generated biography',
      sourceUrls: ['https://museum.example/artist'],
    });

    expect(result).toEqual(existing);
    expect(artists.records).toEqual([existing]);
  });

  it('marks author-edited artists as author-owned and preserves those edits on import', async () => {
    const existing: Artist = {
      _id: 'test-artist',
      name: 'Agent name',
      sortName: 'Agent name',
      sourceUrls: ['https://museum.example/artist'],
      createdBy: 'devin',
      createdAt: now,
      updatedAt: now,
    };
    const artists = new MemoryCollection<Artist>([existing]);
    const arts = repository({ artists });

    const edited = await arts.updateArtist('test-artist', {
      name: 'Author name',
      sortName: 'Author sort name',
      bio: 'Author biography',
    });
    const imported = await arts.upsertAgentArtist({
      slug: 'test-artist',
      name: 'Agent update',
      sortName: 'Agent update',
      sourceUrls: [],
    });

    expect(edited).toMatchObject({ name: 'Author name', createdBy: 'author' });
    expect(artists.records[0]).not.toHaveProperty('nationality');
    expect(artists.records[0]).not.toHaveProperty('birthYear');
    expect(artists.records[0]).not.toHaveProperty('deathYear');
    expect(imported).toEqual(edited);
    expect(artists.records).toEqual([edited]);
  });

  it('keeps evidence unchanged when an author edits a work and blocks an unverified publish', async () => {
    const artwork: Artwork = {
      _id: 'artwork-id',
      slug: 'test-work',
      clientKey: 'test-client-key',
      artistSlug: 'test-artist',
      title: 'Agent title',
      photos: [{ mediaAssetId: 'media-primary', role: 'primary' }],
      evidence: {
        tier: 'unverified',
        sources: [],
        notes: 'Agent review needed',
      },
      status: 'draft',
      createdBy: 'devin',
      createdAt: now,
      updatedAt: now,
    };
    const artworks = new MemoryCollection<Artwork>([artwork], ['slug', 'clientKey']);
    const arts = repository({ artworks });

    const updated = await arts.updateArtwork(artwork._id, { title: 'Author title' });

    expect(updated).toMatchObject({ title: 'Author title', evidence: artwork.evidence, status: 'draft' });
    expect(artworks.records[0]).not.toHaveProperty('year');
    expect(artworks.records[0]).not.toHaveProperty('viewedOn');
    await expect(arts.updateArtwork(artwork._id, { status: 'published' })).rejects.toThrow();
    expect(artworks.records[0]).toMatchObject({ title: 'Author title', status: 'draft' });
  });

  it('does not replace an existing Devin-owned artist when a new bio is imported', async () => {
    const existing: Artist = {
      _id: 'devin-artist',
      name: 'Museum Artist',
      sortName: 'Artist, Museum',
      bio: 'The existing reviewed biography.',
      sourceUrls: ['https://museum.example/artist'],
      createdBy: 'devin',
      createdAt: now,
      updatedAt: now,
    };
    const artists = new MemoryCollection<Artist>([existing]);
    const arts = repository({ artists });

    const result = await arts.upsertAgentArtist({
      slug: existing._id,
      name: existing.name,
      sortName: existing.sortName,
      bio: 'A new generated biography.',
      sourceUrls: existing.sourceUrls,
    });

    expect(result).toEqual(existing);
    expect(artists.records).toEqual([existing]);
  });

  it('lists pending photos but omits processed and ignored photos', async () => {
    const photos = new MemoryCollection<ArtPhoto>([
      artPhoto('pending'),
      artPhoto('processed', 'processed'),
      artPhoto('ignored', 'ignored'),
    ]);
    const arts = repository({ artPhotos: photos });

    await expect(arts.listInbox(50)).resolves.toEqual([artPhoto('pending')]);
  });

  it('checks artwork photo references regardless of artwork status', async () => {
    const artwork: Artwork = {
      _id: 'artwork-id',
      slug: 'referenced-work',
      clientKey: 'referenced-work',
      artistSlug: 'test-artist',
      title: 'Referenced work',
      photos: [{ mediaAssetId: 'media-referenced', role: 'primary' }],
      evidence: { tier: 'unverified', sources: [] },
      status: 'rejected',
      createdBy: 'devin',
      createdAt: now,
      updatedAt: now,
    };
    const artworks = new MemoryCollection<Artwork>();
    const findOne = vi.spyOn(artworks, 'findOne')
      .mockResolvedValueOnce(artwork)
      .mockResolvedValueOnce(null);
    const arts = repository({ artworks });

    await expect(arts.isMediaReferenced('media-referenced')).resolves.toBe(true);
    await expect(arts.isMediaReferenced('media-unused')).resolves.toBe(false);
    expect(findOne).toHaveBeenNthCalledWith(1, { 'photos.mediaAssetId': 'media-referenced' });
    expect(findOne).toHaveBeenNthCalledWith(2, { 'photos.mediaAssetId': 'media-unused' });
  });
});
