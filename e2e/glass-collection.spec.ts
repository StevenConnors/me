import { MongoClient, ObjectId } from 'mongodb';
import { expect, test } from '@playwright/test';

const sampleImage = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+9+vWAAAAAElFTkSuQmCC',
  'base64',
);

test('the public Glass gallery renders assets referenced by its media collection', async ({ page }) => {
  test.setTimeout(60_000);
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const filename = `glass-collection-${suffix}.png`;
  let mediaId: string | undefined;
  let collectionId: string | undefined;
  let createdCollection = false;

  try {
    await page.goto('/admin/media');
    await expect(page.getByRole('heading', { name: 'Photos' })).toBeVisible();
    const finalizedResponse = page.waitForResponse((response) =>
      response.url().endsWith('/api/admin/media/finalize') && response.request().method() === 'POST',
    );
    await page.locator('input[type=file]').first().setInputFiles({
      name: filename,
      mimeType: 'image/png',
      buffer: sampleImage,
    });
    const finalized = await finalizedResponse;
    expect(finalized.ok()).toBe(true);
    mediaId = (await finalized.json() as { media: { _id: string } }).media._id;

    const listed = await page.request.get('/api/admin/collections');
    expect(listed.ok()).toBe(true);
    const existing = (await listed.json() as { collections: Array<{ _id: string; name: string }> })
      .collections.find((collection) => collection.name === 'Glass');
    if (existing) {
      collectionId = existing._id;
    } else {
      const created = await page.request.post('/api/admin/collections', { data: { name: 'Glass' } });
      expect(created.status()).toBe(201);
      collectionId = (await created.json() as { collection: { _id: string } }).collection._id;
      createdCollection = true;
    }

    const added = await page.request.post(`/api/admin/collections/${collectionId}/media`, {
      data: { mediaAssetIds: [mediaId] },
    });
    expect(added.ok()).toBe(true);
    const { collection } = await added.json() as { collection: { mediaAssetIds: string[] } };

    await page.goto('/glass');
    await expect(page.getByRole('button', { name: /^Open photo \d+$/ })).toHaveCount(collection.mediaAssetIds.length);
  } finally {
    if (collectionId && mediaId) {
      await page.request.delete(`/api/admin/collections/${collectionId}/media`, {
        data: { mediaAssetIds: [mediaId] },
      });
    }
    if (createdCollection && collectionId) await page.request.delete(`/api/admin/collections/${collectionId}`);
    if (mediaId) await page.request.delete(`/api/admin/media/${mediaId}`);
  }
});

test('the public Glass gallery prefers a published Glass album on PhotosPage over the legacy collection', async ({ page }) => {
  test.setTimeout(60_000);
  const mongo = new MongoClient(
    process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e',
    { serverSelectionTimeoutMS: 10_000 },
  );
  const mediaId = new ObjectId().toHexString();
  let originalPhotosPage: Record<string, unknown> | null = null;
  let connected = false;

  try {
    await mongo.connect();
    connected = true;
    const db = mongo.db();
    const now = new Date();
    originalPhotosPage = await db.collection<{ _id: string }>('photos_pages').findOne({ _id: 'photos' }) as Record<string, unknown> | null;
    await db.collection<{ _id: string } & Record<string, unknown>>('media_assets').insertOne({
      _id: mediaId,
      schemaVersion: 1,
      provider: 'cloudinary',
      providerAssetId: `e2e-${mediaId}`,
      providerPublicId: `e2e/${mediaId}`,
      resourceType: 'image',
      deliveryType: 'upload',
      version: 1,
      originalFilename: `glass-album-${mediaId}.jpg`,
      format: 'jpg',
      width: 600,
      height: 800,
      bytes: 100,
      tags: ['glass'],
      altText: 'Blown amber glass vessel',
      showInPhotos: true,
      status: 'ready',
      createdAt: now,
      updatedAt: now,
    });
    const doc = {
      schemaVersion: 1,
      blocks: [
        { id: new ObjectId().toHexString(), type: 'section', title: 'Glass' },
        { id: new ObjectId().toHexString(), type: 'media', mediaAssetId: mediaId, decorative: false, altText: 'Blown amber glass vessel' },
      ],
    };
    await db.collection<{ _id: string }>('photos_pages').replaceOne({ _id: 'photos' }, {
      _id: 'photos',
      schemaVersion: 1,
      draftDocument: doc,
      draftVersion: 1,
      publishedDocument: doc,
      createdAt: now,
      updatedAt: now,
      publishedAt: now,
    }, { upsert: true });

    await page.goto('/glass');
    await expect(page.getByRole('button', { name: 'Open photo 1' })).toBeVisible();
    await expect(page.getByAltText('Blown amber glass vessel')).toBeVisible();
  } finally {
    if (connected) {
      const db = mongo.db();
      await db.collection<{ _id: string }>('media_assets').deleteOne({ _id: mediaId });
      if (originalPhotosPage) {
        await db.collection<{ _id: string }>('photos_pages').replaceOne({ _id: 'photos' }, originalPhotosPage as { _id: string });
      } else {
        await db.collection<{ _id: string }>('photos_pages').deleteOne({ _id: 'photos' });
      }
      await mongo.close();
    }
  }
});
