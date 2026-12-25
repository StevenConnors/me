import { MongoClient } from 'mongodb';
import { expect, test } from '@playwright/test';

type StoredRecord = Record<string, unknown> & { _id: string };

test('the author sees which uploads still wait for identification and which were skipped', async ({ page }) => {
  test.setTimeout(120_000);
  const browserErrors: string[] = [];
  page.on('pageerror', (error) => browserErrors.push(error.message));
  const mongo = new MongoClient(process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e');
  await mongo.connect();
  const photos = mongo.db().collection<StoredRecord>('art_photos');
  const media = mongo.db().collection<StoredRecord>('media_assets');
  const batchId = `inbox-${crypto.randomUUID()}`;
  const mediaIds: string[] = [];
  const upload = async (name: string) => {
    const response = await page.request.post('/api/admin/arts/uploads', {
      multipart: {
        file: { name, mimeType: 'image/jpeg', buffer: Buffer.from(`${batchId}-${name}`) },
        batchId,
        takenAt: '2026-03-02T14:52:07+01:00',
        latitude: '48.8766',
        longitude: '2.2633',
      },
    });
    expect(response.status()).toBe(201);
    const body: { photoId: string; mediaAssetId: string } = await response.json();
    mediaIds.push(body.mediaAssetId);
    return body;
  };

  try {
    await page.setViewportSize({ width: 390, height: 844 });
    const painting = await upload('painting.jpg');
    const menu = await upload('menu.jpg');
    const orphan = await upload('orphan.jpg');
    await media.deleteOne({ _id: orphan.mediaAssetId });

    await page.goto('/admin/arts');
    const inbox = page.getByRole('region', { name: /Waiting for identification/ });
    const waiting = inbox.getByRole('list', { name: 'Waiting photos' });
    await expect(inbox.getByRole('heading')).toHaveText('Waiting for identification (2)', { timeout: 30_000 });
    await expect(waiting.getByRole('img', { name: 'painting.jpg' })).toBeVisible();
    await expect(waiting.getByText('2026-03-02')).toHaveCount(2);
    await expect(inbox).toContainText('you can leave this page');
    expect(await photos.findOne({ _id: orphan.photoId })).toMatchObject({ status: 'pending' });
    const listing = await (await page.request.get('/api/admin/arts/photos')).text();
    expect(listing).not.toMatch(/48\.8766|2\.2633|location/);
    await test.info().attach('e2e-fixture-arts-waiting', { body: await inbox.screenshot(), contentType: 'image/png' });

    // While an upload is in flight the page must not say it is safe to leave.
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/admin/arts/uploads', async (route) => {
      await held;
      await route.continue();
    });
    const uploaded = page.waitForResponse('**/api/admin/arts/uploads');
    const jpeg = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 40;
      canvas.height = 40;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('No canvas context');
      context.fillStyle = `#${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0')}`;
      context.fillRect(0, 0, 40, 40);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    });
    await page.getByLabel('Choose photos').setInputFiles({
      name: 'label.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg, 'base64'),
    });
    await expect(inbox).toContainText('Photos are still uploading. Keep this page open.');
    await expect(inbox).not.toContainText('you can leave this page');
    release();
    mediaIds.push((await (await uploaded).json()).mediaAssetId);
    await expect(inbox.getByRole('heading')).toHaveText('Waiting for identification (3)');
    await expect(inbox).toContainText('you can leave this page');

    // Identification runs elsewhere; coming back to the tab refreshes the lists.
    await photos.updateOne({ _id: painting.photoId }, { $set: { status: 'processed', processedAt: new Date() } });
    await photos.updateOne({ _id: menu.photoId }, { $set: { status: 'ignored', processedAt: new Date() } });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(inbox.getByRole('heading')).toHaveText('Waiting for identification (1)');
    await expect(waiting.getByText('painting.jpg')).toHaveCount(0);
    await inbox.getByText('Skipped by Devin (1)').click();
    await expect(inbox.getByRole('list', { name: 'Skipped photos' }).getByRole('img', { name: 'menu.jpg' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.route('**/api/admin/arts/photos', (route) => route.fulfill({ status: 503, json: {} }));
    await page.reload();
    await expect(inbox.getByRole('alert')).toContainText('could not be loaded');
    await expect(inbox).not.toContainText('Nothing is waiting');
    await page.unroute('**/api/admin/arts/photos');
    await inbox.getByRole('button', { name: 'Try again' }).click();
    await expect(inbox.getByRole('heading')).toHaveText('Waiting for identification (1)');
    expect(browserErrors).toEqual([]);
  } finally {
    await photos.deleteMany({ mediaAssetId: { $in: mediaIds } });
    await media.deleteMany({ _id: { $in: mediaIds } });
    await mongo.close();
  }
});
