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
const ReviewResponseSchema = z.object({
  artworks: z.array(z.object({
    _id: z.string(),
    slug: z.string(),
    artistSlug: z.string(),
    title: z.string(),
    status: z.enum(['draft', 'published', 'rejected']),
    photos: z.array(z.object({
      mediaAssetId: z.string(),
      role: z.enum(['primary', 'detail', 'label', 'wall-text']),
      imageUrl: z.string(),
    })),
    evidence: z.object({
      tier: z.enum(['label', 'visual-match', 'unverified']),
      sources: z.array(z.object({ url: z.string(), title: z.string() }).passthrough()),
    }),
    artist: z.object({
      name: z.string(),
      sortName: z.string(),
    }).passthrough().nullable(),
  })),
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
  takenAt: string,
) {
  const response = await request.post('/api/admin/arts/uploads', {
    headers: auth,
    multipart: {
      file: { name: filename, mimeType: 'image/png', buffer: bytes },
      takenAt,
      latitude: '48.8606',
      longitude: '2.3376',
      album: 'Museum visit',
      batchId: 'shortcut-batch',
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
      processedPhotoIds: [primary.body.photoId, label.body.photoId],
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

test('the author can review, publish, and view verified artwork while unverified work stays private', async ({ page, request }) => {
  test.setTimeout(120_000);
  const mongo = new MongoClient(
    process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e',
    { serverSelectionTimeoutMS: 10_000 },
  );
  await mongo.connect();
  const db = mongo.db();
  const suffix = new ObjectId().toHexString();
  const artistSlug = `arts-review-${suffix}`;
  const artworkSlug = `${artistSlug}-verified`;
  const clientKey = `arts-review-${suffix}`;
  const photoIds: string[] = [];
  const mediaIds: string[] = [];
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  try {
    const primary = await uploadPhoto(request, `${suffix}-primary.png`, sampleImage, '2025-05-10T12:30:00.000Z');
    expect(primary.response.status()).toBe(201);
    photoIds.push(primary.body.photoId);
    mediaIds.push(primary.body.mediaAssetId);
    const label = await uploadPhoto(
      request,
      `${suffix}-label.png`,
      Buffer.concat([sampleImage, Buffer.from(`label-${suffix}`)]),
      '2025-05-10T12:30:00.000Z',
    );
    expect(label.response.status()).toBe(201);
    photoIds.push(label.body.photoId);
    mediaIds.push(label.body.mediaAssetId);
    const unverifiedPhoto = await uploadPhoto(
      request,
      `${suffix}-unverified.png`,
      Buffer.concat([sampleImage, Buffer.from(`unverified-${suffix}`)]),
      '2025-05-10T12:30:00.000Z',
    );
    expect(unverifiedPhoto.response.status()).toBe(201);
    photoIds.push(unverifiedPhoto.body.photoId);
    mediaIds.push(unverifiedPhoto.body.mediaAssetId);

    const drafts = await request.post('/api/admin/arts/drafts', {
      headers: auth,
      data: {
        artists: [{ slug: artistSlug, name: 'Arts Review Artist', sortName: 'Arts Review Artist' }],
        artworks: [
          {
            slug: artworkSlug,
            clientKey,
            artistSlug,
            title: 'Verified Arts Review Work',
            exhibition: {
              title: 'Arts Review Exhibition',
              url: 'https://museum.example/arts-review-exhibition',
            },
            photos: [
              { mediaAssetId: primary.body.mediaAssetId, role: 'primary' },
              { mediaAssetId: label.body.mediaAssetId, role: 'label' },
            ],
            labelText: 'Verified Arts Review Label',
            evidence: {
              tier: 'label',
              sources: [{ url: 'https://museum.example/arts-review', title: 'Arts Review Museum Record', kind: 'museum' }],
            },
          },
          {
            slug: `${artistSlug}-unverified`,
            clientKey: `${clientKey}-unverified`,
            artistSlug,
            title: 'Unverified Arts Review Work',
            photos: [{ mediaAssetId: unverifiedPhoto.body.mediaAssetId, role: 'primary' }],
            evidence: {
              tier: 'unverified',
              sources: [],
              notes: 'Possible lead: compare this composition with the museum catalogue before publishing.',
            },
          },
        ],
        processedPhotoIds: photoIds,
        ignoredPhotoIds: [],
      },
    });
    expect(drafts.status()).toBe(200);
    const draftResult = DraftResponseSchema.parse(await drafts.json());
    expect(draftResult.createdArtworkIds).toHaveLength(2);

    const reviewList = await page.request.get('/api/admin/arts/artworks?status=draft');
    expect(reviewList.status()).toBe(200);
    const reviewResponse = ReviewResponseSchema.parse(await reviewList.json());
    const testDrafts = reviewResponse.artworks.filter((artwork) => artwork.artistSlug === artistSlug);
    expect(testDrafts).toHaveLength(2);
    const verified = testDrafts.find((artwork) => artwork.slug === artworkSlug);
    const unverified = testDrafts.find((artwork) => artwork.slug === `${artistSlug}-unverified`);
    expect(verified).toBeDefined();
    expect(unverified).toBeDefined();
    if (!verified || !unverified) throw new Error('The draft review list omitted a submitted artwork');

    const blockedPublish = await page.request.patch(`/api/admin/arts/artworks/${unverified._id}`, {
      data: { status: 'published' },
    });
    expect(blockedPublish.status()).toBe(400);

    const artistUpdate = await page.request.patch(`/api/admin/arts/artists/${artistSlug}`, {
      data: { name: 'Author-edited Arts Artist', sortName: 'Author-edited Arts Artist', bio: 'Author-written biography.' },
    });
    expect(artistUpdate.status()).toBe(200);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/admin/arts');
    await expect(page.getByRole('heading', { name: 'Arts review', level: 1 })).toBeVisible({ timeout: 30_000 });
    const verifiedCard = page.getByRole('article', { name: 'Verified Arts Review Work', exact: true });
    const unverifiedCard = page.getByRole('article', { name: 'Unverified Arts Review Work', exact: true });
    await expect(verifiedCard.getByRole('img', { name: /primary photo/i })).toBeVisible();
    await expect(verifiedCard.getByRole('img', { name: /label photo/i })).toBeVisible();
    const editDetails = verifiedCard.locator('details');
    await expect(editDetails).toBeVisible();
    await expect(editDetails).not.toHaveAttribute('open', '');
    const editDetailsClosedByDefault = await editDetails.getAttribute('open') === null;
    const evidence = verifiedCard.getByRole('region', { name: 'Evidence' });
    const reviewActions = verifiedCard.getByRole('group', { name: 'Review actions' });
    const [evidenceBounds, actionsBounds, detailsBounds] = await Promise.all([
      evidence.boundingBox(),
      reviewActions.boundingBox(),
      editDetails.boundingBox(),
    ]);
    if (!evidenceBounds || !actionsBounds || !detailsBounds) {
      throw new Error('The evidence, review actions, or edit disclosure was not visible.');
    }
    expect(evidenceBounds.y).toBeLessThan(actionsBounds.y);
    expect(actionsBounds.y).toBeLessThan(detailsBounds.y);
    await expect(verifiedCard.getByRole('textbox', { name: 'Artwork title' })).toBeHidden();
    await expect(verifiedCard.getByRole('textbox', { name: 'Artist name' })).toBeHidden();
    await expect(unverifiedCard.getByRole('button', { name: 'Publish' })).toBeDisabled();
    await expect(unverifiedCard.getByText('Add a label photo or verified source before publishing')).toBeVisible();
    await expect(unverifiedCard.getByText(
      'Possible lead: compare this composition with the museum catalogue before publishing.',
      { exact: true },
    )).toBeVisible();
    const evidenceNotesVisible = await unverifiedCard.getByText(
      'Possible lead: compare this composition with the museum catalogue before publishing.',
      { exact: true },
    ).isVisible();
    await expect(page.getByRole('link', { name: 'Arts' })).toBeVisible();

    await editDetails.getByText('Edit details', { exact: true }).click();
    const updatedTitle = 'Author-corrected Arts Review Work';
    await verifiedCard.getByRole('textbox', { name: 'Artwork title' }).fill(updatedTitle);
    await verifiedCard.getByRole('button', { name: 'Save artwork' }).click();
    await expect(verifiedCard.getByRole('textbox', { name: 'Artwork title' })).toHaveValue(updatedTitle);

    const updatedReview = ReviewResponseSchema.parse(await (await page.request.get(
      '/api/admin/arts/artworks?status=draft',
    )).json());
    const savedArtwork = updatedReview.artworks.find((artwork) => artwork._id === verified._id);
    expect(savedArtwork?.title).toBe(updatedTitle);
    expect(savedArtwork?.evidence).toEqual(verified.evidence);
    expect(savedArtwork?.artist).toMatchObject({ name: 'Author-edited Arts Artist' });

    await verifiedCard.getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByRole('article', { name: updatedTitle })).toHaveCount(0);
    await unverifiedCard.getByRole('button', { name: 'Reject' }).click();
    await expect(page.getByRole('article', { name: 'Unverified Arts Review Work' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Rejected' }).click();
    await expect(page.getByRole('article', { name: 'Unverified Arts Review Work' })).toBeVisible();
    await page.getByRole('button', { name: 'Published' }).click();
    await expect(page.getByRole('article', { name: updatedTitle })).toBeVisible();

    await page.goto('/arts');
    await expect(page.getByRole('heading', { name: 'Arts', level: 1 })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('heading', { name: 'Author-edited Arts Artist', level: 2 })).toBeVisible();
    await expect(page.getByRole('link', { name: updatedTitle })).toBeVisible();
    await expect(page.getByText('Unverified Arts Review Work')).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Arts' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.getByRole('link', { name: updatedTitle }).click();
    await expect(page.getByRole('heading', { name: updatedTitle, level: 1 })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Verified Arts Review Label')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Arts Review Museum Record' })).toHaveAttribute(
      'href',
      'https://museum.example/arts-review',
    );
    const sourceLink = page.getByRole('link', { name: 'Arts Review Museum Record' });
    const exhibitionLink = page.getByRole('link', { name: 'Arts Review Exhibition' });
    const readLinkStyle = (link: typeof sourceLink) => link.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        color: style.color,
        textDecorationLine: style.textDecorationLine,
        textDecorationColor: style.textDecorationColor,
      };
    });
    const sourceLinkStyle = await readLinkStyle(sourceLink);
    const exhibitionLinkStyle = await readLinkStyle(exhibitionLink);
    expect(exhibitionLinkStyle).toEqual(sourceLinkStyle);
    expect(exhibitionLinkStyle.color).not.toBe('rgb(0, 0, 238)');
    const detailText = await page.locator('body').innerText();
    expect(detailText).not.toContain('48.8606');
    expect(detailText).not.toContain('2.3376');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);

    await test.info().attach('e2e-fixture-arts-review.json', {
      body: JSON.stringify({
        publishedSlug: artworkSlug,
        publishedTitle: updatedTitle,
        artist: 'Author-edited Arts Artist',
        evidenceTier: savedArtwork?.evidence.tier,
        unverifiedPublishStatus: blockedPublish.status(),
        unverifiedPublishReason: 'Add a label photo or verified source before publishing',
        evidenceNotesVisible,
        editDetailsClosedByDefault,
        exhibitionLinkMatchesSource: exhibitionLinkStyle.color === sourceLinkStyle.color,
        publicDetailContainsGps: /48\.8606|2\.3376/.test(detailText),
      }, null, 2),
      contentType: 'application/json',
    });
    await test.info().attach('e2e-fixture-arts-review.png', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  } finally {
    await db.collection<ArtsTestRecord>('artworks').deleteMany({ artistSlug });
    await db.collection<ArtsTestRecord>('artists').deleteMany({ _id: artistSlug });
    await db.collection<ArtsTestRecord>('art_photos').deleteMany({ _id: { $in: photoIds } });
    await db.collection<ArtsTestRecord>('media_assets').deleteMany({ _id: { $in: mediaIds } });
    await mongo.close();
  }
});
