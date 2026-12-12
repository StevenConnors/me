import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { extractGlassAlbumBlocks } from '@/lib/glass/gallery';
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
