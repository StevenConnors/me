import type { Collection } from 'mongodb';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

const { uploadBuffer } = vi.hoisted(() => ({ uploadBuffer: vi.fn() }));

vi.mock('@/lib/http/admin-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/http/admin-api')>();
  return {
    ...actual,
    requireAuthorOrImportApi: async () => ({ response: null }),
  };
});

vi.mock('@/lib/media/provider', () => ({
  getCloudinaryMediaProvider: () => ({ uploadBuffer }),
}));

import { POST } from '@/app/api/admin/arts/uploads/route';
import { ArtsRepository } from '@/lib/arts/repository';
import type { ArtPhoto, Artist, Artwork } from '@/lib/arts/schemas';
import type { MediaAsset } from '@/lib/media/schemas';

function recordMatches(record: object, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, value]) => Reflect.get(record, key) === value);
}

class MemoryCollection<T extends { _id: string }> {
  constructor(readonly records: T[] = []) {}

  async findOne(filter: Record<string, unknown>): Promise<T | null> {
    return this.records.find((record) => recordMatches(record, filter)) ?? null;
  }

  async deleteOne(filter: Record<string, unknown>): Promise<void> {
    const index = this.records.findIndex((record) => recordMatches(record, filter));
    if (index >= 0) this.records.splice(index, 1);
  }
}

class MultipartRequest extends Request {
  constructor(private readonly uploadFormData: FormData) {
    super('https://example.test/api/admin/arts/uploads', { method: 'POST' });
  }

  override async formData(): Promise<FormData> {
    return this.uploadFormData;
  }
}

describe('art upload recovery', () => {
  it('keeps an orphaned art photo when the replacement provider upload fails', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const checksum = createHash('sha256').update(bytes).digest('hex');
    const oldPhoto: ArtPhoto = {
      _id: 'photo-orphan',
      mediaAssetId: 'media-missing',
      checksum,
      takenAt: '2026-12-24T12:42:37+09:00',
      location: { latitude: 48.8606, longitude: 2.3376 },
      album: 'Museum visit',
      batchId: 'shortcut-batch',
      status: 'processed',
      createdAt: new Date('2026-12-24T03:42:37.000Z'),
      processedAt: new Date('2026-12-25T00:00:00.000Z'),
    };
    const photos = new MemoryCollection<ArtPhoto>([oldPhoto]);
    const media = new MemoryCollection<MediaAsset>();
    const repository = new ArtsRepository(
      photos as unknown as Collection<ArtPhoto>,
      new MemoryCollection<Artist>() as unknown as Collection<Artist>,
      new MemoryCollection<Artwork>() as unknown as Collection<Artwork>,
      media as unknown as Collection<MediaAsset>,
    );
    const repositoryConnect = vi.spyOn(ArtsRepository, 'connect').mockResolvedValue(repository);
    uploadBuffer.mockReset();
    uploadBuffer.mockRejectedValue(new Error('provider upload failed'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const formData = new FormData();
    const file = new File([bytes], 'replacement.png', { type: 'image/png' });
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => {
        const buffer = new ArrayBuffer(bytes.byteLength);
        new Uint8Array(buffer).set(bytes);
        return buffer;
      },
    });
    formData.set('file', file);

    try {
      const response = await POST(new MultipartRequest(formData));
      const responseBody = await response.text();

      expect(response.status, responseBody).toBe(503);
      expect(repositoryConnect).toHaveBeenCalledOnce();
      expect(uploadBuffer).toHaveBeenCalledOnce();
      expect(photos.records).toEqual([oldPhoto]);
      expect(media.records).toEqual([]);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
