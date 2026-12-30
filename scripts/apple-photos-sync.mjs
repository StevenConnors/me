#!/usr/bin/env node

/**
 * Syncs a Photos.app folder on this Mac into the site's Photos page draft.
 * Each album becomes a section; favorites in it become its photos. New and
 * edited photos are exported as JPEGs capped at 4096px and uploaded to the
 * media library. The draft is never published.
 *
 * Usage:
 *   npm run photos:apple-sync                          # report only
 *   npm run photos:apple-sync -- --apply               # upload and update the draft
 *   npm run photos:apple-sync -- --folder Trips --all  # another folder, every photo
 *   python3 scripts/apple-photos/export_folder.py export --out /tmp/picks --uuid ... \
 *     | node scripts/apple-photos-sync.mjs --upload-exported --apply
 *
 * Environment (.env.local): PHOTOS_IMPORT_SITE_URL, PHOTOS_IMPORT_TOKEN,
 * optional APPLE_PHOTOS_PYTHON (a Python with osxphotos installed).
 */

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { loadEnvironment, requiredEnvironment } from './lib/cloudinary-images.mjs';

const EXPORTER = resolve(dirname(fileURLToPath(import.meta.url)), 'apple-photos/export_folder.py');
const MAX_EDGE = 4096;
const MAX_ALBUMS = 100;
const MAX_PHOTOS = 500;

const sourceKey = ({ sourcePhotoId, sourceVersion }) => `${sourcePhotoId}@${sourceVersion}`;

/**
 * Media already uploaded for each source photo version. The server manifest
 * wins; the local journal covers uploads whose sync never reached the server.
 */
export function knownMedia(manifest, journal) {
  const known = new Map(Object.entries(journal));
  for (const photo of manifest.photos) known.set(sourceKey(photo), photo.mediaAssetId);
  return known;
}

/** Photos to export and upload: new or edited since the last sync, once each. */
export function planUploads(albums, known) {
  const pending = new Map();
  for (const album of albums) {
    for (const photo of album.photos) {
      const key = sourceKey(photo);
      if (!known.has(key) && !pending.has(photo.sourcePhotoId)) pending.set(photo.sourcePhotoId, photo);
    }
  }
  return Array.from(pending.values());
}

/**
 * The folder as the sync endpoint expects it. An edited photo whose new
 * version failed to upload is sent at its last synced version, so its block
 * and the author's edits to it stay in the draft until the next run.
 *
 * @param {{ photos: Array<{ sourcePhotoId: string, sourceVersion: string, mediaAssetId: string }> }} [manifest]
 */
export function buildSyncRequest(albums, known, manifest = { photos: [] }) {
  const synced = new Map(manifest.photos.map((photo) => [photo.sourcePhotoId, photo]));
  return {
    albums: albums.map((album) => ({
      sourceAlbumId: album.sourceAlbumId,
      title: album.title,
      photos: album.photos.flatMap((photo) => {
        if (known.has(sourceKey(photo))) return [{ ...photo, mediaAssetId: known.get(sourceKey(photo)) }];
        const previous = synced.get(photo.sourcePhotoId);
        return previous ? [{ ...photo, sourceVersion: previous.sourceVersion, mediaAssetId: previous.mediaAssetId }] : [];
      }),
    })),
  };
}

/** The Photos page limits, checked before any upload so a too-large folder uploads nothing. */
export function assertWithinLimits(albums) {
  if (albums.length > MAX_ALBUMS) throw new Error(`The folder has ${albums.length} albums; the Photos page holds at most ${MAX_ALBUMS} albums.`);
  const placements = albums.reduce((total, album) => total + new Set(album.photos.map((photo) => photo.sourcePhotoId)).size, 0);
  if (placements > MAX_PHOTOS) {
    throw new Error(`The folder has ${placements} photos across albums; the Photos page holds at most ${MAX_PHOTOS} photos.`);
  }
}

/** The import token can change the Photos draft, so it only travels over HTTPS or to this machine. */
export function assertSecureSiteUrl(siteUrl) {
  const url = new URL(siteUrl);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('PHOTOS_IMPORT_SITE_URL must use https:// (http:// is only allowed for localhost).');
  }
}

/** Parse the JSON printed by `export_folder.py export` on stdin. */
export function parseExportedPayload(raw) {
  const payload = JSON.parse(raw);
  if (!payload || !Array.isArray(payload.files)) {
    throw new Error('Expected export_folder.py export JSON with a "files" array on stdin.');
  }
  const files = payload.files.map((entry) => {
    if (!entry || typeof entry.sourcePhotoId !== 'string' || typeof entry.path !== 'string') {
      throw new Error('Each exported entry must have string sourcePhotoId and path fields.');
    }
    const sourceVersion = typeof entry.sourceVersion === 'string' && entry.sourceVersion.trim()
      ? entry.sourceVersion.trim()
      : 'original';
    const { latitude, longitude } = entry.location ?? {};
    const location = Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : undefined;
    return { sourcePhotoId: entry.sourcePhotoId, sourceVersion, path: entry.path, ...(location ? { location } : {}) };
  });
  const errors = Array.isArray(payload.errors) ? payload.errors : [];
  return { files, errors };
}

function parseArguments(argv) {
  const folderIndex = argv.indexOf('--folder');
  return {
    apply: argv.includes('--apply'),
    includeAll: argv.includes('--all'),
    uploadExported: argv.includes('--upload-exported'),
    folder: folderIndex === -1 ? 'Website' : argv[folderIndex + 1],
  };
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function runExporter(args) {
  const python = process.env.APPLE_PHOTOS_PYTHON?.trim() || 'python3';
  const { stdout } = await promisify(execFile)(python, [EXPORTER, ...args], { maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(stdout);
}

function createApi(siteUrl, token) {
  return async function api(path, init = {}) {
    const response = await fetch(new URL(path, siteUrl), {
      ...init,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init.headers },
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const error = new Error(`${path}: ${payload?.error?.message ?? response.statusText}`);
      error.code = payload?.error?.code;
      error.details = payload?.error?.details;
      throw error;
    }
    return payload;
  };
}

async function uploadJpeg(api, path, location) {
  const bytes = await readFile(path);
  const filename = basename(path);
  const idempotencyKey = crypto.randomUUID().replace(/-/g, '');
  const { authorization } = await api('/api/admin/media/upload-authorizations', {
    method: 'POST',
    body: JSON.stringify({ filename, mimeType: 'image/jpeg', bytes: bytes.length, idempotencyKey, resourceType: 'image' }),
  });
  const form = new FormData();
  for (const [key, value] of Object.entries(authorization.parameters)) form.append(key, String(value));
  form.append('file', new Blob([bytes], { type: 'image/jpeg' }), filename);
  const uploaded = await fetch(authorization.uploadUrl, { method: 'POST', body: form });
  const result = await uploaded.json();
  if (!uploaded.ok) throw new Error(`Cloudinary rejected ${filename}: ${result?.error?.message ?? uploaded.statusText}`);
  const { media } = await api('/api/admin/media/finalize', {
    method: 'POST',
    body: JSON.stringify({
      idempotencyKey,
      result: {
        providerAssetId: result.asset_id,
        providerPublicId: result.public_id,
        resourceType: result.resource_type,
        deliveryType: result.type || 'upload',
        version: Number(result.version),
        originalFilename: result.original_filename || filename,
        format: result.format,
        width: result.width,
        height: result.height,
        bytes: result.bytes,
        ...(result.etag ? { checksum: result.etag } : {}),
        tags: Array.isArray(result.tags) ? result.tags : String(result.tags ?? '').split(',').filter(Boolean),
        signature: result.signature,
      },
      ...(location ? { captureLocation: location } : {}),
    }),
  });
  return media._id;
}

const journalPath = () => process.env.APPLE_PHOTOS_SYNC_JOURNAL?.trim() || join(homedir(), '.cache', 'apple-photos-sync', 'uploads.json');

async function readJournal() {
  try {
    return JSON.parse(await readFile(journalPath(), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

async function writeJournal(journal) {
  await mkdir(dirname(journalPath()), { recursive: true });
  await writeFile(journalPath(), JSON.stringify(journal, null, 2));
}

/** Filter exported picks against shared <uuid>@<version> keys (manifest + journal) and legacy pick:<uuid> entries. */
export function planExportedUploads(files, known, legacyJournal = {}) {
  const knownMap = known instanceof Map ? known : new Map(Object.entries(known));
  const pending = [];
  const skipped = [];
  const seen = new Set();
  for (const file of files) {
    const normalized = { ...file, sourceVersion: file.sourceVersion || 'original' };
    const key = sourceKey(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    const legacyKey = `pick:${normalized.sourcePhotoId}`;
    const existing = knownMap.get(key)
      ?? (normalized.sourceVersion === 'original' ? (knownMap.get(legacyKey) ?? legacyJournal[legacyKey]) : undefined);
    if (existing) skipped.push({ ...normalized, mediaAssetId: existing });
    else pending.push(normalized);
  }
  return { pending, skipped };
}

async function uploadExportedFromStdin(api, apply) {
  const [{ files, errors }, manifest, journal] = await Promise.all([
    Promise.resolve(parseExportedPayload(await readStdin())),
    api('/api/admin/imports/apple-photos'),
    readJournal(),
  ]);
  const known = knownMedia(manifest, journal);
  const manifestKeys = new Set(manifest.photos.map((photo) => sourceKey(photo)));
  const { pending, skipped } = planExportedUploads(files, known, journal);
  for (const { sourcePhotoId, message } of errors) console.error(`Skipped ${sourcePhotoId}: ${message}`);
  for (const { sourcePhotoId, mediaAssetId } of skipped) console.log(`Already uploaded ${sourcePhotoId} -> ${mediaAssetId}`);
  console.log(`Exported picks: ${pending.length} to upload, ${skipped.length} already uploaded, ${errors.length} export error(s)`);
  if (!apply) {
    console.log('Report only. Re-run with --apply to upload these picks to the Cloudinary media library.');
    return;
  }

  let failed = errors.length;
  const toRegister = skipped
    .filter((file) => !manifestKeys.has(sourceKey(file)))
    .map(({ sourcePhotoId, sourceVersion, mediaAssetId }) => ({ sourcePhotoId, sourceVersion, mediaAssetId }));

  for (const file of pending) {
    try {
      const mediaAssetId = await uploadJpeg(api, file.path, file.location);
      const key = sourceKey(file);
      journal[key] = mediaAssetId;
      if (file.sourceVersion === 'original') delete journal[`pick:${file.sourcePhotoId}`];
      await writeJournal(journal);
      toRegister.push({ sourcePhotoId: file.sourcePhotoId, sourceVersion: file.sourceVersion, mediaAssetId });
      console.log(`Uploaded ${file.sourcePhotoId} -> ${mediaAssetId} (${Math.round((await stat(file.path)).size / 1024)} KB)`);
    } catch (error) {
      failed += 1;
      console.error(`Upload failed for ${file.sourcePhotoId}: ${error.message}`);
    }
  }
  if (toRegister.length) {
    await api('/api/admin/imports/apple-photos', {
      method: 'PATCH',
      body: JSON.stringify({ photos: toRegister }),
    });
  }
  if (failed) {
    console.error(`${failed} photo(s) failed to upload.`);
    process.exitCode = 1;
  }
}

async function main() {
  loadEnvironment();
  const options = parseArguments(process.argv.slice(2));
  const siteUrl = requiredEnvironment('PHOTOS_IMPORT_SITE_URL');
  assertSecureSiteUrl(siteUrl);
  const api = createApi(siteUrl, requiredEnvironment('PHOTOS_IMPORT_TOKEN'));

  if (options.uploadExported) {
    await uploadExportedFromStdin(api, options.apply);
    return;
  }

  const [{ albums }, manifest, journal] = await Promise.all([
    runExporter(['list', '--folder', options.folder, ...(options.includeAll ? ['--all'] : [])]),
    api('/api/admin/imports/apple-photos'),
    readJournal(),
  ]);
  assertWithinLimits(albums);
  const known = knownMedia(manifest, journal);
  const uploads = planUploads(albums, known);
  const photoCount = albums.reduce((total, album) => total + album.photos.length, 0);
  console.log(`"${options.folder}": ${albums.length} albums, ${photoCount} photos, ${uploads.length} to upload`);
  if (!options.apply) {
    console.log('Report only. Re-run with --apply to upload and update the Photos draft.');
    return;
  }

  let failed = 0;
  if (uploads.length) {
    const out = await mkdtemp(join(tmpdir(), 'apple-photos-sync-'));
    try {
      const exported = await runExporter([
        'export', '--out', out, '--max-edge', String(MAX_EDGE),
        ...uploads.flatMap((photo) => ['--uuid', photo.sourcePhotoId]),
      ]);
      for (const { sourcePhotoId, message } of exported.errors) console.error(`Skipped ${sourcePhotoId}: ${message}`);
      failed += exported.errors.length;
      const versions = new Map(uploads.map((photo) => [photo.sourcePhotoId, photo]));
      for (const file of exported.files) {
        try {
          const mediaAssetId = await uploadJpeg(api, file.path, file.location);
          const key = sourceKey(versions.get(file.sourcePhotoId));
          known.set(key, mediaAssetId);
          journal[key] = mediaAssetId;
          await writeJournal(journal);
          console.log(`Uploaded ${file.sourcePhotoId} (${Math.round((await stat(file.path)).size / 1024)} KB)`);
        } catch (error) {
          failed += 1;
          console.error(`Upload failed for ${file.sourcePhotoId}: ${error.message}`);
        }
      }
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }

  try {
    const result = await api('/api/admin/imports/apple-photos', {
      method: 'POST',
      body: JSON.stringify(buildSyncRequest(albums, known, manifest)),
    });
    console.log(result.draftChanged
      ? `Photos draft updated: ${result.photosAdded} added, ${result.photosUpdated} replaced, ${result.photosRemoved} removed. Review and publish in /admin/photos.`
      : 'Photos draft already matches the folder.');
    if (result.duplicatePhotoIds.length) console.log(`${result.duplicatePhotoIds.length} duplicate photo entries inside an album were skipped.`);
  } catch (error) {
    if (error.code === 'APPLE_PHOTOS_MEDIA_UNAVAILABLE') {
      const gone = new Set(error.details?.mediaAssetIds ?? []);
      for (const [key, mediaAssetId] of Object.entries(journal)) if (gone.has(mediaAssetId)) delete journal[key];
      await writeJournal(journal);
      throw new Error(`${gone.size} uploaded photos are no longer in the media library. Run the sync again to re-upload them.`);
    }
    throw error;
  }
  if (failed) {
    console.error(`${failed} photos were not uploaded; run the sync again to retry them.`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
