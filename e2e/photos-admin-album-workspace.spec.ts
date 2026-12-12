import { writeFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';
import { MongoClient, ObjectId } from 'mongodb';

test('admin /admin/photos shows unplaced picks, groups them into albums, and allows multi-album placement', async ({ page }) => {
  test.setTimeout(120_000);
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));

  const mongo = new MongoClient(process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e', { serverSelectionTimeoutMS: 10_000 });
  const mediaIds = Array.from({ length: 3 }, () => new ObjectId().toHexString());
  await mongo.connect();
  const db = mongo.db();
  const pages = db.collection<{ _id: string } & Record<string, unknown>>('photos_pages');
  const mediaAssets = db.collection<{ _id: string } & Record<string, unknown>>('media_assets');
  const original = await pages.findOne({ _id: 'photos' });

  try {
    const now = new Date();
    await mediaAssets.insertMany(mediaIds.map((id, index) => ({
      _id: id,
      schemaVersion: 1,
      provider: 'cloudinary',
      providerAssetId: `e2e-${id}`,
      providerPublicId: `e2e/${id}`,
      resourceType: 'image',
      deliveryType: 'upload',
      version: 1,
      originalFilename: `unplaced-pick-${index + 1}.jpg`,
      format: 'jpg',
      width: 1200,
      height: 800,
      bytes: 100,
      checksum: `e2e-${id}`,
      tags: ['japan'],
      altText: `Unplaced pick ${index + 1}`,
      showInPhotos: true,
      status: 'ready',
      createdAt: new Date(now.getTime() + index),
      updatedAt: now,
    })));

    const empty = { schemaVersion: 1, blocks: [] };
    await pages.replaceOne(
      { _id: 'photos' },
      { _id: 'photos', schemaVersion: 1, draftDocument: empty, draftVersion: 1, createdAt: now, updatedAt: now },
      { upsert: true },
    );

    await page.goto('/admin/photos');

    // Open the Unplaced / Library panel in /admin/photos.
    await page.getByRole('button', { name: /Library/i }).click();
    const panel = page.getByRole('region', { name: 'Photo library' });
    await expect(panel).toBeVisible();

    // Unplaced tab shows the uploaded picks.
    await expect(panel.getByText('unplaced-pick-1.jpg')).toBeVisible();
    await expect(panel.getByText('unplaced-pick-2.jpg')).toBeVisible();

    // Select pick 1 and pick 2, create a new album "Kyoto Picks", and add them.
    await panel.getByLabel('Select unplaced-pick-1.jpg').check();
    await panel.getByLabel('Select unplaced-pick-2.jpg').check();
    await panel.getByLabel('New album title').fill('Kyoto Picks');
    await panel.getByRole('button', { name: 'Add to album' }).click();

    await expect(page.getByRole('heading', { name: 'Kyoto Picks' })).toBeVisible();

    // Switch to "All photos" in the library panel and add unplaced-pick-1.jpg to a SECOND album "Best of Japan".
    await panel.getByRole('button', { name: 'All photos' }).click();
    await panel.getByLabel('Select unplaced-pick-1.jpg').check();
    await panel.getByLabel('Select unplaced-pick-3.jpg').check();
    await panel.getByLabel('Target album').selectOption('__new__');
    await panel.getByLabel('New album title').fill('Best of Japan');
    await panel.getByRole('button', { name: 'Add to album' }).click();

    await expect(page.getByRole('heading', { name: 'Best of Japan' })).toBeVisible();

    // Wait for draft save, then publish.
    await expect(page.getByText('Draft saved')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(page.getByText('Live · no unpublished changes')).toBeVisible({ timeout: 10_000 });

    const screenshotPath = test.info().outputPath('e2e-fixture-photos-admin-album-workspace.png');
    await page.screenshot({ path: screenshotPath, fullPage: false });
    await test.info().attach('e2e-fixture-photos-admin-album-workspace.png', { path: screenshotPath, contentType: 'image/png' });

    // Verify public /photos shows both albums with the shared photo in both.
    await page.goto('/photos');
    await expect(page.getByRole('heading', { name: 'Kyoto Picks' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Best of Japan' })).toBeVisible();
    expect(consoleErrors).toEqual([]);

    const jsonPath = test.info().outputPath('e2e-fixture-photos-admin-album-workspace.json');
    await writeFile(jsonPath, JSON.stringify({ albums: ['Kyoto Picks', 'Best of Japan'], consoleErrors }, null, 2));
    await test.info().attach('e2e-fixture-photos-admin-album-workspace.json', { path: jsonPath, contentType: 'application/json' });
  } finally {
    await mediaAssets.deleteMany({ _id: { $in: mediaIds } });
    if (original) await pages.replaceOne({ _id: 'photos' }, original);
    else await pages.deleteOne({ _id: 'photos' });
    await mongo.close();
  }
});
