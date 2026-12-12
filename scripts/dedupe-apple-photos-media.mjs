#!/usr/bin/env node

/**
 * Find and optionally deduplicate duplicate `media_assets` created when the
 * same Apple Photos source photo was uploaded via both `--upload-exported`
 * (`pick:<uuid>`) and album sync (`<uuid>@<version>`).
 *
 * Dry-run by default. Pass `--apply` to rewrite references and delete duplicate
 * `media_assets` documents in MongoDB (Cloudinary assets are left intact and
 * logged so they can be cleaned up separately if desired).
 *
 * Usage:
 *   node scripts/dedupe-apple-photos-media.mjs [--journal path/to/uploads.json]
 *   node scripts/dedupe-apple-photos-media.mjs --apply [--journal path/to/uploads.json]
 */

import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

import { MongoClient } from 'mongodb';

import { loadEnvironment, requiredEnvironment } from './lib/cloudinary-images.mjs';

const UUID_FILENAME_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpe?g$/i;

function parseArguments(argv) {
  const journalIndex = argv.indexOf('--journal');
  return {
    apply: argv.includes('--apply'),
    journalPath: journalIndex === -1 ? null : argv[journalIndex + 1],
  };
}

/**
 * Group ready image media assets that represent the same uploaded Apple Photos
 * export (matching journal pick+album pairs, or matching UUID filename + checksum).
 */
export function planMediaDeduplication({ assets, referencedIds = new Set(), journal = {} }) {
  const byId = new Map(assets.map((asset) => [asset._id, asset]));
  const groups = new Map();

  const link = (key, id) => {
    if (!byId.has(id)) return;
    const set = groups.get(key) ?? new Set();
    set.add(id);
    groups.set(key, set);
  };

  const contentFingerprint = (asset) => (
    asset.checksum
      ? `etag:${asset.checksum}`
      : `size:${asset.bytes}:${asset.width}x${asset.height}`
  );

  // Signal 1: local upload journal has both pick:<uuid> and <uuid>@<version> for identical content.
  for (const [key, mediaAssetId] of Object.entries(journal)) {
    if (typeof mediaAssetId !== 'string') continue;
    const asset = byId.get(mediaAssetId);
    if (!asset) continue;
    const fp = contentFingerprint(asset);
    if (key.startsWith('pick:')) link(`uuid:${key.slice(5)}:${fp}`, mediaAssetId);
    else if (key.includes('@')) link(`uuid:${key.slice(0, key.indexOf('@'))}:${fp}`, mediaAssetId);
  }

  // Signal 2: identical Apple Photos UUID filename + checksum (or bytes + dimensions).
  for (const asset of assets) {
    if (asset.status !== 'ready' || asset.resourceType !== 'image') continue;
    if (typeof asset.originalFilename !== 'string' || !UUID_FILENAME_PATTERN.test(asset.originalFilename)) continue;
    const base = asset.originalFilename.toLowerCase();
    link(`file:${base}:${contentFingerprint(asset)}`, asset._id);
  }

  // Merge overlapping groups (union-find via adjacency).
  const parent = new Map();
  const find = (id) => {
    let root = id;
    while (parent.get(root) && parent.get(root) !== root) root = parent.get(root);
    return root;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  for (const ids of groups.values()) {
    const list = Array.from(ids);
    if (list.length < 2) continue;
    for (const id of list) {
      if (!parent.has(id)) parent.set(id, id);
      union(list[0], id);
    }
  }

  const merged = new Map();
  for (const id of parent.keys()) {
    const root = find(id);
    const bucket = merged.get(root) ?? [];
    bucket.push(byId.get(id));
    merged.set(root, bucket);
  }

  const merges = [];
  for (const bucket of merged.values()) {
    if (bucket.length < 2) continue;
    bucket.sort((a, b) => {
      const refDiff = Number(referencedIds.has(b._id)) - Number(referencedIds.has(a._id));
      if (refDiff !== 0) return refDiff;
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      if (timeA !== timeB) return timeA - timeB;
      return a._id.localeCompare(b._id);
    });
    const [canonical, ...duplicates] = bucket;
    merges.push({
      canonicalId: canonical._id,
      originalFilename: canonical.originalFilename,
      duplicateIds: duplicates.map((asset) => asset._id),
      duplicatePublicIds: duplicates.map((asset) => asset.providerPublicId),
    });
  }

  return merges;
}

function rewritePhotosBlocks(blocks, replacements) {
  if (!Array.isArray(blocks)) return { blocks, changed: false };
  let changed = false;
  let seenInAlbum = new Set();
  const next = [];
  for (const block of blocks) {
    if (block.type === 'section') {
      seenInAlbum = new Set();
      next.push(block);
      continue;
    }
    const targetId = replacements.get(block.mediaAssetId) ?? block.mediaAssetId;
    if (targetId !== block.mediaAssetId) changed = true;
    if (seenInAlbum.has(targetId)) {
      changed = true;
      continue;
    }
    seenInAlbum.add(targetId);
    next.push(targetId === block.mediaAssetId ? block : { ...block, mediaAssetId: targetId });
  }
  return { blocks: next, changed };
}

async function main() {
  loadEnvironment();
  const { apply, journalPath } = parseArguments(process.argv.slice(2));
  const mongoUri = requiredEnvironment('MONGODB_URI');
  let journal = {};
  if (journalPath) {
    journal = JSON.parse(await readFile(journalPath, 'utf8'));
  }

  const client = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 10_000 });
  await client.connect();
  try {
    const db = client.db();
    const mediaAssets = db.collection('media_assets');
    const photosPages = db.collection('photos_pages');
    const imports = db.collection('apple_photos_imports');
    const collections = db.collection('media_collections');

    const [assets, page, importState, mediaCollections, journeys, revisions] = await Promise.all([
      mediaAssets.find({ status: 'ready', resourceType: 'image' }).toArray(),
      photosPages.findOne({ _id: 'photos' }),
      imports.findOne({ _id: 'apple-photos' }),
      collections.find({}).toArray(),
      db.collection('journeys').find({}).toArray(),
      db.collection('journey_revisions').find({}).toArray(),
    ]);

    const journeyText = JSON.stringify([journeys, revisions]);
    const referencedIds = new Set();
    for (const doc of [page?.draftDocument, page?.publishedDocument]) {
      for (const block of doc?.blocks ?? []) {
        if (block.type === 'media' && block.mediaAssetId) referencedIds.add(block.mediaAssetId);
      }
    }
    for (const photo of importState?.photos ?? []) {
      if (photo.mediaAssetId) referencedIds.add(photo.mediaAssetId);
    }

    const merges = planMediaDeduplication({ assets, referencedIds, journal }).map((merge) => ({
      ...merge,
      duplicateIds: merge.duplicateIds.filter((id) => !journeyText.includes(id)),
    })).filter((merge) => merge.duplicateIds.length > 0);
    const totalDuplicates = merges.reduce((sum, merge) => sum + merge.duplicateIds.length, 0);
    if (!merges.length) {
      console.log('No duplicate Apple Photos media_assets found.');
      return;
    }

    for (const merge of merges) {
      console.log(`${merge.originalFilename}: keep ${merge.canonicalId}, duplicate(s): ${merge.duplicateIds.join(', ')}`);
    }

    if (!apply) {
      console.log(`Dry run: found ${totalDuplicates} duplicate media_assets across ${merges.length} group(s). Re-run with --apply to deduplicate.`);
      return;
    }

    const replacements = new Map();
    const duplicateIds = [];
    for (const merge of merges) {
      for (const duplicateId of merge.duplicateIds) {
        replacements.set(duplicateId, merge.canonicalId);
        duplicateIds.push(duplicateId);
      }
    }

    if (page) {
      const draft = rewritePhotosBlocks(page.draftDocument?.blocks, replacements);
      const published = page.publishedDocument ? rewritePhotosBlocks(page.publishedDocument.blocks, replacements) : { blocks: undefined, changed: false };
      if (draft.changed || published.changed) {
        const update = { updatedAt: new Date() };
        if (draft.changed) update['draftDocument.blocks'] = draft.blocks;
        if (published.changed) update['publishedDocument.blocks'] = published.blocks;
        await photosPages.updateOne({ _id: 'photos' }, { $set: update });
      }
    }

    if (importState?.photos?.length) {
      let importChanged = false;
      const nextPhotos = importState.photos.map((photo) => {
        const targetId = replacements.get(photo.mediaAssetId);
        if (!targetId) return photo;
        importChanged = true;
        return { ...photo, mediaAssetId: targetId };
      });
      if (importChanged) {
        await imports.updateOne({ _id: 'apple-photos' }, { $set: { photos: nextPhotos, updatedAt: new Date() } });
      }
    }

    for (const collection of mediaCollections) {
      if (!Array.isArray(collection.mediaAssetIds)) continue;
      let changed = false;
      const seen = new Set();
      const nextIds = [];
      for (const id of collection.mediaAssetIds) {
        const targetId = replacements.get(id) ?? id;
        if (targetId !== id) changed = true;
        if (!seen.has(targetId)) {
          seen.add(targetId);
          nextIds.push(targetId);
        } else {
          changed = true;
        }
      }
      if (changed) {
        await collections.updateOne({ _id: collection._id }, { $set: { mediaAssetIds: nextIds, updatedAt: new Date() } });
      }
    }

    const deleted = await mediaAssets.deleteMany({ _id: { $in: duplicateIds } });
    console.log(`Removed ${deleted.deletedCount} duplicate media_assets document(s) across ${merges.length} group(s).`);
  } finally {
    await client.close();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
