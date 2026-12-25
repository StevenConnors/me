import { MongoClient, ObjectId } from 'mongodb';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { z } from 'zod';

const TOKEN = 'e2e-photos-import-token-0123456789abcdef';
const auth = { Authorization: `Bearer ${TOKEN}` };
const UploadResponseSchema = z.object({
  photoId: z.string(),
  mediaAssetId: z.string(),
});
const DraftResponseSchema = z.object({
  createdArtworkIds: z.array(z.string()),
  skippedClientKeys: z.array(z.string()),
});
const InboxResponseSchema = z.object({
  photos: z.array(z.object({
    photoId: z.string(),
    mediaAssetId: z.string(),
    imageUrl: z.string(),
    takenAt: z.string().optional(),
    location: z.object({ latitude: z.number(), longitude: z.number() }).optional(),
  })),
});
type ArtsTestRecord = Record<string, unknown> & { _id: string };

const sampleImage = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+9+vWAAAAAElFTkSuQmCC',
  'base64',
);

async function uploadPhoto(
  request: APIRequestContext,
  filename: string,
  bytes: Buffer,
  takenAt?: string,
  metadata: { latitude?: string; longitude?: string; album?: string; batchId?: string } = {
    latitude: '48.8606',
    longitude: '2.3376',
    album: 'Museum visit',
    batchId: 'shortcut-batch',
  },
) {
  const response = await request.post('/api/admin/arts/uploads', {
    headers: auth,
    multipart: {
      file: { name: filename, mimeType: 'image/png', buffer: bytes },
      ...(takenAt ? { takenAt } : {}),
      ...(metadata.latitude !== undefined ? { latitude: metadata.latitude } : {}),
      ...(metadata.longitude !== undefined ? { longitude: metadata.longitude } : {}),
      ...(metadata.album !== undefined ? { album: metadata.album } : {}),
      ...(metadata.batchId !== undefined ? { batchId: metadata.batchId } : {}),
    },
  });
  return { response, body: UploadResponseSchema.parse(await response.json()) };
}

test('art import deduplicates uploads and drafts, then removes processed and ignored photos from the inbox', async ({ request }) => {
  test.setTimeout(90_000);
  const mongo = new MongoClient(
    process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e',
    { serverSelectionTimeoutMS: 10_000 },
  );
  await mongo.connect();
  const db = mongo.db();
  const suffix = new ObjectId().toHexString();
  const artistSlug = `arts-e2e-${suffix}`;
  const clientKey = `arts-e2e-${suffix}`;
  const uploadedPhotoIds: string[] = [];
  const uploadedMediaIds: string[] = [];

  try {
    expect((await request.get('/api/admin/arts/inbox')).status()).toBe(401);
    expect((await request.post('/api/admin/arts/drafts')).status()).toBe(401);
    expect((await request.get('/api/admin/arts/inbox?limit=0', { headers: auth })).status()).toBe(400);

    const unsupported = await request.post('/api/admin/arts/uploads', {
      headers: auth,
      multipart: { file: { name: 'not-an-image.txt', mimeType: 'text/plain', buffer: Buffer.from('text') } },
    });
    expect(unsupported.status()).toBe(400);
    const oversized = await request.post('/api/admin/arts/uploads', {
      headers: auth,
      multipart: {
        file: { name: 'too-large.png', mimeType: 'image/png', buffer: Buffer.alloc(4 * 1024 * 1024 + 1) },
      },
    });
    expect(oversized.status()).toBe(413);

    const takenAt = '2026-12-24T12:42:37+09:00';
    const primary = await uploadPhoto(request, `${suffix}-primary.png`, sampleImage, takenAt);
    expect(primary.response.status()).toBe(201);
    uploadedPhotoIds.push(primary.body.photoId);
    uploadedMediaIds.push(primary.body.mediaAssetId);
    const primaryMedia = await db.collection<ArtsTestRecord>('media_assets').findOne({
      _id: primary.body.mediaAssetId,
    });
    expect(primaryMedia?.captureDate).toBe('2026-12-24');

    const duplicate = await uploadPhoto(request, `${suffix}-copy.png`, sampleImage, takenAt);
    expect(duplicate.response.status()).toBe(200);
    expect(duplicate.body).toEqual(primary.body);

    const withoutTakenAt = await uploadPhoto(
      request,
      `${suffix}-without-taken-at.png`,
      Buffer.concat([sampleImage, Buffer.from('without-taken-at')]),
    );
    expect(withoutTakenAt.response.status()).toBe(201);
    uploadedPhotoIds.push(withoutTakenAt.body.photoId);
    uploadedMediaIds.push(withoutTakenAt.body.mediaAssetId);
    const mediaWithoutCaptureDate = await db.collection<ArtsTestRecord>('media_assets').findOne({
      _id: withoutTakenAt.body.mediaAssetId,
    });
    if (!mediaWithoutCaptureDate) throw new Error('The timestamp-free upload did not create a media asset');
    expect(Object.prototype.hasOwnProperty.call(mediaWithoutCaptureDate, 'captureDate')).toBe(false);
    const photoWithoutTakenAt = await db.collection<ArtsTestRecord>('art_photos').findOne({
      _id: withoutTakenAt.body.photoId,
    });
    if (!photoWithoutTakenAt) throw new Error('The timestamp-free upload did not create an art photo');
    expect(Object.prototype.hasOwnProperty.call(photoWithoutTakenAt, 'takenAt')).toBe(false);

    const label = await uploadPhoto(request, `${suffix}-label.png`, Buffer.concat([sampleImage, Buffer.from('label')]), takenAt);
    expect(label.response.status()).toBe(201);
    uploadedPhotoIds.push(label.body.photoId);
    uploadedMediaIds.push(label.body.mediaAssetId);

    const ignored = await uploadPhoto(request, `${suffix}-ignored.png`, Buffer.concat([sampleImage, Buffer.from('ignored')]), takenAt);
    expect(ignored.response.status()).toBe(201);
    uploadedPhotoIds.push(ignored.body.photoId);
    uploadedMediaIds.push(ignored.body.mediaAssetId);

    const inbox = await request.get('/api/admin/arts/inbox?limit=50', { headers: auth });
    expect(inbox.status()).toBe(200);
    const inboxPhotos = InboxResponseSchema.parse(await inbox.json()).photos;
    expect(inboxPhotos).toEqual(expect.arrayContaining([
      expect.objectContaining({
        photoId: primary.body.photoId,
        imageUrl: expect.stringContaining('data:image/png;base64,'),
        takenAt,
        location: { latitude: 48.8606, longitude: 2.3376 },
      }),
      expect.objectContaining({ photoId: withoutTakenAt.body.photoId }),
      expect.objectContaining({ photoId: label.body.photoId }),
      expect.objectContaining({ photoId: ignored.body.photoId }),
    ]));
    const limitedInbox = await request.get('/api/admin/arts/inbox?limit=1', { headers: auth });
    expect(InboxResponseSchema.parse(await limitedInbox.json()).photos).toHaveLength(1);

    const storedMedia = await db.collection<ArtsTestRecord>('media_assets').findOne({ _id: primary.body.mediaAssetId });
    expect(storedMedia).toMatchObject({
      captureDate: '2026-12-24',
      tags: ['arts-inbox'],
      showInPhotos: false,
      privateMetadata: { originalLocation: { latitude: 48.8606, longitude: 2.3376 } },
    });

    const draftBody = {
      artists: [{ slug: artistSlug, name: 'Arts E2E Artist', sortName: 'Arts E2E Artist' }],
      artworks: [{
        slug: `${artistSlug}-work`,
        clientKey,
        artistSlug,
        title: 'Arts E2E Work',
        photos: [
          { mediaAssetId: primary.body.mediaAssetId, role: 'primary' },
          { mediaAssetId: label.body.mediaAssetId, role: 'label' },
        ],
        labelText: 'Arts E2E museum label',
        evidence: {
          tier: 'label',
          sources: [{ url: 'https://museum.example/artwork/1', title: 'Museum record', kind: 'museum' }],
        },
      }],
      processedPhotoIds: [primary.body.photoId, withoutTakenAt.body.photoId, label.body.photoId],
      ignoredPhotoIds: [ignored.body.photoId],
    };

    const invalidPhotoDraft = await request.post('/api/admin/arts/drafts', {
      headers: auth,
      data: {
        ...draftBody,
        artworks: [{
          ...draftBody.artworks[0],
          slug: `${artistSlug}-missing`,
          clientKey: `${clientKey}-missing`,
          photos: [
            { mediaAssetId: 'not-from-art-inbox', role: 'primary' },
            { mediaAssetId: label.body.mediaAssetId, role: 'label' },
          ],
        }],
        processedPhotoIds: [],
        ignoredPhotoIds: [],
      },
    });
    expect(invalidPhotoDraft.status()).toBe(400);

    const firstDraft = await request.post('/api/admin/arts/drafts', { headers: auth, data: draftBody });
    expect(firstDraft.status()).toBe(200);
    const firstResult = DraftResponseSchema.parse(await firstDraft.json());
    expect(firstResult.createdArtworkIds).toHaveLength(1);
    expect(firstResult.skippedClientKeys).toEqual([]);
    const storedArtist = await db.collection<ArtsTestRecord>('artists').findOne({ _id: artistSlug });
    const storedArtwork = await db.collection<ArtsTestRecord>('artworks').findOne({ clientKey });
    if (!storedArtist || !storedArtwork) throw new Error('The draft import did not persist its artist and artwork');
    expect(Object.prototype.hasOwnProperty.call(storedArtist, 'bio')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(storedArtwork, 'year')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(storedArtwork, 'medium')).toBe(false);

    const repeatedDraft = await request.post('/api/admin/arts/drafts', { headers: auth, data: draftBody });
    expect(repeatedDraft.status()).toBe(200);
    expect(DraftResponseSchema.parse(await repeatedDraft.json())).toEqual({
      createdArtworkIds: [],
      skippedClientKeys: [clientKey],
    });

    const remaining = await request.get('/api/admin/arts/inbox?limit=50', { headers: auth });
    expect(remaining.status()).toBe(200);
    expect(InboxResponseSchema.parse(await remaining.json()).photos).toEqual([]);
    await test.info().attach('e2e-fixture-arts-import.json', {
      body: JSON.stringify({
        importedPhotoCount: uploadedPhotoIds.length,
        duplicateReusedPhoto: duplicate.body.photoId === primary.body.photoId,
        createdArtworkCount: firstResult.createdArtworkIds.length,
        skippedClientKeys: [clientKey],
        pendingCountAfterDraft: 0,
      }, null, 2),
      contentType: 'application/json',
    });
  } finally {
    await db.collection<ArtsTestRecord>('artworks').deleteMany({ clientKey });
    await db.collection<ArtsTestRecord>('artists').deleteMany({ _id: artistSlug });
    await db.collection<ArtsTestRecord>('art_photos').deleteMany({ _id: { $in: uploadedPhotoIds } });
    await db.collection<ArtsTestRecord>('media_assets').deleteMany({ _id: { $in: uploadedMediaIds } });
    await mongo.close();
  }
});

test('art inbox skips photos whose media asset is missing', async ({ request }) => {
  const mongo = new MongoClient(
    process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e',
    { serverSelectionTimeoutMS: 10_000 },
  );
  await mongo.connect();
  const db = mongo.db();
  const suffix = new ObjectId().toHexString();
  const uploadedPhotoIds: string[] = [];
  const uploadedMediaIds: string[] = [];

  try {
    const upload = await uploadPhoto(
      request,
      `${suffix}-deleted-media.png`,
      Buffer.concat([sampleImage, Buffer.from(`deleted-media-${suffix}`)]),
      '2026-12-24T12:42:37+09:00',
    );
    expect(upload.response.status()).toBe(201);
    uploadedPhotoIds.push(upload.body.photoId);
    uploadedMediaIds.push(upload.body.mediaAssetId);
    await db.collection<ArtsTestRecord>('media_assets').deleteOne({ _id: upload.body.mediaAssetId });

    const response = await request.get('/api/admin/arts/inbox?limit=50', { headers: auth });
    expect(response.status()).toBe(200);
    const inbox = InboxResponseSchema.parse(await response.json());
    expect(inbox.photos.some((photo) => photo.photoId === upload.body.photoId)).toBe(false);
  } finally {
    await db.collection<ArtsTestRecord>('art_photos').deleteMany({ _id: { $in: uploadedPhotoIds } });
    await db.collection<ArtsTestRecord>('media_assets').deleteMany({ _id: { $in: uploadedMediaIds } });
    await mongo.close();
  }
});

test('art inbox ignores stale media and fills the requested limit', async ({ request }) => {
  const mongo = new MongoClient(
    process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e',
    { serverSelectionTimeoutMS: 10_000 },
  );
  await mongo.connect();
  const db = mongo.db();
  const suffix = new ObjectId().toHexString();
  const uploadedPhotoIds: string[] = [];
  const uploadedMediaIds: string[] = [];

  try {
    const stale = await uploadPhoto(
      request,
      `${suffix}-stale.png`,
      Buffer.concat([sampleImage, Buffer.from(`stale-${suffix}`)]),
      '2026-12-24T12:42:37+09:00',
    );
    expect(stale.response.status()).toBe(201);
    uploadedPhotoIds.push(stale.body.photoId);
    uploadedMediaIds.push(stale.body.mediaAssetId);

    const newer = await uploadPhoto(
      request,
      `${suffix}-newer.png`,
      Buffer.concat([sampleImage, Buffer.from(`newer-${suffix}`)]),
      '2026-12-24T12:43:37+09:00',
    );
    expect(newer.response.status()).toBe(201);
    uploadedPhotoIds.push(newer.body.photoId);
    uploadedMediaIds.push(newer.body.mediaAssetId);

    await db.collection<ArtsTestRecord>('art_photos').updateOne(
      { _id: stale.body.photoId },
      { $set: { createdAt: new Date('2020-01-01T00:00:00.000Z') } },
    );
    await db.collection<ArtsTestRecord>('art_photos').updateOne(
      { _id: newer.body.photoId },
      { $set: { createdAt: new Date('2021-01-01T00:00:00.000Z') } },
    );
    await db.collection<ArtsTestRecord>('media_assets').deleteOne({ _id: stale.body.mediaAssetId });

    const response = await request.get('/api/admin/arts/inbox?limit=1', { headers: auth });
    expect(response.status()).toBe(200);
    const inbox = InboxResponseSchema.parse(await response.json());
    expect(inbox.photos.map((photo) => photo.photoId)).toEqual([newer.body.photoId]);
    const ignoredStalePhoto = await db.collection<ArtsTestRecord>('art_photos').findOne({
      _id: stale.body.photoId,
    });
    expect(ignoredStalePhoto?.status).toBe('ignored');
    expect(ignoredStalePhoto?.processedAt).toBeInstanceOf(Date);
    await test.info().attach('e2e-fixture-arts-stale-inbox.json', {
      body: JSON.stringify({
        requestedLimit: 1,
        returnedPhotoIds: inbox.photos.map((photo) => photo.photoId),
        stalePhotoStatus: ignoredStalePhoto?.status,
      }, null, 2),
      contentType: 'application/json',
    });
  } finally {
    await db.collection<ArtsTestRecord>('art_photos').deleteMany({ _id: { $in: uploadedPhotoIds } });
    await db.collection<ArtsTestRecord>('media_assets').deleteMany({ _id: { $in: uploadedMediaIds } });
    await mongo.close();
  }
});

test('re-uploading a stale checksum restores the same photo and preserves omitted metadata', async ({ request }) => {
  const mongo = new MongoClient(
    process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e',
    { serverSelectionTimeoutMS: 10_000 },
  );
  await mongo.connect();
  const db = mongo.db();
  const suffix = new ObjectId().toHexString();
  const bytes = Buffer.concat([sampleImage, Buffer.from(`stale-checksum-${suffix}`)]);
  const uploadedPhotoIds: string[] = [];
  const uploadedMediaIds: string[] = [];

  try {
    const original = await uploadPhoto(
      request,
      `${suffix}-original.png`,
      bytes,
      '2026-12-24T12:42:37+09:00',
    );
    expect(original.response.status()).toBe(201);
    uploadedPhotoIds.push(original.body.photoId);
    uploadedMediaIds.push(original.body.mediaAssetId);
    await db.collection<ArtsTestRecord>('art_photos').updateOne(
      { _id: original.body.photoId },
      { $set: { status: 'processed', processedAt: new Date('2026-12-25T00:00:00.000Z') } },
    );
    await db.collection<ArtsTestRecord>('media_assets').deleteOne({ _id: original.body.mediaAssetId });

    const restored = await uploadPhoto(
      request,
      `${suffix}-restored.png`,
      bytes,
      undefined,
      { album: 'Updated museum visit' },
    );
    expect(restored.response.status()).toBe(201);
    uploadedPhotoIds.push(restored.body.photoId);
    uploadedMediaIds.push(restored.body.mediaAssetId);
    expect(restored.body.photoId).toBe(original.body.photoId);
    expect(restored.body.mediaAssetId).not.toBe(original.body.mediaAssetId);

    const [photo, mediaAsset] = await Promise.all([
      db.collection<ArtsTestRecord>('art_photos').findOne({ _id: original.body.photoId }),
      db.collection<ArtsTestRecord>('media_assets').findOne({ _id: restored.body.mediaAssetId }),
    ]);
    expect(photo).toMatchObject({
      _id: original.body.photoId,
      mediaAssetId: restored.body.mediaAssetId,
      status: 'pending',
      takenAt: '2026-12-24T12:42:37+09:00',
      location: { latitude: 48.8606, longitude: 2.3376 },
      album: 'Updated museum visit',
      batchId: 'shortcut-batch',
    });
    expect(photo && Object.prototype.hasOwnProperty.call(photo, 'processedAt')).toBe(false);
    expect(mediaAsset?.captureDate).toBe('2026-12-24');
    await test.info().attach('e2e-fixture-arts-stale-reupload.json', {
      body: JSON.stringify({
        stablePhotoId: photo?._id,
        changedMediaAssetId: mediaAsset?._id,
        status: photo?.status,
        preservedTakenAt: photo?.takenAt,
        preservedLocation: photo?.location,
        updatedAlbum: photo?.album,
        preservedBatchId: photo?.batchId,
      }, null, 2),
      contentType: 'application/json',
    });
  } finally {
    await db.collection<ArtsTestRecord>('art_photos').deleteMany({ _id: { $in: uploadedPhotoIds } });
    await db.collection<ArtsTestRecord>('media_assets').deleteMany({ _id: { $in: uploadedMediaIds } });
    await mongo.close();
  }
});

test('a missing artist rejects a draft batch without writes', async ({ request }) => {
  const mongo = new MongoClient(
    process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e',
    { serverSelectionTimeoutMS: 10_000 },
  );
  await mongo.connect();
  const db = mongo.db();
  const suffix = new ObjectId().toHexString();
  const batchArtistSlug = `arts-preflight-batch-${suffix}`;
  const missingArtistSlug = `arts-preflight-missing-${suffix}`;
  const artworkSlug = `arts-preflight-missing-artist-${suffix}`;
  const photoIds: string[] = [];
  const mediaIds: string[] = [];

  try {
    const upload = await uploadPhoto(
      request,
      `${suffix}-missing-artist.png`,
      Buffer.concat([sampleImage, Buffer.from(`missing-artist-${suffix}`)]),
      '2026-12-24T12:42:37+09:00',
    );
    expect(upload.response.status()).toBe(201);
    photoIds.push(upload.body.photoId);
    mediaIds.push(upload.body.mediaAssetId);

    const response = await request.post('/api/admin/arts/drafts', {
      headers: auth,
      data: {
        artists: [{ slug: batchArtistSlug, name: 'Batch Artist', sortName: 'Batch Artist' }],
        artworks: [{
          slug: artworkSlug,
          clientKey: `arts-preflight-missing-artist-${suffix}`,
          artistSlug: missingArtistSlug,
          title: 'Work with a missing artist',
          photos: [{ mediaAssetId: upload.body.mediaAssetId, role: 'primary' }],
          evidence: { tier: 'unverified', sources: [] },
        }],
        processedPhotoIds: [upload.body.photoId],
        ignoredPhotoIds: [],
      },
    });
    expect(response.status()).toBe(400);

    const [artist, artwork, photo] = await Promise.all([
      db.collection<ArtsTestRecord>('artists').findOne({ _id: batchArtistSlug }),
      db.collection<ArtsTestRecord>('artworks').findOne({ slug: artworkSlug }),
      db.collection<ArtsTestRecord>('art_photos').findOne({ _id: upload.body.photoId }),
    ]);
    expect({ artist, artwork, photoStatus: photo?.status }).toEqual({
      artist: null,
      artwork: null,
      photoStatus: 'pending',
    });
  } finally {
    await db.collection<ArtsTestRecord>('artists').deleteMany({ _id: { $in: [batchArtistSlug] } });
    await db.collection<ArtsTestRecord>('artworks').deleteMany({ slug: { $in: [artworkSlug] } });
    await db.collection<ArtsTestRecord>('art_photos').deleteMany({ _id: { $in: photoIds } });
    await db.collection<ArtsTestRecord>('media_assets').deleteMany({ _id: { $in: mediaIds } });
    await mongo.close();
  }
});

test('a slug conflict rejects a draft batch without writes', async ({ request }) => {
  const mongo = new MongoClient(
    process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e',
    { serverSelectionTimeoutMS: 10_000 },
  );
  await mongo.connect();
  const db = mongo.db();
  const suffix = new ObjectId().toHexString();
  const existingArtistSlug = `arts-preflight-existing-${suffix}`;
  const batchArtistSlug = `arts-preflight-conflict-${suffix}`;
  const artworkSlug = `arts-preflight-work-${suffix}`;
  const existingClientKey = `arts-preflight-existing-${suffix}`;
  const conflictingClientKey = `arts-preflight-conflicting-${suffix}`;
  const photoIds: string[] = [];
  const mediaIds: string[] = [];

  try {
    const existingUpload = await uploadPhoto(
      request,
      `${suffix}-existing.png`,
      Buffer.concat([sampleImage, Buffer.from(`existing-${suffix}`)]),
      '2026-12-24T12:42:37+09:00',
    );
    expect(existingUpload.response.status()).toBe(201);
    photoIds.push(existingUpload.body.photoId);
    mediaIds.push(existingUpload.body.mediaAssetId);
    const existingDraft = await request.post('/api/admin/arts/drafts', {
      headers: auth,
      data: {
        artists: [{ slug: existingArtistSlug, name: 'Existing Artist', sortName: 'Existing Artist' }],
        artworks: [{
          slug: artworkSlug,
          clientKey: existingClientKey,
          artistSlug: existingArtistSlug,
          title: 'Existing work',
          photos: [{ mediaAssetId: existingUpload.body.mediaAssetId, role: 'primary' }],
          evidence: { tier: 'unverified', sources: [] },
        }],
        processedPhotoIds: [existingUpload.body.photoId],
        ignoredPhotoIds: [],
      },
    });
    expect(existingDraft.status()).toBe(200);

    const conflictUpload = await uploadPhoto(
      request,
      `${suffix}-conflict.png`,
      Buffer.concat([sampleImage, Buffer.from(`conflict-${suffix}`)]),
      '2026-12-24T12:42:37+09:00',
    );
    expect(conflictUpload.response.status()).toBe(201);
    photoIds.push(conflictUpload.body.photoId);
    mediaIds.push(conflictUpload.body.mediaAssetId);
    const response = await request.post('/api/admin/arts/drafts', {
      headers: auth,
      data: {
        artists: [{ slug: batchArtistSlug, name: 'Conflict Batch Artist', sortName: 'Conflict Batch Artist' }],
        artworks: [{
          slug: artworkSlug,
          clientKey: conflictingClientKey,
          artistSlug: batchArtistSlug,
          title: 'Conflicting work',
          photos: [{ mediaAssetId: conflictUpload.body.mediaAssetId, role: 'primary' }],
          evidence: { tier: 'unverified', sources: [] },
        }],
        processedPhotoIds: [conflictUpload.body.photoId],
        ignoredPhotoIds: [],
      },
    });
    expect(response.status()).toBe(409);

    const [artist, artworks, photo] = await Promise.all([
      db.collection<ArtsTestRecord>('artists').findOne({ _id: batchArtistSlug }),
      db.collection<ArtsTestRecord>('artworks').find({ slug: artworkSlug }).toArray(),
      db.collection<ArtsTestRecord>('art_photos').findOne({ _id: conflictUpload.body.photoId }),
    ]);
    expect({
      artist,
      artworks: artworks.map((artwork) => artwork.clientKey),
      photoStatus: photo?.status,
    }).toEqual({
      artist: null,
      artworks: [existingClientKey],
      photoStatus: 'pending',
    });
  } finally {
    await db.collection<ArtsTestRecord>('artists').deleteMany({
      _id: { $in: [existingArtistSlug, batchArtistSlug] },
    });
    await db.collection<ArtsTestRecord>('artworks').deleteMany({ slug: { $in: [artworkSlug] } });
    await db.collection<ArtsTestRecord>('art_photos').deleteMany({ _id: { $in: photoIds } });
    await db.collection<ArtsTestRecord>('media_assets').deleteMany({ _id: { $in: mediaIds } });
    await mongo.close();
  }
});
