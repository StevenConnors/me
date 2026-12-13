import { MongoClient, ObjectId } from 'mongodb';
import { expect, test } from '@playwright/test';

test('Library tab uses a contact-sheet grid with a side inspector, hides bookkeeping tags, supports Prev/Next and in-place delete, and Albums has a jump strip', async ({ page }) => {
  test.setTimeout(90_000);
  const mongo = new MongoClient(
    process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e',
    { serverSelectionTimeoutMS: 10_000 },
  );
  const runId = new ObjectId().toHexString();
  const idA = new ObjectId().toHexString();
  const idB = new ObjectId().toHexString();
  const idC = new ObjectId().toHexString();
  const sectionId = new ObjectId().toHexString();
  let originalPhotosPage: Record<string, unknown> | null = null;
  let connected = false;

  try {
    await mongo.connect();
    connected = true;
    const db = mongo.db();
    const now = new Date();
    originalPhotosPage = await db.collection<{ _id: string }>('photos_pages').findOne({ _id: 'photos' }) as Record<string, unknown> | null;

    await db.collection<{ _id: string } & Record<string, unknown>>('media_assets').insertMany([
      {
        _id: idA,
        schemaVersion: 1,
        provider: 'cloudinary',
        providerAssetId: `e2e-${idA}`,
        providerPublicId: `e2e/${idA}`,
        resourceType: 'image',
        deliveryType: 'upload',
        version: 1,
        originalFilename: `contact-a-${runId}.jpg`,
        format: 'jpg',
        width: 800,
        height: 1200,
        bytes: 100,
        tags: [`upload-session-${runId}`, 'glass'],
        altText: '',
        showInPhotos: true,
        status: 'ready',
        createdAt: new Date(now.getTime() + 2_000),
        updatedAt: now,
      },
      {
        _id: idB,
        schemaVersion: 1,
        provider: 'cloudinary',
        providerAssetId: `e2e-${idB}`,
        providerPublicId: `e2e/${idB}`,
        resourceType: 'image',
        deliveryType: 'upload',
        version: 1,
        originalFilename: `contact-b-${runId}.jpg`,
        format: 'jpg',
        width: 1200,
        height: 800,
        bytes: 100,
        tags: ['travel'],
        altText: 'Second contact photo',
        showInPhotos: true,
        status: 'ready',
        createdAt: new Date(now.getTime() + 1_000),
        updatedAt: now,
      },
      {
        _id: idC,
        schemaVersion: 1,
        provider: 'cloudinary',
        providerAssetId: `e2e-${idC}`,
        providerPublicId: `e2e/${idC}`,
        resourceType: 'image',
        deliveryType: 'upload',
        version: 1,
        originalFilename: `contact-c-${runId}.jpg`,
        format: 'jpg',
        width: 1000,
        height: 1000,
        bytes: 100,
        tags: [],
        altText: 'Bulk delete photo',
        showInPhotos: true,
        status: 'ready',
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const doc = {
      schemaVersion: 1,
      blocks: [
        { id: sectionId, type: 'section', title: `Jump Album ${runId.slice(-4)}` },
        { id: new ObjectId().toHexString(), type: 'media', mediaAssetId: idB, decorative: false, altText: 'Second contact photo' },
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

    await page.goto('/admin/photos?tab=library');
    const library = page.getByRole('region', { name: 'Media library' });
    await expect(library).toBeVisible();

    // Contact-sheet tiles should not have inline <details> forms
    await expect(library.locator('details')).toHaveCount(0);

    // Click first tile to open side inspector
    const tileA = library.locator(`article[data-media-id="${idA}"]`);
    const tileB = library.locator(`article[data-media-id="${idB}"]`);
    await expect(tileA).toBeVisible();
    await expect(tileB).toBeVisible();
    await tileA.getByRole('button', { name: new RegExp(`Inspect.*contact-a-${runId}\\.jpg`) }).click();

    const inspector = page.getByRole('region', { name: 'Photo details' });
    await expect(inspector).toBeVisible();

    // Bookkeeping tag is hidden in the editable Tags input
    const tagsInput = inspector.getByLabel('Tags');
    await expect(tagsInput).toHaveValue('glass');

    // Save metadata and verify bookkeeping tag is preserved in DB while tile updates in place
    await inspector.getByLabel('Display title').fill(`Amber Study ${runId.slice(-4)}`);
    await tagsInput.fill('glass, studio');
    await inspector.getByRole('button', { name: 'Save media details' }).click();
    await expect(inspector.getByText('Saved', { exact: true })).toBeVisible();

    await expect.poll(async () => {
      const saved = await db.collection<{ _id: string; tags: string[] }>('media_assets').findOne({ _id: idA });
      return saved?.tags ?? [];
    }).toEqual(expect.arrayContaining([`upload-session-${runId}`, 'glass', 'studio']));

    // Navigate to next photo via Next button
    await inspector.getByRole('button', { name: 'Next photo' }).click();
    await expect(inspector.getByLabel('Alt text')).toHaveValue('Second contact photo');

    // Go back to first photo and delete in place without a full page reload
    await inspector.getByRole('button', { name: 'Previous photo' }).click();
    await page.evaluate(() => { (window as unknown as { __noReloadMarker?: boolean }).__noReloadMarker = true; });
    page.once('dialog', (dialog) => void dialog.accept());
    await inspector.getByRole('button', { name: 'Delete media' }).click();
    await expect(tileA).toHaveCount(0);
    const stayedWithoutReload = await page.evaluate(() => Boolean((window as unknown as { __noReloadMarker?: boolean }).__noReloadMarker));
    expect(stayedWithoutReload).toBe(true);

    // Bulk delete unplaced tile C via multi-select
    const tileC = library.locator(`article[data-media-id="${idC}"]`);
    await tileC.getByRole('checkbox', { name: `Select contact-c-${runId}.jpg` }).click();
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByRole('button', { name: 'Delete selected' }).click();
    await expect(tileC).toHaveCount(0);

    // Albums tab has a compact Album outline jump strip
    await page.getByRole('navigation', { name: 'Photos sections' }).getByRole('link', { name: 'Albums', exact: true }).click();
    const albumOutline = page.getByRole('navigation', { name: 'Album outline' });
    await expect(albumOutline).toBeVisible();
    await expect(albumOutline.getByRole('button', { name: new RegExp(`Jump Album ${runId.slice(-4)}`) })).toBeVisible();
  } finally {
    if (connected) {
      const db = mongo.db();
      await db.collection<{ _id: string }>('media_assets').deleteMany({ _id: { $in: [idA, idB, idC] } });
      if (originalPhotosPage) {
        await db.collection<{ _id: string }>('photos_pages').replaceOne({ _id: 'photos' }, originalPhotosPage as { _id: string });
      } else {
        await db.collection<{ _id: string }>('photos_pages').deleteOne({ _id: 'photos' });
      }
      await mongo.close();
    }
  }
});
