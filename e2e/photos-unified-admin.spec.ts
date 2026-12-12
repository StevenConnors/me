import { MongoClient } from 'mongodb';
import { expect, test } from '@playwright/test';

const sampleImage = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+9+vWAAAAAElFTkSuQmCC',
  'base64',
);

test('merges /admin/media into /admin/photos with Albums and Library tabs and removes legacy Collections UI', async ({ page }) => {
  test.setTimeout(90_000);
  const mongo = new MongoClient(
    process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e',
    { serverSelectionTimeoutMS: 10_000 },
  );
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  let mediaId: string | undefined;
  let originalPhotosPage: Record<string, unknown> | null = null;
  let connected = false;

  try {
    await mongo.connect();
    connected = true;
    const db = mongo.db();
    const now = new Date();
    originalPhotosPage = await db.collection<{ _id: string }>('photos_pages').findOne({ _id: 'photos' }) as Record<string, unknown> | null;
    if (!originalPhotosPage) {
      await db.collection<{ _id: string }>('photos_pages').replaceOne({ _id: 'photos' }, {
        _id: 'photos',
        schemaVersion: 1,
        draftDocument: { schemaVersion: 1, blocks: [] },
        draftVersion: 1,
        publishedDocument: { schemaVersion: 1, blocks: [] },
        createdAt: now,
        updatedAt: now,
        publishedAt: now,
      }, { upsert: true });
    }

    await page.goto('/admin/media');
    await expect(page).toHaveURL(/\/admin\/photos\?tab=library$/);
    await expect(page.getByRole('heading', { name: 'Photos', exact: true })).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Admin navigation' });
    await expect(nav.getByRole('link', { name: 'Photos', exact: true })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Media', exact: true })).toHaveCount(0);

    await expect(page.getByRole('region', { name: 'Media library' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Collections' })).toHaveCount(0);
    await expect(page.getByLabel('Filter by placement')).toBeVisible();

    const finalizedResponse = page.waitForResponse((response) =>
      response.url().endsWith('/api/admin/media/finalize') && response.request().method() === 'POST' && response.ok(),
    );
    await page.locator('input[type=file]').first().setInputFiles({
      name: `unified-${suffix}.png`,
      mimeType: 'image/png',
      buffer: sampleImage,
    });
    const finalized = await finalizedResponse;
    mediaId = (await finalized.json() as { media: { _id: string } }).media._id;

    await page.reload();
    await expect(page).toHaveURL(/\/admin\/photos\?tab=library$/);
    await expect(page.getByRole('region', { name: 'Media library' })).toBeVisible();

    await page.getByRole('navigation', { name: 'Photos sections' }).getByRole('link', { name: 'Albums', exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/photos$/);
    await expect(page.getByRole('button', { name: 'New album' })).toBeVisible();
  } finally {
    if (mediaId) await page.request.delete(`/api/admin/media/${mediaId}`);
    if (connected) {
      const db = mongo.db();
      if (originalPhotosPage) {
        await db.collection<{ _id: string }>('photos_pages').replaceOne({ _id: 'photos' }, originalPhotosPage as { _id: string });
      } else {
        await db.collection<{ _id: string }>('photos_pages').deleteOne({ _id: 'photos' });
      }
      await mongo.close();
    }
  }
});
