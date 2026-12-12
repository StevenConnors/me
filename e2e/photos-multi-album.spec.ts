import { writeFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';
import { MongoClient, ObjectId } from 'mongodb';

const TOKEN = 'e2e-photos-import-token-0123456789abcdef';
const auth = { Authorization: `Bearer ${TOKEN}` };

type PublicItem = { id: string; blockId?: string; sectionBreak?: { title?: string } };
type StoredBlock = { id: string; type: 'section' | 'media'; title?: string; mediaAssetId?: string };

test('a photo can belong to multiple albums across draft save, pagination, themes, and Apple Photos sync', async ({ page, request }) => {
  test.setTimeout(120_000);
  const mongo = new MongoClient(process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e', { serverSelectionTimeoutMS: 10_000 });
  const mediaIds = Array.from({ length: 6 }, () => new ObjectId().toHexString());
  const albumOneId = new ObjectId().toHexString();
  const albumTwoId = new ObjectId().toHexString();
  const observations: Record<string, unknown> = {};
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });

  await mongo.connect();
  const db = mongo.db();
  const pages = db.collection<{ _id: string } & Record<string, unknown>>('photos_pages');
  const imports = db.collection<{ _id: string } & Record<string, unknown>>('apple_photos_imports');
  const mediaAssets = db.collection<{ _id: string } & Record<string, unknown>>('media_assets');
  const originalPage = await pages.findOne({ _id: 'photos' });
  const originalImports = await imports.findOne({ _id: 'apple-photos' });

  try {
    const now = new Date();
    await mediaAssets.insertMany(mediaIds.map((id, index) => ({
      _id: id, schemaVersion: 1, provider: 'cloudinary', providerAssetId: `e2e-${id}`, providerPublicId: `e2e/${id}`,
      resourceType: 'image', deliveryType: 'upload', version: 1, originalFilename: `multi-${index + 1}.jpg`, format: 'jpg',
      width: 900, height: 1200, bytes: 100, checksum: `e2e-${id}`, tags: ['shared-theme'],
      altText: `Multi photo ${index + 1}`, showInPhotos: true, status: 'ready', createdAt: new Date(now.getTime() + index), updatedAt: now,
    })));
    await pages.replaceOne(
      { _id: 'photos' },
      { _id: 'photos', schemaVersion: 1, draftDocument: { schemaVersion: 1, blocks: [] }, draftVersion: 0, createdAt: now, updatedAt: now },
      { upsert: true },
    );
    await imports.deleteOne({ _id: 'apple-photos' });

    // Same photo twice in the same album must be rejected.
    const sameAlbumDuplicate = await request.patch('/api/admin/photos-page/draft', {
      data: {
        expectedVersion: 0,
        document: {
          schemaVersion: 1,
          blocks: [
            { id: albumOneId, type: 'section', title: 'Japan' },
            { id: new ObjectId().toHexString(), type: 'media', mediaAssetId: mediaIds[0], decorative: false, altText: 'First' },
            { id: new ObjectId().toHexString(), type: 'media', mediaAssetId: mediaIds[0], decorative: false, altText: 'Duplicate in same album' },
          ],
        },
      },
    });
    expect(sameAlbumDuplicate.status()).toBe(400);

    // Same photo (mediaIds[0]) in two different albums must save and publish cleanly.
    const blockA1 = new ObjectId().toHexString();
    const blockA2 = new ObjectId().toHexString();
    const blockB1 = new ObjectId().toHexString();
    const blockB2 = new ObjectId().toHexString();
    const multiDoc = {
      schemaVersion: 1,
      blocks: [
        { id: albumOneId, type: 'section', title: 'Japan' },
        { id: blockA1, type: 'media', mediaAssetId: mediaIds[0], decorative: false, altText: 'Shared photo', albumRole: 'cover' },
        { id: blockA2, type: 'media', mediaAssetId: mediaIds[1], decorative: false, altText: 'Japan only' },
        { id: albumTwoId, type: 'section', title: 'Night' },
        { id: blockB1, type: 'media', mediaAssetId: mediaIds[0], decorative: false, altText: 'Shared photo', albumRole: 'cover' },
        { id: blockB2, type: 'media', mediaAssetId: mediaIds[2], decorative: false, altText: 'Night only' },
        { id: new ObjectId().toHexString(), type: 'media', mediaAssetId: mediaIds[3], decorative: false, altText: 'Night 2' },
        { id: new ObjectId().toHexString(), type: 'media', mediaAssetId: mediaIds[4], decorative: false, altText: 'Night 3' },
        { id: new ObjectId().toHexString(), type: 'media', mediaAssetId: mediaIds[5], decorative: false, altText: 'Night 4' },
      ],
    };
    const saved = await request.patch('/api/admin/photos-page/draft', { data: { expectedVersion: 0, document: multiDoc } });
    expect(saved.status()).toBe(200);
    const published = await request.post('/api/admin/photos-page/publish', { data: { expectedVersion: 1 } });
    expect(published.status()).toBe(200);

    // Paginate /api/photos with limit=3 so the cursor lands right on the second occurrence of mediaIds[0].
    const page1 = await (await request.get('/api/photos?limit=3')).json() as { items: PublicItem[]; nextCursor: string | null };
    expect(page1.items.map((item) => item.id)).toEqual([mediaIds[0], mediaIds[1], mediaIds[0]]);
    expect(page1.items.map((item) => item.blockId)).toEqual([blockA1, blockA2, blockB1]);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = await (await request.get(`/api/photos?limit=3&cursor=${encodeURIComponent(page1.nextCursor!)}`)).json() as { items: PublicItem[]; nextCursor: string | null };
    expect(page2.items.map((item) => item.id)).toEqual([mediaIds[2], mediaIds[3], mediaIds[4]]);
    expect(page2.nextCursor).not.toBeNull();

    const page3 = await (await request.get(`/api/photos?limit=3&cursor=${encodeURIComponent(page2.nextCursor!)}`)).json() as { items: PublicItem[]; nextCursor: string | null };
    expect(page3.items.map((item) => item.id)).toEqual([mediaIds[5]]);
    expect(page3.nextCursor).toBeNull();
    observations.pagedBlockIds = [...page1.items, ...page2.items, ...page3.items].map((item) => item.blockId);

    // /photos/themes deduplicates shared photos so counts and tiles reflect unique photos (6, not 7).
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/photos/themes');
    const themes = page.getByRole('navigation', { name: 'Themes' });
    await expect(themes.getByRole('link', { name: /All/ })).toContainText('6', { timeout: 30_000 });
    await expect(themes.getByRole('link', { name: /shared-theme/ })).toContainText('6');
    await expect(page.getByRole('list', { name: 'Photos' }).getByRole('listitem')).toHaveCount(6);
    await test.info().attach('e2e-fixture-photos-multi-album-themes.png', { body: await page.screenshot(), contentType: 'image/png' });

    // Apple Photos import places a shared photo in both synced albums and removes only the departing album's copy.
    const syncTwoAlbums = await request.post('/api/admin/imports/apple-photos', {
      headers: auth,
      data: {
        albums: [
          { sourceAlbumId: 'ap-1', title: 'Sync One', photos: [{ sourcePhotoId: 'sp1', sourceVersion: 'v1', mediaAssetId: mediaIds[0] }] },
          { sourceAlbumId: 'ap-2', title: 'Sync Two', photos: [{ sourcePhotoId: 'sp1', sourceVersion: 'v1', mediaAssetId: mediaIds[0] }, { sourcePhotoId: 'sp2', sourceVersion: 'v1', mediaAssetId: mediaIds[1] }] },
        ],
      },
    });
    expect(syncTwoAlbums.status()).toBe(200);
    const afterSyncTwo = ((await pages.findOne({ _id: 'photos' }))?.draftDocument as { blocks: StoredBlock[] }).blocks;
    const syncOneIndex = afterSyncTwo.findIndex((b) => b.type === 'section' && b.title === 'Sync One');
    const syncTwoIndex = afterSyncTwo.findIndex((b) => b.type === 'section' && b.title === 'Sync Two');
    expect(syncOneIndex).toBeGreaterThan(-1);
    expect(syncTwoIndex).toBeGreaterThan(syncOneIndex);
    expect(afterSyncTwo.slice(syncOneIndex + 1, syncTwoIndex).map((b) => b.mediaAssetId)).toEqual([mediaIds[0]]);
    expect(afterSyncTwo.slice(syncTwoIndex + 1).map((b) => b.mediaAssetId)).toEqual([mediaIds[0], mediaIds[1]]);

    // Remove sp1 from Sync Two only; Sync One keeps sp1.
    const syncRemoveOne = await request.post('/api/admin/imports/apple-photos', {
      headers: auth,
      data: {
        albums: [
          { sourceAlbumId: 'ap-1', title: 'Sync One', photos: [{ sourcePhotoId: 'sp1', sourceVersion: 'v1', mediaAssetId: mediaIds[0] }] },
          { sourceAlbumId: 'ap-2', title: 'Sync Two', photos: [{ sourcePhotoId: 'sp2', sourceVersion: 'v1', mediaAssetId: mediaIds[1] }] },
        ],
      },
    });
    expect(syncRemoveOne.status()).toBe(200);
    const afterRemoveOne = ((await pages.findOne({ _id: 'photos' }))?.draftDocument as { blocks: StoredBlock[] }).blocks;
    const s1 = afterRemoveOne.findIndex((b) => b.type === 'section' && b.title === 'Sync One');
    const s2 = afterRemoveOne.findIndex((b) => b.type === 'section' && b.title === 'Sync Two');
    expect(afterRemoveOne.slice(s1 + 1, s2).map((b) => b.mediaAssetId)).toEqual([mediaIds[0]]);
    expect(afterRemoveOne.slice(s2 + 1).map((b) => b.mediaAssetId)).toEqual([mediaIds[1]]);
    observations.syncVerified = true;
    expect(errors).toEqual([]);
  } finally {
    await mediaAssets.deleteMany({ _id: { $in: mediaIds } });
    if (originalPage) await pages.replaceOne({ _id: 'photos' }, originalPage);
    else await pages.deleteOne({ _id: 'photos' });
    if (originalImports) await imports.replaceOne({ _id: 'apple-photos' }, originalImports);
    else await imports.deleteOne({ _id: 'apple-photos' });
    await mongo.close();
    const path = test.info().outputPath('e2e-fixture-photos-multi-album.json');
    await writeFile(path, JSON.stringify({ ...observations, errors }, null, 2));
    await test.info().attach('e2e-fixture-photos-multi-album.json', { path, contentType: 'application/json' });
  }
});
