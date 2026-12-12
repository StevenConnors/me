import { writeFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';
import { MongoClient, ObjectId } from 'mongodb';

test('public /photos shows Browse all photos link and renders shared photos across albums and pagination', async ({ page }) => {
  test.setTimeout(120_000);
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));

  const mongo = new MongoClient(process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e', { serverSelectionTimeoutMS: 10_000 });
  const mediaIds = Array.from({ length: 26 }, () => new ObjectId().toHexString());
  const sec1Id = new ObjectId().toHexString();
  const sec2Id = new ObjectId().toHexString();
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
      originalFilename: `public-multi-${index + 1}.jpg`,
      format: 'jpg',
      width: 900,
      height: 1200,
      bytes: 100,
      checksum: `e2e-${id}`,
      tags: ['japan'],
      altText: `Public photo ${index + 1}`,
      showInPhotos: true,
      status: 'ready',
      createdAt: new Date(now.getTime() + index),
      updatedAt: now,
    })));

    // Place mediaIds[0] in Album 1 (page 1) and again in Album 2 (page 2, past limit=24).
    const blocks = [
      { id: sec1Id, type: 'section', title: 'Kyoto' },
      { id: new ObjectId().toHexString(), type: 'media', mediaAssetId: mediaIds[0], decorative: false, caption: 'First album copy' },
      ...mediaIds.slice(1, 24).map((mediaAssetId) => ({
        id: new ObjectId().toHexString(),
        type: 'media',
        mediaAssetId,
        decorative: false,
      })),
      { id: sec2Id, type: 'section', title: 'Best of Japan' },
      { id: new ObjectId().toHexString(), type: 'media', mediaAssetId: mediaIds[0], decorative: false, caption: 'Second album copy' },
      { id: new ObjectId().toHexString(), type: 'media', mediaAssetId: mediaIds[24], decorative: false },
      { id: new ObjectId().toHexString(), type: 'media', mediaAssetId: mediaIds[25], decorative: false },
    ];
    const photosDocument = { schemaVersion: 1, blocks };
    await pages.replaceOne(
      { _id: 'photos' },
      { _id: 'photos', schemaVersion: 1, draftDocument: photosDocument, draftVersion: 1, publishedDocument: photosDocument, createdAt: now, updatedAt: now, publishedAt: now },
      { upsert: true },
    );

    await page.goto('/photos');

    // Top "Browse all photos" link routes to /photos/themes.
    const browseAllLink = page.getByRole('link', { name: 'Browse all photos' });
    await expect(browseAllLink).toBeVisible();
    await expect(browseAllLink).toHaveAttribute('href', '/photos/themes');

    // Load page 2 and verify Album 2 renders the shared photo without dropping it.
    const loadMore = page.getByRole('button', { name: 'Load more' });
    if (await loadMore.isVisible()) {
      await loadMore.click();
    }
    const secondAlbum = page.locator(`#section-${sec2Id}`);
    await expect(secondAlbum).toBeVisible();
    await expect(secondAlbum.getByRole('button', { name: /Open photo/ })).toHaveCount(3);

    // Clicking the shared photo in Album 2 opens the lightbox at position 25 (its Album 2 copy, not position 1).
    await secondAlbum.getByRole('button', { name: 'Open photo 25' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Second album copy')).toBeVisible();
    await expect(dialog.getByText('25 / 27')).toBeVisible();
    await page.keyboard.press('Escape');

    // Verify navigating via Browse all photos reaches /photos/themes.
    await browseAllLink.click();
    await expect(page).toHaveURL(/\/photos\/themes/);

    expect(consoleErrors).toEqual([]);

    const screenshotPath = test.info().outputPath('e2e-fixture-photos-public-albums.png');
    await page.goto('/photos');
    await page.screenshot({ path: screenshotPath, fullPage: false });
    await test.info().attach('e2e-fixture-photos-public-albums.png', { path: screenshotPath, contentType: 'image/png' });

    const jsonPath = test.info().outputPath('e2e-fixture-photos-public-albums.json');
    await writeFile(jsonPath, JSON.stringify({ albums: ['Kyoto', 'Best of Japan'], totalPlacements: 27, consoleErrors }, null, 2));
    await test.info().attach('e2e-fixture-photos-public-albums.json', { path: jsonPath, contentType: 'application/json' });
  } finally {
    await mediaAssets.deleteMany({ _id: { $in: mediaIds } });
    if (original) await pages.replaceOne({ _id: 'photos' }, original);
    else await pages.deleteOne({ _id: 'photos' });
    await mongo.close();
  }
});
