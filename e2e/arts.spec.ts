import { MongoClient, ObjectId } from 'mongodb';
import { expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test';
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
const ApiErrorSchema = z.object({ error: z.object({ message: z.string() }) });
const ReviewResponseSchema = z.object({
  artworks: z.array(z.object({
    _id: z.string(),
    slug: z.string(),
    artistSlug: z.string(),
    title: z.string(),
    status: z.enum(['draft', 'published', 'rejected']),
    exhibition: z.object({
      title: z.string(),
      startDate: z.string().optional(),
      endDate: z.string().optional(),
      url: z.string().optional(),
    }).optional(),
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
      bio: z.string().optional(),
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
              startDate: '2025-05-01',
              endDate: '2025-09-30',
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
    const verifiedCard = page.getByRole('article').filter({ hasText: 'Verified Arts Review Label' });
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
    const publishHint = unverifiedCard.getByText('Add a label photo or verified source before publishing');
    await expect(publishHint).toBeVisible();
    const publishHintBounds = await publishHint.boundingBox();
    const publishHintLineHeight = await publishHint.evaluate((element) => Number.parseFloat(getComputedStyle(element).lineHeight));
    if (!publishHintBounds) throw new Error('The unverified publishing hint was not visible.');
    expect(publishHintBounds.height).toBeLessThanOrEqual(publishHintLineHeight + 1);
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
    const unverifiedEditDetails = unverifiedCard.locator('details');
    await unverifiedEditDetails.getByText('Edit details', { exact: true }).click();
    const firstUpdatedTitle = 'Author-corrected Arts Review Work';
    await verifiedCard.getByRole('textbox', { name: 'Artwork title' }).fill(firstUpdatedTitle);
    await verifiedCard.getByRole('button', { name: 'Save artwork' }).click();
    await expect(verifiedCard.getByRole('textbox', { name: 'Artwork title' })).toHaveValue(firstUpdatedTitle);

    const draftAfterArtworkSave = ReviewResponseSchema.parse(await (await page.request.get(
      '/api/admin/arts/artworks?status=draft',
    )).json());
    const savedAfterArtworkEdit = draftAfterArtworkSave.artworks.find((artwork) => artwork._id === verified._id);
    expect(savedAfterArtworkEdit?.exhibition).toEqual({
      title: 'Arts Review Exhibition',
      startDate: '2025-05-01',
      endDate: '2025-09-30',
      url: 'https://museum.example/arts-review-exhibition',
    });

    const unsavedTitle = 'Unsaved Arts Review title';
    await verifiedCard.getByRole('textbox', { name: 'Artwork title' }).fill(unsavedTitle);
    const savedArtistName = 'Author-saved Arts Artist';
    const savedArtistSortName = 'Author-saved Arts Artist, A';
    await verifiedCard.getByRole('textbox', { name: 'Artist name' }).fill(savedArtistName);
    await verifiedCard.getByRole('textbox', { name: 'Artist sort name' }).fill(savedArtistSortName);
    await verifiedCard.getByRole('button', { name: 'Save artist' }).click();
    await expect(verifiedCard.getByRole('textbox', { name: 'Artwork title' })).toHaveValue(unsavedTitle);
    await expect(verifiedCard.getByRole('textbox', { name: 'Artist name' })).toHaveValue(savedArtistName);
    await expect(unverifiedEditDetails.getByRole('textbox', { name: 'Artist name' })).toHaveValue(savedArtistName);
    await expect(unverifiedEditDetails.getByRole('textbox', { name: 'Artist sort name' })).toHaveValue(savedArtistSortName);

    const updatedBio = 'Author-updated biography from the second review card.';
    await unverifiedEditDetails.getByRole('textbox', { name: 'Artist biography' }).fill(updatedBio);
    await unverifiedEditDetails.getByRole('button', { name: 'Save artist' }).click();
    await expect(verifiedCard.getByRole('textbox', { name: 'Artist biography' })).toHaveValue(updatedBio);

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Arts review', level: 1 })).toBeVisible({ timeout: 30_000 });
    await unverifiedEditDetails.getByText('Edit details', { exact: true }).click();
    await expect(unverifiedEditDetails.getByRole('textbox', { name: 'Artist name' })).toHaveValue(savedArtistName);
    await expect(unverifiedEditDetails.getByRole('textbox', { name: 'Artist sort name' })).toHaveValue(savedArtistSortName);
    await expect(unverifiedEditDetails.getByRole('textbox', { name: 'Artist biography' })).toHaveValue(updatedBio);
    const storedArtist = await db.collection<ArtsTestRecord>('artists').findOne({ _id: artistSlug });
    expect(storedArtist).toMatchObject({
      name: savedArtistName,
      sortName: savedArtistSortName,
      bio: updatedBio,
    });

    await editDetails.getByText('Edit details', { exact: true }).click();
    const unsavedArtistName = 'Unsaved Arts Artist name';
    const updatedTitle = 'Final Author-corrected Arts Review Work';
    await verifiedCard.getByRole('textbox', { name: 'Artist name' }).fill(unsavedArtistName);
    await verifiedCard.getByRole('textbox', { name: 'Artwork title' }).fill(updatedTitle);
    await verifiedCard.getByRole('button', { name: 'Save artwork' }).click();
    await expect(verifiedCard.getByRole('textbox', { name: 'Artist name' })).toHaveValue(unsavedArtistName);
    await expect(verifiedCard.getByRole('textbox', { name: 'Artwork title' })).toHaveValue(updatedTitle);

    const updatedReview = ReviewResponseSchema.parse(await (await page.request.get(
      '/api/admin/arts/artworks?status=draft',
    )).json());
    const savedArtwork = updatedReview.artworks.find((artwork) => artwork._id === verified._id);
    expect(savedArtwork?.title).toBe(updatedTitle);
    expect(savedArtwork?.evidence).toEqual(verified.evidence);
    expect(savedArtwork?.artist).toMatchObject({
      name: savedArtistName,
      sortName: savedArtistSortName,
      bio: updatedBio,
    });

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
    await expect(page.getByRole('heading', { name: savedArtistName, level: 2 })).toBeVisible();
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
        artist: savedArtistName,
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

type ReviewStatus = 'draft' | 'published' | 'rejected';

const queueTitles: Record<ReviewStatus, string> = {
  draft: 'Queued draft work',
  published: 'Queued published work',
  rejected: 'Queued rejected work',
};

function queueResponse(status: ReviewStatus) {
  return {
    json: {
      artworks: [{
        _id: `queue-${status}`,
        slug: `queue-${status}`,
        artistSlug: 'queue-artist',
        title: queueTitles[status],
        status,
        photos: [],
        evidence: { tier: 'label', sources: [] },
        artist: { _id: 'queue-artist', name: 'Queue Artist', sortName: 'Queue Artist' },
      }],
    },
  };
}

async function controlReviewQueue(page: Page, initiallyHeld: ReviewStatus[] = []) {
  const holding = new Set<ReviewStatus>(initiallyHeld);
  const held: { status: ReviewStatus; route: Route }[] = [];
  const requested: ReviewStatus[] = [];
  await page.route((url) => url.pathname === '/api/admin/arts/artworks', async (route) => {
    const status = z.enum(['draft', 'published', 'rejected'])
      .parse(new URL(route.request().url()).searchParams.get('status'));
    requested.push(status);
    if (holding.has(status)) held.push({ status, route });
    else await route.fulfill(queueResponse(status));
  });

  return {
    requested,
    hold: (status: ReviewStatus) => holding.add(status),
    async release(status: ReviewStatus, response: Parameters<Route['fulfill']>[0] = queueResponse(status)) {
      await expect.poll(() => held.some((entry) => entry.status === status)).toBe(true);
      holding.delete(status);
      await Promise.all(held.filter((entry) => entry.status === status).map((entry) => entry.route.fulfill(response)));
      // Give the page time to handle the late response before asserting that nothing changed.
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 250))));
    },
  };
}

async function expectQueue(page: Page, status: ReviewStatus) {
  await expect(page.getByRole('article', { name: queueTitles[status] })).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(1);
}

test('a late draft list does not replace the selected published list or end its loading state', async ({ page }) => {
  const queue = await controlReviewQueue(page, ['draft', 'published']);
  await page.goto('/admin/arts');
  await expect.poll(() => queue.requested).toContain('draft');
  await page.getByRole('button', { name: 'Published' }).click();

  await queue.release('draft');
  await expect(page.getByText('Loading the review queue…')).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);

  await queue.release('published');
  await expectQueue(page, 'published');
});

test('a late failure from a previous filter does not clear the selected list', async ({ page }) => {
  const queue = await controlReviewQueue(page);
  await page.goto('/admin/arts');
  await expectQueue(page, 'draft');
  queue.hold('rejected');
  await page.getByRole('button', { name: 'Rejected' }).click();
  await expect(page.getByRole('article')).toHaveCount(0);
  await expect(page.getByText('Loading the review queue…')).toBeVisible();
  await page.getByRole('button', { name: 'Published' }).click();
  await expectQueue(page, 'published');

  await queue.release('rejected', { status: 500, json: {} });
  await expectQueue(page, 'published');
  await expect(page.getByText('The Arts review queue could not be loaded.')).toHaveCount(0);
});

for (const save of [
  { name: 'an artwork', path: '/api/admin/arts/artworks/queue-draft', button: 'Publish' },
  { name: 'an artist', path: '/api/admin/arts/artists/queue-artist', button: 'Save artist' },
]) {
  test(`saving ${save.name} across a filter switch refreshes the selected list`, async ({ page }) => {
    const queue = await controlReviewQueue(page);
    let pendingSave: Route | undefined;
    await page.route((url) => url.pathname === save.path, (route) => {
      pendingSave = route;
    });
    await page.goto('/admin/arts');
    await expectQueue(page, 'draft');
    if (save.button === 'Save artist') {
      await page.getByText('Edit details', { exact: true }).click();
      await page.getByRole('textbox', { name: 'Artist name' }).fill('Renamed Queue Artist');
    }
    await page.getByRole('button', { name: save.button, exact: true }).click();
    await expect.poll(() => pendingSave !== undefined).toBe(true);
    await page.getByRole('button', { name: 'Published' }).click();
    await expectQueue(page, 'published');

    const requestsBeforeSave = queue.requested.length;
    await pendingSave?.fulfill({ json: {} });
    await expect.poll(() => queue.requested.slice(requestsBeforeSave)).toEqual(['published']);
    await expectQueue(page, 'published');
    await expect(page.getByRole('button', { name: 'Published' })).toHaveAttribute('aria-pressed', 'true');
  });
}

test('publishing requires a ready image primary photo and leaves invalid drafts unchanged', async ({ page, request }) => {
  test.setTimeout(120_000);
  const mongo = new MongoClient(
    process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e',
    { serverSelectionTimeoutMS: 10_000 },
  );
  await mongo.connect();
  const db = mongo.db();
  const suffix = new ObjectId().toHexString();
  const artistSlug = `arts-primary-${suffix}`;
  const artworkSlug = `${artistSlug}-work`;
  const clientKey = `arts-primary-${suffix}`;
  const photoIds: string[] = [];
  const mediaIds: string[] = [];

  try {
    const primary = await uploadPhoto(
      request,
      `${suffix}-primary.png`,
      Buffer.concat([sampleImage, Buffer.from(`primary-${suffix}`)]),
    );
    expect(primary.response.status()).toBe(201);
    photoIds.push(primary.body.photoId);
    mediaIds.push(primary.body.mediaAssetId);
    const label = await uploadPhoto(
      request,
      `${suffix}-label.png`,
      Buffer.concat([sampleImage, Buffer.from(`label-${suffix}`)]),
    );
    expect(label.response.status()).toBe(201);
    photoIds.push(label.body.photoId);
    mediaIds.push(label.body.mediaAssetId);

    const drafts = await request.post('/api/admin/arts/drafts', {
      headers: auth,
      data: {
        artists: [{ slug: artistSlug, name: 'Primary Photo Artist', sortName: 'Primary Photo Artist' }],
        artworks: [{
          slug: artworkSlug,
          clientKey,
          artistSlug,
          title: 'Primary Photo Artwork',
          photos: [
            { mediaAssetId: primary.body.mediaAssetId, role: 'primary' },
            { mediaAssetId: label.body.mediaAssetId, role: 'label' },
          ],
          labelText: 'Primary Photo Label',
          evidence: {
            tier: 'label',
            sources: [],
          },
        }],
        processedPhotoIds: photoIds,
        ignoredPhotoIds: [],
      },
    });
    expect(drafts.status()).toBe(200);
    const draftResult = DraftResponseSchema.parse(await drafts.json());
    const artworkId = draftResult.createdArtworkIds[0];
    if (!artworkId) throw new Error('The primary-photo draft was not created');

    const primaryAsset = await db.collection<ArtsTestRecord>('media_assets').findOne({
      _id: primary.body.mediaAssetId,
    });
    if (!primaryAsset) throw new Error('The primary media asset was not stored');

    const expectRejectedPublish = async () => {
      const response = await page.request.patch(`/api/admin/arts/artworks/${artworkId}`, {
        data: { status: 'published' },
      });
      expect(response.status()).toBe(409);
      const error = ApiErrorSchema.parse(await response.json());
      expect(error.error.message).toMatch(/primary photo.*ready image/i);
      const storedArtwork = await db.collection<ArtsTestRecord>('artworks').findOne({ _id: artworkId });
      expect(storedArtwork?.status).toBe('draft');
    };

    await db.collection<ArtsTestRecord>('media_assets').updateOne(
      { _id: primary.body.mediaAssetId },
      { $set: { status: 'pending' } },
    );
    await expectRejectedPublish();
    await db.collection<ArtsTestRecord>('media_assets').updateOne(
      { _id: primary.body.mediaAssetId },
      { $set: { status: 'ready' } },
    );

    await db.collection<ArtsTestRecord>('media_assets').updateOne(
      { _id: primary.body.mediaAssetId },
      { $set: { resourceType: 'video' } },
    );
    await expectRejectedPublish();
    await db.collection<ArtsTestRecord>('media_assets').updateOne(
      { _id: primary.body.mediaAssetId },
      { $set: { resourceType: 'image' } },
    );

    await db.collection<ArtsTestRecord>('media_assets').deleteOne({ _id: primary.body.mediaAssetId });
    await expectRejectedPublish();
    await db.collection<ArtsTestRecord>('media_assets').insertOne(primaryAsset);
  } finally {
    await db.collection<ArtsTestRecord>('artworks').deleteMany({ clientKey });
    await db.collection<ArtsTestRecord>('artists').deleteMany({ _id: artistSlug });
    await db.collection<ArtsTestRecord>('art_photos').deleteMany({ _id: { $in: photoIds } });
    await db.collection<ArtsTestRecord>('media_assets').deleteMany({ _id: { $in: mediaIds } });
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
