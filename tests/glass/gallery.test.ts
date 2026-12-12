import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { extractGlassAlbumBlocks, resolveGlassItemMetadata } from '@/lib/glass/gallery';
import type { PhotosPageBlock } from '@/lib/photos/schemas';

describe('extractGlassAlbumBlocks', () => {
  it('returns media blocks from the Glass album in order and stops at the next album', () => {
    const blocks: PhotosPageBlock[] = [
      { id: 's1', type: 'section', title: 'Kyoto' },
      { id: 'm1', type: 'media', mediaAssetId: 'a1', decorative: false, altText: 'Kyoto' },
      { id: 's2', type: 'section', title: '  Glass ' },
      { id: 'm2', type: 'media', mediaAssetId: 'a2', decorative: false, altText: 'Amber vase' },
      { id: 'm3', type: 'media', mediaAssetId: 'a3', decorative: false, altText: 'Blue bowl' },
      { id: 's3', type: 'section', title: 'Tokyo' },
      { id: 'm4', type: 'media', mediaAssetId: 'a4', decorative: false, altText: 'Shibuya' },
    ];

    expect(extractGlassAlbumBlocks(blocks).map((block) => block.mediaAssetId)).toEqual(['a2', 'a3']);
  });

  it('returns an empty list when no Glass album is published', () => {
    const blocks: PhotosPageBlock[] = [
      { id: 's1', type: 'section', title: 'Kyoto' },
      { id: 'm1', type: 'media', mediaAssetId: 'a1', decorative: false, altText: 'Kyoto' },
    ];

    expect(extractGlassAlbumBlocks(blocks)).toEqual([]);
  });
});

describe('resolveGlassItemMetadata', () => {
  const baseAsset = {
    altText: 'Asset alt',
    title: 'Asset title',
    captureDate: '2026-01-15',
    createdAt: new Date('2026-02-01T00:00:00Z'),
  };

  it('honors decorative blocks with empty alt text and prefers block displayDate', () => {
    expect(resolveGlassItemMetadata(baseAsset, 0, {
      decorative: true,
      altText: 'Ignored alt',
      displayDate: '2026-06-10',
    })).toEqual({
      alt: '',
      group: 'June 2026',
    });
  });

  it('falls back to asset metadata when no block override is provided', () => {
    expect(resolveGlassItemMetadata(baseAsset, 0)).toEqual({
      alt: 'Asset alt',
      group: 'January 2026',
    });
  });
});
