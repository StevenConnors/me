import type {
  PhotosAlbumRole,
  PhotosMediaBlock,
  PhotosPageDocument,
  PhotosSectionBlock,
} from '@/lib/photos/schemas';

export type EditorMediaSeed = {
  id: string;
  caption?: string;
  altText?: string;
  captureDate?: string;
};

function copy(document: PhotosPageDocument, blocks: PhotosPageDocument['blocks']): PhotosPageDocument {
  return { ...document, blocks };
}

function indexOfBlock(document: PhotosPageDocument, blockId: string | null): number {
  return blockId ? document.blocks.findIndex((block) => block.id === blockId) : -1;
}

/** Deterministic insertion: selected media before it; selected section after its group; else end. */
export function insertionIndex(document: PhotosPageDocument, activeBlockId: string | null): number {
  const activeIndex = indexOfBlock(document, activeBlockId);
  if (activeIndex < 0) return document.blocks.length;
  if (document.blocks[activeIndex].type === 'media') return activeIndex;
  let index = activeIndex + 1;
  while (index < document.blocks.length && document.blocks[index].type === 'media') index += 1;
  return index;
}

export function insertSection(
  document: PhotosPageDocument,
  activeBlockId: string | null,
  block: PhotosSectionBlock,
): PhotosPageDocument {
  const index = insertionIndex(document, activeBlockId);
  return copy(document, [...document.blocks.slice(0, index), block, ...document.blocks.slice(index)]);
}

/** Return the mediaAssetIds already in the album run where insertionIndex() lands. */
export function albumMediaIdsAtInsertion(document: PhotosPageDocument, activeBlockId: string | null): Set<string> {
  const index = insertionIndex(document, activeBlockId);
  let start = index;
  while (start > 0 && document.blocks[start - 1].type === 'media') start -= 1;
  let end = index;
  while (end < document.blocks.length && document.blocks[end].type === 'media') end += 1;
  const ids = new Set<string>();
  for (let i = start; i < end; i += 1) {
    const block = document.blocks[i];
    if (block.type === 'media') ids.add(block.mediaAssetId);
  }
  return ids;
}

function buildMediaBlocks(media: EditorMediaSeed[], createBlockId: () => string, skipIds: Set<string>): PhotosMediaBlock[] {
  const seen = new Set(skipIds);
  const blocks: PhotosMediaBlock[] = [];
  for (const asset of media) {
    if (seen.has(asset.id)) continue;
    seen.add(asset.id);
    const altText = asset.altText?.trim();
    const caption = asset.caption?.trim();
    blocks.push({
      id: createBlockId(),
      type: 'media',
      mediaAssetId: asset.id,
      decorative: !altText,
      ...(caption ? { caption } : {}),
      ...(altText ? { altText } : {}),
      ...(asset.captureDate ? { displayDate: asset.captureDate } : {}),
    });
  }
  return blocks;
}

/** Add selected media to a new album at the end, or append them into an existing album (skipping same-album duplicates). */
export function addMediaToAlbum(
  document: PhotosPageDocument,
  target: { albumBlockId: string } | { newAlbumTitle: string },
  media: EditorMediaSeed[],
  createBlockId: () => string,
): { document: PhotosPageDocument; focusBlockId: string | null } {
  if ('newAlbumTitle' in target) {
    const title = target.newAlbumTitle.trim();
    const section: PhotosSectionBlock = {
      id: createBlockId(),
      type: 'section',
      ...(title ? { title } : {}),
    };
    const blocks = buildMediaBlocks(media, createBlockId, new Set());
    return {
      document: copy(document, [...document.blocks, section, ...blocks]),
      focusBlockId: section.id,
    };
  }
  const albumIndex = indexOfBlock(document, target.albumBlockId);
  if (albumIndex < 0 || document.blocks[albumIndex].type !== 'section') {
    return { document, focusBlockId: null };
  }
  const existingInAlbum = new Set<string>();
  let end = albumIndex + 1;
  while (end < document.blocks.length && document.blocks[end].type === 'media') {
    const block = document.blocks[end];
    if (block.type === 'media') existingInAlbum.add(block.mediaAssetId);
    end += 1;
  }
  const blocks = buildMediaBlocks(media, createBlockId, existingInAlbum);
  if (!blocks.length) return { document, focusBlockId: target.albumBlockId };
  return {
    document: copy(document, [...document.blocks.slice(0, end), ...blocks, ...document.blocks.slice(end)]),
    focusBlockId: blocks[0].id,
  };
}

export function insertMedia(
  document: PhotosPageDocument,
  activeBlockId: string | null,
  media: EditorMediaSeed[],
  createBlockId: () => string,
): PhotosPageDocument {
  const index = insertionIndex(document, activeBlockId);
  const existingInAlbum = albumMediaIdsAtInsertion(document, activeBlockId);
  const blocks = buildMediaBlocks(media, createBlockId, existingInAlbum);
  if (!blocks.length) return document;
  return copy(document, [...document.blocks.slice(0, index), ...blocks, ...document.blocks.slice(index)]);
}

export function updateMediaBlock(
  document: PhotosPageDocument,
  blockId: string,
  patch: Partial<Omit<PhotosMediaBlock, 'id' | 'type' | 'mediaAssetId'>>,
): PhotosPageDocument {
  return copy(document, document.blocks.map((block) => block.type === 'media' && block.id === blockId
    ? { ...block, ...patch }
    : block,
  ));
}

/** An album is the run of media between section blocks; it keeps at most one cover. */
export function setAlbumRole(
  document: PhotosPageDocument,
  blockId: string,
  albumRole: PhotosAlbumRole | undefined,
): PhotosPageDocument {
  const index = indexOfBlock(document, blockId);
  if (index < 0 || document.blocks[index].type !== 'media') return document;
  let start = index;
  while (start > 0 && document.blocks[start - 1].type === 'media') start -= 1;
  let end = index;
  while (end + 1 < document.blocks.length && document.blocks[end + 1].type === 'media') end += 1;
  return copy(document, document.blocks.map((block, position) => {
    if (block.type !== 'media') return block;
    if (block.id === blockId) {
      const { albumRole: _previous, ...rest } = block;
      return albumRole ? { ...rest, albumRole } : rest;
    }
    if (albumRole === 'cover' && position >= start && position <= end && block.albumRole === 'cover') {
      const { albumRole: _previous, ...rest } = block;
      return rest;
    }
    return block;
  }));
}

export function updateSectionBlock(
  document: PhotosPageDocument,
  blockId: string,
  patch: Partial<Omit<PhotosSectionBlock, 'id' | 'type'>>,
): PhotosPageDocument {
  return copy(document, document.blocks.map((block) => block.type === 'section' && block.id === blockId
    ? { ...block, ...patch }
    : block,
  ));
}

export function removeMediaBlocks(document: PhotosPageDocument, blockIds: Iterable<string>): PhotosPageDocument {
  const removed = new Set(blockIds);
  return copy(document, document.blocks.filter((block) => !removed.has(block.id)));
}

/**
 * Keep at most one placement per mediaAssetId and at most one cover within each
 * album run. When `movedIds` is provided, existing blocks already in the
 * destination album win over incoming moved blocks so moves never erase
 * destination edits or overwrite the destination album's chosen cover.
 */
function dedupeAlbumRuns(
  blocks: PhotosPageDocument['blocks'],
  movedIds: Set<string> = new Set(),
): PhotosPageDocument['blocks'] {
  const next: PhotosPageDocument['blocks'] = [];
  let runStart = 0;

  const flushRun = (runEnd: number) => {
    const run = blocks.slice(runStart, runEnd);
    const existingMediaIds = new Set<string>();
    let existingHasCover = false;
    for (const block of run) {
      if (block.type !== 'media' || movedIds.has(block.id)) continue;
      existingMediaIds.add(block.mediaAssetId);
      if (block.albumRole === 'cover') existingHasCover = true;
    }
    const seen = new Set<string>();
    let hasCover = false;
    for (const block of run) {
      if (block.type !== 'media') continue;
      if (movedIds.has(block.id) && existingMediaIds.has(block.mediaAssetId)) continue;
      if (seen.has(block.mediaAssetId)) continue;
      seen.add(block.mediaAssetId);
      if (block.albumRole === 'cover') {
        const dropCover = (movedIds.has(block.id) && existingHasCover) || hasCover;
        if (dropCover) {
          const { albumRole: _drop, ...rest } = block;
          next.push(rest);
          continue;
        }
        hasCover = true;
      }
      next.push(block);
    }
  };

  for (let i = 0; i < blocks.length; i += 1) {
    if (blocks[i].type === 'section') {
      flushRun(i);
      next.push(blocks[i]);
      runStart = i + 1;
    }
  }
  flushRun(blocks.length);
  return next;
}

/** Removing a section only removes the break, merging its following media into the previous run. */
export function removeSection(document: PhotosPageDocument, sectionId: string): PhotosPageDocument {
  return copy(document, dedupeAlbumRuns(document.blocks.filter((block) => block.id !== sectionId)));
}

export function moveMedia(document: PhotosPageDocument, blockId: string, direction: 'before' | 'after'): PhotosPageDocument {
  const from = indexOfBlock(document, blockId);
  if (from < 0 || document.blocks[from].type !== 'media') return document;
  const to = direction === 'before' ? from - 1 : from + 1;
  if (to < 0 || to >= document.blocks.length) return document;
  const blocks = [...document.blocks];
  const [block] = blocks.splice(from, 1);
  blocks.splice(to, 0, block);
  return copy(document, dedupeAlbumRuns(blocks, new Set([blockId])));
}

/** Move one media block relative to any other block, including a section boundary. */
export function moveMediaTo(
  document: PhotosPageDocument,
  blockId: string,
  targetBlockId: string,
  position: 'before' | 'after',
): PhotosPageDocument {
  const from = indexOfBlock(document, blockId);
  const target = indexOfBlock(document, targetBlockId);
  if (from < 0 || target < 0 || blockId === targetBlockId || document.blocks[from].type !== 'media') return document;

  const blocks = [...document.blocks];
  const [block] = blocks.splice(from, 1);
  const targetAfterRemoval = blocks.findIndex((candidate) => candidate.id === targetBlockId);
  blocks.splice(targetAfterRemoval + (position === 'after' ? 1 : 0), 0, block);
  return copy(document, dedupeAlbumRuns(blocks, new Set([blockId])));
}

/** Move a media selection as one ordered group relative to any block. */
export function moveMediaBlocksTo(
  document: PhotosPageDocument,
  blockIds: Iterable<string>,
  targetBlockId: string,
  position: 'before' | 'after',
): PhotosPageDocument {
  const selected = new Set(blockIds);
  if (!selected.size || selected.has(targetBlockId)) return document;

  const moving = document.blocks.filter(
    (block): block is PhotosMediaBlock => block.type === 'media' && selected.has(block.id),
  );
  if (!moving.length) return document;

  const blocks = document.blocks.filter((block) => !selected.has(block.id));
  const target = blocks.findIndex((block) => block.id === targetBlockId);
  if (target < 0) return document;
  blocks.splice(target + (position === 'after' ? 1 : 0), 0, ...moving);
  return copy(document, dedupeAlbumRuns(blocks, selected));
}

function groupRanges(document: PhotosPageDocument): Array<{ sectionId?: string; start: number; end: number }> {
  const starts = document.blocks.flatMap((block, index) => block.type === 'section' ? [index] : []);
  const ranges: Array<{ sectionId?: string; start: number; end: number }> = [];
  if (!starts.length || starts[0] > 0) ranges.push({ start: 0, end: starts[0] ?? document.blocks.length });
  starts.forEach((start, index) => {
    const section = document.blocks[start] as PhotosSectionBlock;
    ranges.push({ sectionId: section.id, start, end: starts[index + 1] ?? document.blocks.length });
  });
  return ranges;
}

/** Move an entire section and all following media as one group. */
export function moveSectionGroup(
  document: PhotosPageDocument,
  sectionId: string,
  direction: 'before' | 'after',
): PhotosPageDocument {
  const groups = groupRanges(document);
  const groupIndex = groups.findIndex((group) => group.sectionId === sectionId);
  const swapWith = direction === 'before' ? groupIndex - 1 : groupIndex + 1;
  if (groupIndex < 0 || swapWith < 0 || swapWith >= groups.length) return document;

  const reordered = [...groups];
  [reordered[groupIndex], reordered[swapWith]] = [reordered[swapWith], reordered[groupIndex]];
  return copy(document, reordered.flatMap((group) => document.blocks.slice(group.start, group.end)));
}
