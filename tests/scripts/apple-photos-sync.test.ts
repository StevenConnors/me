import { describe, expect, it } from 'vitest';

import { assertSecureSiteUrl, assertWithinLimits, buildSyncRequest, knownMedia, parseExportedPayload, planExportedUploads, planUploads } from '../../scripts/apple-photos-sync.mjs';
import { planMediaDeduplication } from '../../scripts/dedupe-apple-photos-media.mjs';

const photo = (sourcePhotoId: string, sourceVersion = 'original') => ({ sourcePhotoId, sourceVersion, cover: false });
const albums = [
  { sourceAlbumId: 'a', title: 'Kumano', photos: [photo('p1'), photo('p2', 'edited-2')] },
  { sourceAlbumId: 'b', title: 'Egypt', photos: [photo('p2', 'edited-2'), photo('p3')] },
];

describe('Apple Photos sync script', () => {
  it('uploads only new or edited photos, once each', () => {
    const known = knownMedia(
      { photos: [{ sourcePhotoId: 'p1', sourceVersion: 'original', mediaAssetId: 'm1' }, { sourcePhotoId: 'p2', sourceVersion: 'original', mediaAssetId: 'm2' }] },
      {},
    );
    expect(planUploads(albums, known).map((entry) => entry.sourcePhotoId)).toEqual(['p2', 'p3']);
  });

  it('reuses uploads from the local journal that never reached a sync', () => {
    const known = knownMedia({ photos: [] }, { 'p3@original': 'm3' });
    expect(planUploads(albums, known).map((entry) => entry.sourcePhotoId)).toEqual(['p1', 'p2']);
  });

  it('prefers the server manifest over the journal', () => {
    const known = knownMedia({ photos: [{ sourcePhotoId: 'p1', sourceVersion: 'original', mediaAssetId: 'server' }] }, { 'p1@original': 'local' });
    expect(known.get('p1@original')).toBe('server');
  });

  it('sends only photos that have media, keeping album order', () => {
    const known = new Map([['p1@original', 'm1'], ['p3@original', 'm3']]);
    expect(buildSyncRequest(albums, known)).toEqual({
      albums: [
        { sourceAlbumId: 'a', title: 'Kumano', photos: [{ ...photo('p1'), mediaAssetId: 'm1' }] },
        { sourceAlbumId: 'b', title: 'Egypt', photos: [{ ...photo('p3'), mediaAssetId: 'm3' }] },
      ],
    });
  });

  it('keeps the synced version of an edited photo whose new upload failed, so its block stays', () => {
    const known = new Map([['p1@original', 'm1']]);
    const manifest = { photos: [{ sourcePhotoId: 'p2', sourceVersion: 'original', mediaAssetId: 'm2' }] };
    expect(buildSyncRequest([albums[0]], known, manifest).albums[0].photos).toEqual([
      { ...photo('p1'), mediaAssetId: 'm1' },
      { ...photo('p2'), mediaAssetId: 'm2' },
    ]);
  });

  it('refuses folders the Photos page cannot hold before uploading anything', () => {
    const many = (count: number, prefix: string) => Array.from({ length: count }, (_, index) => photo(`${prefix}${index}`));
    expect(() => assertWithinLimits([{ sourceAlbumId: 'a', title: 'Big', photos: many(501, 'p') }])).toThrow(/500 photos/);
    expect(() => assertWithinLimits([
      { sourceAlbumId: 'a', title: 'A', photos: many(251, 'p') },
      { sourceAlbumId: 'b', title: 'B', photos: many(251, 'p') },
    ])).toThrow(/500 photos/);
    expect(() => assertWithinLimits(Array.from({ length: 101 }, (_, index) => ({ sourceAlbumId: `a${index}`, title: 'A', photos: [photo(`p${index}`)] })))).toThrow(/100 albums/);
    expect(() => assertWithinLimits(albums)).not.toThrow();
  });

  it('only sends the token over HTTPS, except to this machine', () => {
    expect(() => assertSecureSiteUrl('http://example.com')).toThrow(/https/);
    expect(() => assertSecureSiteUrl('https://example.com')).not.toThrow();
    expect(() => assertSecureSiteUrl('http://127.0.0.1:3001')).not.toThrow();
    expect(() => assertSecureSiteUrl('http://localhost:3000')).not.toThrow();
  });

  it('parses exported JSON payloads for --upload-exported and rejects malformed input', () => {
    const parsed = parseExportedPayload(JSON.stringify({
      files: [
        { sourcePhotoId: 'UUID-1', sourceVersion: 'edited-2026', path: '/tmp/UUID-1.jpg' },
        { sourcePhotoId: 'UUID-3', path: '/tmp/UUID-3.jpg', location: { latitude: 34.69, longitude: 135.5 } },
        { sourcePhotoId: 'UUID-4', path: '/tmp/UUID-4.jpg', location: { latitude: null, longitude: null } },
      ],
      errors: [{ sourcePhotoId: 'UUID-2', message: 'missing' }],
    }));
    expect(parsed.files).toEqual([
      { sourcePhotoId: 'UUID-1', sourceVersion: 'edited-2026', path: '/tmp/UUID-1.jpg' },
      { sourcePhotoId: 'UUID-3', sourceVersion: 'original', path: '/tmp/UUID-3.jpg', location: { latitude: 34.69, longitude: 135.5 } },
      { sourcePhotoId: 'UUID-4', sourceVersion: 'original', path: '/tmp/UUID-4.jpg' },
    ]);
    expect(parsed.errors).toHaveLength(1);
    expect(() => parseExportedPayload('{}')).toThrow(/files/);
    expect(() => parseExportedPayload(JSON.stringify({ files: [{ sourcePhotoId: 'UUID-1' }] }))).toThrow(/path/);
  });

  it('skips picks known by <uuid>@<version> or legacy pick:<uuid> when retrying --upload-exported', () => {
    const files = [
      { sourcePhotoId: 'UUID-1', sourceVersion: 'original', path: '/tmp/UUID-1.jpg' },
      { sourcePhotoId: 'UUID-2', sourceVersion: 'original', path: '/tmp/UUID-2.jpg' },
      { sourcePhotoId: 'UUID-3', sourceVersion: 'original', path: '/tmp/UUID-3.jpg' },
      { sourcePhotoId: 'UUID-3', sourceVersion: 'original', path: '/tmp/UUID-3.jpg' },
    ];
    const known = knownMedia(
      { photos: [{ sourcePhotoId: 'UUID-2', sourceVersion: 'original', mediaAssetId: 'media-2' }] },
      { 'pick:UUID-1': 'media-1' },
    );
    const { pending, skipped } = planExportedUploads(files, known);
    expect(skipped).toEqual([
      { sourcePhotoId: 'UUID-1', sourceVersion: 'original', path: '/tmp/UUID-1.jpg', mediaAssetId: 'media-1' },
      { sourcePhotoId: 'UUID-2', sourceVersion: 'original', path: '/tmp/UUID-2.jpg', mediaAssetId: 'media-2' },
    ]);
    expect(pending).toEqual([{ sourcePhotoId: 'UUID-3', sourceVersion: 'original', path: '/tmp/UUID-3.jpg' }]);
  });

  it('does not reuse a legacy pick:<uuid> entry when the exported photo has an edited sourceVersion', () => {
    const files = [
      { sourcePhotoId: 'UUID-1', sourceVersion: 'edited-2026', path: '/tmp/UUID-1.jpg' },
    ];
    const known = knownMedia({ photos: [] }, { 'pick:UUID-1': 'media-old' });
    const { pending, skipped } = planExportedUploads(files, known, { 'pick:UUID-1': 'media-old' });
    expect(skipped).toEqual([]);
    expect(pending).toEqual([{ sourcePhotoId: 'UUID-1', sourceVersion: 'edited-2026', path: '/tmp/UUID-1.jpg' }]);
  });

  it('plans media_assets deduplication preferring referenced assets and matching journal + checksum duplicates', () => {
    const merges = planMediaDeduplication({
      assets: [
        { _id: 'a1', status: 'ready', resourceType: 'image', originalFilename: '11111111-2222-3333-4444-555555555555.jpg', checksum: 'etag-1', bytes: 100, width: 10, height: 10, providerPublicId: 'p/a1', createdAt: new Date('2026-01-01') },
        { _id: 'a2', status: 'ready', resourceType: 'image', originalFilename: '11111111-2222-3333-4444-555555555555.jpg', checksum: 'etag-1', bytes: 100, width: 10, height: 10, providerPublicId: 'p/a2', createdAt: new Date('2026-01-02') },
      ],
      referencedIds: new Set(['a2']),
      journal: { 'pick:11111111-2222-3333-4444-555555555555': 'a1', '11111111-2222-3333-4444-555555555555@original': 'a2' },
    });
    expect(merges).toEqual([{
      canonicalId: 'a2',
      originalFilename: '11111111-2222-3333-4444-555555555555.jpg',
      duplicateIds: ['a1'],
      duplicatePublicIds: ['p/a1'],
    }]);
  });

  it('does not collapse distinct edited versions of the same UUID when checksums differ', () => {
    const merges = planMediaDeduplication({
      assets: [
        { _id: 'orig', status: 'ready', resourceType: 'image', originalFilename: '11111111-2222-3333-4444-555555555555.jpg', checksum: 'etag-orig', bytes: 100, width: 10, height: 10, providerPublicId: 'p/orig', createdAt: new Date('2026-01-01') },
        { _id: 'edit', status: 'ready', resourceType: 'image', originalFilename: '11111111-2222-3333-4444-555555555555.jpg', checksum: 'etag-edit', bytes: 120, width: 10, height: 10, providerPublicId: 'p/edit', createdAt: new Date('2026-01-02') },
      ],
      journal: {
        '11111111-2222-3333-4444-555555555555@original': 'orig',
        '11111111-2222-3333-4444-555555555555@edited-2': 'edit',
      },
    });
    expect(merges).toEqual([]);
  });
});
