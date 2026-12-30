import { spawnSync } from 'node:child_process';

import { MongoClient, ObjectId } from 'mongodb';
import { expect, test } from '@playwright/test';

const sampleImage = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+9+vWAAAAAElFTkSuQmCC',
  'base64',
);

test('image uploads strip stored metadata and keep the GPS country through finalization', async ({ page }) => {
  test.setTimeout(60_000);
  const mongo = new MongoClient(process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e');
  let mediaId: string | undefined;
  try {
    await mongo.connect();
    await page.goto('/admin/media');
    const authorize = (resourceType: 'image' | 'video', idempotencyKey: string) => page.request.post('/api/admin/media/upload-authorizations', {
      data: { filename: `plain.${resourceType === 'image' ? 'png' : 'mp4'}`, mimeType: resourceType === 'image' ? 'image/png' : 'video/mp4', bytes: sampleImage.length, idempotencyKey, resourceType },
    });

    const videoAuthorization = await authorize('video', new ObjectId().toHexString());
    expect(videoAuthorization.ok()).toBe(true);
    expect((await videoAuthorization.json()).authorization.parameters).not.toHaveProperty('transformation');

    const idempotencyKey = new ObjectId().toHexString();
    const imageAuthorization = await authorize('image', idempotencyKey);
    expect(imageAuthorization.ok()).toBe(true);
    const { authorization: { uploadUrl, parameters } } = await imageAuthorization.json();
    expect(parameters.transformation).toBe('fl_force_strip');

    const upload = await page.request.post(uploadUrl, { multipart: { ...parameters, file: { name: 'plain.png', mimeType: 'image/png', buffer: sampleImage } } });
    expect(upload.ok()).toBe(true);
    const result = await upload.json();
    const finalize = (captureLocation: unknown) => page.request.post('/api/admin/media/finalize', {
      data: { idempotencyKey, captureLocation, result: {
        providerAssetId: result.asset_id, providerPublicId: result.public_id, resourceType: result.resource_type, deliveryType: result.type,
        version: result.version, originalFilename: result.original_filename, format: result.format, width: result.width, height: result.height,
        bytes: result.bytes, checksum: result.etag, tags: String(result.tags).split(','), signature: result.signature,
      } },
    });

    expect((await finalize({ latitude: 91, longitude: 31.24 })).status()).toBe(400);
    const finalized = await finalize({ latitude: 30.04, longitude: 31.24 });
    expect(finalized.ok()).toBe(true);
    mediaId = (await finalized.json()).media._id as string;

    await expect.poll(async () => {
      const enrichment = await mongo.db().collection('media_enrichments').findOne({ mediaAssetId: mediaId });
      return enrichment?.countryCode;
    }, { timeout: 20_000, intervals: [100, 250, 500, 1000] }).toBe('EG');
  } finally {
    if (mediaId) await page.request.delete(`/api/admin/media/${mediaId}`);
    await mongo.close();
  }
});

test('a failed Cloudinary metadata lookup keeps the uploaded photo country', async ({ page }) => {
  test.setTimeout(60_000);
  const mongoUri = process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e';
  const mongo = new MongoClient(mongoUri);
  let mediaId: string | undefined;
  try {
    await mongo.connect();
    await page.goto('/admin/media');
    const idempotencyKey = new ObjectId().toHexString();
    const authorization = await page.request.post('/api/admin/media/upload-authorizations', {
      data: { filename: 'metadata-failure-fixture.png', mimeType: 'image/png', bytes: sampleImage.length, idempotencyKey, resourceType: 'image' },
    });
    expect(authorization.ok()).toBe(true);
    const { authorization: { uploadUrl, parameters } } = await authorization.json();
    const upload = await page.request.post(uploadUrl, { multipart: { ...parameters, file: { name: 'metadata-failure-fixture.png', mimeType: 'image/png', buffer: sampleImage } } });
    expect(upload.ok()).toBe(true);
    const result = await upload.json();
    const finalized = await page.request.post('/api/admin/media/finalize', {
      data: { idempotencyKey, captureLocation: { latitude: 30.04, longitude: 31.24 }, result: {
        providerAssetId: result.asset_id, providerPublicId: result.public_id, resourceType: result.resource_type, deliveryType: result.type,
        version: result.version, originalFilename: result.original_filename, format: result.format, width: result.width, height: result.height,
        bytes: result.bytes, checksum: result.etag, tags: String(result.tags).split(','), signature: result.signature,
      } },
    });
    expect(finalized.ok()).toBe(true);
    mediaId = (await finalized.json()).media._id as string;
    const enrichments = mongo.db().collection('media_enrichments');
    await expect.poll(async () => (await enrichments.findOne({ mediaAssetId: mediaId }))?.countryCode,
      { timeout: 20_000, intervals: [100, 250, 500, 1000] }).toBe('EG');

    const backfill = spawnSync('node', ['--import', './e2e/fixtures/fail-cloudinary-fetch.mjs', 'scripts/backfill-media-enrichments.mjs', '--openai', '--media-id', mediaId], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: {
        ...process.env, MONGODB_URI: mongoUri, OPENAI_API_KEY: 'e2e-unused',
        CLOUDINARY_CLOUD_NAME: 'e2e', CLOUDINARY_API_KEY: 'e2e', CLOUDINARY_API_SECRET: 'e2e',
      },
    });
    expect(backfill.status, backfill.stderr).toBe(0);
    expect(JSON.parse(backfill.stdout.slice(backfill.stdout.indexOf('{')))).toMatchObject({ failed: 1 });
    const enrichment = await enrichments.findOne({ mediaAssetId: mediaId });
    expect(enrichment).toMatchObject({ status: 'failed', countryCode: 'EG' });
  } finally {
    if (mediaId) await page.request.delete(`/api/admin/media/${mediaId}`);
    await mongo.close();
  }
});
