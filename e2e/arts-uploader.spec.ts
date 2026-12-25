import { MongoClient } from 'mongodb';
import { expect, test, type Page } from '@playwright/test';

import { readCaptureMetadata } from '../lib/arts/photo-file';
import { exifBlock, withExif } from '../tests/support/exif-fixture';

type StoredRecord = Record<string, unknown> & { _id: string };

/** A real JPEG with unique pixels, so reruns do not collide on checksum. */
async function drawJpeg(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 3000;
    canvas.height = 2000;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No canvas context');
    for (let x = 0; x < 30; x += 1) {
      context.fillStyle = `#${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0')}`;
      context.fillRect(x * 100, 0, 100, 2000);
    }
    return canvas.toDataURL('image/jpeg').split(',')[1];
  });
  return Buffer.from(base64, 'base64');
}

test('the author uploads a phone batch, sees what each file contained, and retries failures', async ({ page }) => {
  test.setTimeout(120_000);
  const browserErrors: string[] = [];
  page.on('pageerror', (error) => browserErrors.push(error.message));
  const mongo = new MongoClient(process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e');
  await mongo.connect();
  const db = mongo.db();
  const photoIds: string[] = [];
  const mediaIds: string[] = [];
  page.on('response', async (response) => {
    if (!response.url().endsWith('/api/admin/arts/uploads') || !response.ok()) return;
    const body = await response.json();
    photoIds.push(body.photoId);
    mediaIds.push(body.mediaAssetId);
  });

  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/admin/arts');
    const picker = page.getByLabel('Choose photos');
    await expect(picker).toBeEnabled({ timeout: 30_000 });
    await expect(page.getByText('Loading the review queue…')).toBeHidden({ timeout: 30_000 });

    const tagged = withExif(await drawJpeg(page), exifBlock({
      date: '2026:12:25 14:05:09',
      offset: '+09:00',
      gps: { latitude: [[35, 1], [30, 1], [0, 1]], latitudeRef: 'N', longitude: [[139, 1], [45, 1], [0, 1]], longitudeRef: 'E' },
    }));
    expect(readCaptureMetadata(tagged).location).toEqual({ latitude: 35.5, longitude: 139.75 });
    const plain = await drawJpeg(page);

    // The first upload is saved but its response is lost; the second gets a server error.
    let requests = 0;
    const sentBodies: Buffer[] = [];
    await page.route('**/api/admin/arts/uploads', async (route) => {
      requests += 1;
      const body = route.request().postDataBuffer();
      if (body) sentBodies.push(body);
      if (requests === 1) {
        await route.fetch();
        await route.abort('connectionreset');
      } else if (requests === 2) {
        await route.fulfill({ status: 503, json: { error: { code: 'ART_UPLOAD_FAILED', message: 'Storage is unavailable' } } });
      } else {
        await route.continue();
      }
    });

    await picker.setInputFiles([
      { name: 'IMG_1.jpg', mimeType: 'image/jpeg', buffer: tagged },
      { name: 'IMG_2.jpg', mimeType: 'image/jpeg', buffer: plain },
      { name: 'IMG_3.heic', mimeType: 'image/heic', buffer: Buffer.from('not decodable') },
    ]);
    const status = page.getByRole('status');
    await expect(status).toHaveText('0 new, 0 already uploaded, 3 failed', { timeout: 60_000 });
    expect(requests).toBe(2);

    const rows = page.getByRole('region', { name: 'Add museum photos' }).getByRole('listitem');
    await expect(rows.nth(0)).toContainText('Date read: 2026-12-25 14:05 · Location read');
    await expect(rows.nth(0)).toContainText('The connection was lost');
    await expect(rows.nth(1)).toContainText('No date with time zone in file · No location in file');
    await expect(rows.nth(1)).toContainText('Storage is unavailable (HTTP 503)');
    await expect(rows.nth(2)).toContainText('This browser could not open the photo.');

    await page.getByRole('button', { name: 'Retry photo 2, IMG_2.jpg' }).click();
    await expect(status).toHaveText('1 new, 0 already uploaded, 2 failed');
    await page.getByRole('button', { name: 'Retry photo 1, IMG_1.jpg' }).click();
    await expect(status).toHaveText('1 new, 1 already uploaded, 1 failed');
    expect(requests).toBe(4);

    const jpegStart = Buffer.from([0xff, 0xd8, 0xff]);
    for (const body of sentBodies) {
      expect(body.includes(jpegStart)).toBe(true);
      expect(readCaptureMetadata(body)).toEqual({});
    }

    await expect.poll(() => photoIds.length).toBe(2);
    const photo = await db.collection<StoredRecord>('art_photos').findOne({ _id: photoIds[1] });
    expect(photo).toMatchObject({
      status: 'pending',
      takenAt: '2026-12-25T14:05:09+09:00',
      location: { latitude: 35.5, longitude: 139.75 },
    });
    const media = await db.collection<StoredRecord>('media_assets').findOne({ _id: mediaIds[1] });
    expect(media).toMatchObject({ showInPhotos: false, width: 2560, height: 1707, format: 'jpg' });
    const untagged = await db.collection<StoredRecord>('art_photos').findOne({ _id: photoIds[0] });
    expect(untagged).not.toHaveProperty('takenAt');
    expect(untagged).not.toHaveProperty('location');

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(browserErrors).toEqual([]);
    await test.info().attach('e2e-fixture-arts-uploader', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  } finally {
    await db.collection<StoredRecord>('art_photos').deleteMany({ _id: { $in: photoIds } });
    await db.collection<StoredRecord>('media_assets').deleteMany({ _id: { $in: mediaIds } });
    await mongo.close();
  }
});
