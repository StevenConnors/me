import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { expect, test } from '@playwright/test';
import { MongoClient } from 'mongodb';

const FIXTURES = resolve(__dirname, 'fixtures/apple-photos');
const TOKEN = 'e2e-photos-import-token-0123456789abcdef';
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

test('pick and album sync share <uuid>@<version> dedupe and dedupe script cleans existing duplicates', async ({ baseURL }) => {
  test.setTimeout(120_000);
  const mongo = new MongoClient(process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e', { serverSelectionTimeoutMS: 10_000 });
  await mongo.connect();
  const db = mongo.db();
  const pages = db.collection<{ _id: string } & Record<string, unknown>>('photos_pages');
  const imports = db.collection<{ _id: string } & Record<string, unknown>>('apple_photos_imports');
  const mediaAssets = db.collection<{ _id: string } & Record<string, unknown>>('media_assets');
  const originalPage = await pages.findOne({ _id: 'photos' });
  const originalImports = await imports.findOne({ _id: 'apple-photos' });
  const startedAt = new Date();
  const libraryPath = test.info().outputPath('library.json');
  const sipsLog = test.info().outputPath('sips.log');
  const journalPath = test.info().outputPath('journal.json');
  const pickFile = test.info().outputPath('p-pick.jpg');
  const albumFile = test.info().outputPath('p-album.jpg');
  const observations: Record<string, unknown> = {};

  const runSync = async (args: string[], stdin?: string) => {
    const child = execFile('node', ['scripts/apple-photos-sync.mjs', ...args], {
      env: {
        ...process.env,
        PHOTOS_IMPORT_SITE_URL: baseURL,
        PHOTOS_IMPORT_TOKEN: TOKEN,
        APPLE_PHOTOS_PYTHON: 'python3',
        PYTHONPATH: FIXTURES,
        PYTHONDONTWRITEBYTECODE: '1',
        PATH: `${join(FIXTURES, 'bin')}:${process.env.PATH}`,
        FAKE_PHOTOS_LIBRARY: libraryPath,
        FAKE_SIPS_LOG: sipsLog,
        APPLE_PHOTOS_SYNC_JOURNAL: journalPath,
      },
    });
    if (stdin !== undefined) {
      child.stdin?.write(stdin);
      child.stdin?.end();
    }
    const result = await new Promise<{ code: number; output: string }>((resolveResult) => {
      let stdout = '';
      let stderr = '';
      child.stdout?.on('data', (chunk) => { stdout += chunk; });
      child.stderr?.on('data', (chunk) => { stderr += chunk; });
      child.on('close', (code) => resolveResult({ code: code ?? 1, output: stdout + stderr }));
    });
    return result;
  };

  const runDedupe = async (args: string[]) => {
    const { stdout, stderr } = await promisify(execFile)('node', ['scripts/dedupe-apple-photos-media.mjs', ...args], {
      env: {
        ...process.env,
        MONGODB_URI: process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e',
      },
    });
    return stdout + stderr;
  };

  try {
    const now = new Date();
    const empty = { schemaVersion: 1, blocks: [] };
    await pages.replaceOne({ _id: 'photos' }, { _id: 'photos', schemaVersion: 1, draftDocument: empty, draftVersion: 1, createdAt: now, updatedAt: now }, { upsert: true });
    await imports.deleteOne({ _id: 'apple-photos' });
    await writeFile(pickFile, JPEG_BYTES);
    await writeFile(albumFile, JPEG_BYTES);
    await writeFile(libraryPath, JSON.stringify({
      folders: [{ title: 'Website', albums: [{ uuid: 'album-tokyo', title: 'Tokyo', photos: ['p-pick', 'p-album'] }] }],
      photos: { 'p-pick': {}, 'p-album': {} },
    }));

    // 1. Upload a pick via --upload-exported --apply: must write <uuid>@<version> and register in server manifest.
    const pickRun = await runSync(
      ['--upload-exported', '--apply'],
      JSON.stringify({ files: [{ sourcePhotoId: 'p-pick', sourceVersion: 'original', path: pickFile }], errors: [] }),
    );
    expect(pickRun.code).toBe(0);
    const journalAfterPick = JSON.parse(await readFile(journalPath, 'utf8')) as Record<string, string>;
    expect(journalAfterPick['p-pick@original']).toBeTruthy();
    expect(journalAfterPick['pick:p-pick']).toBeUndefined();
    const manifestAfterPick = (await imports.findOne({ _id: 'apple-photos' }))?.photos as Array<{ sourcePhotoId: string; sourceVersion: string; mediaAssetId: string }>;
    expect(manifestAfterPick).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourcePhotoId: 'p-pick', sourceVersion: 'original', mediaAssetId: journalAfterPick['p-pick@original'] }),
    ]));
    expect(((await pages.findOne({ _id: 'photos' }))?.draftDocument as { blocks: unknown[] }).blocks).toEqual([]);

    // 2. Run album sync for Website/Tokyo containing both p-pick and p-album: only p-album should upload (1 upload, not 2).
    const albumRun = await runSync(['--apply']);
    expect(albumRun.code).toBe(0);
    expect(albumRun.output).toContain('1 to upload');
    expect(await mediaAssets.countDocuments({ createdAt: { $gte: startedAt } })).toBe(2);

    // 3. Re-running --upload-exported --apply for p-album (uploaded via album sync) should skip uploading (0 new uploads).
    const pickRepeat = await runSync(
      ['--upload-exported', '--apply'],
      JSON.stringify({ files: [{ sourcePhotoId: 'p-album', sourceVersion: 'original', path: albumFile }], errors: [] }),
    );
    expect(pickRepeat.code).toBe(0);
    expect(pickRepeat.output).toContain('0 to upload, 1 already uploaded');
    expect(await mediaAssets.countDocuments({ createdAt: { $gte: startedAt } })).toBe(2);

    // 4. Seed a legacy duplicate media_assets pair (same filename UUID + checksum) and verify dry-run vs --apply dedupe.
    const dupCanonicalId = 'e2e-dedupe-canonical';
    const dupExtraId = 'e2e-dedupe-extra';
    const baseAsset = {
      provider: 'cloudinary',
      resourceType: 'image',
      deliveryType: 'upload',
      version: 1,
      originalFilename: '11111111-2222-3333-4444-555555555555.jpg',
      format: 'jpg',
      width: 1200,
      height: 800,
      bytes: 12345,
      checksum: 'e2e-dedupe-etag-shared',
      status: 'ready',
      tags: [],
      createdAt: now,
      updatedAt: now,
    };
    await mediaAssets.insertMany([
      { ...baseAsset, _id: dupCanonicalId, providerAssetId: 'e2e-dup-1', providerPublicId: 'e2e/dup-1' },
      { ...baseAsset, _id: dupExtraId, providerAssetId: 'e2e-dup-2', providerPublicId: 'e2e/dup-2', createdAt: new Date(now.getTime() + 1000) },
    ]);

    const dryOutput = await runDedupe([]);
    expect(dryOutput).toContain('Dry run');
    expect(dryOutput).toContain(dupExtraId);
    expect(await mediaAssets.countDocuments({ _id: dupExtraId })).toBe(1);

    const applyOutput = await runDedupe(['--apply']);
    expect(applyOutput).toContain('Removed 1 duplicate');
    expect(await mediaAssets.countDocuments({ _id: dupCanonicalId })).toBe(1);
    expect(await mediaAssets.countDocuments({ _id: dupExtraId })).toBe(0);

    observations.pickRun = pickRun.output.trim().split('\n');
    observations.albumRun = albumRun.output.trim().split('\n');
    observations.pickRepeat = pickRepeat.output.trim().split('\n');
    observations.dedupeApply = applyOutput.trim().split('\n');
  } finally {
    await mediaAssets.deleteMany({ _id: { $in: ['e2e-dedupe-canonical', 'e2e-dedupe-extra'] } });
    await mediaAssets.deleteMany({ createdAt: { $gte: startedAt }, providerAssetId: /^e2e-/ });
    if (originalPage) await pages.replaceOne({ _id: 'photos' }, originalPage);
    else await pages.deleteOne({ _id: 'photos' });
    if (originalImports) await imports.replaceOne({ _id: 'apple-photos' }, originalImports);
    else await imports.deleteOne({ _id: 'apple-photos' });
    await mongo.close();
    const path = test.info().outputPath('e2e-fixture-apple-photos-unified-dedupe.json');
    await writeFile(path, JSON.stringify(observations, null, 2));
    await test.info().attach('e2e-fixture-apple-photos-unified-dedupe.json', { path, contentType: 'application/json' });
  }
});
