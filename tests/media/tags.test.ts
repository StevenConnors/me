import { describe, expect, it } from 'vitest';

import { isBookkeepingTag, mergeWithBookkeepingTags, splitBookkeepingTags } from '@/lib/media/tags';

describe('media bookkeeping tags', () => {
  it('identifies upload-session and legacy-story tags as bookkeeping', () => {
    expect(isBookkeepingTag('upload-session-abc123')).toBe(true);
    expect(isBookkeepingTag('legacy-story')).toBe(true);
    expect(isBookkeepingTag('glass')).toBe(false);
  });

  it('splits author tags from bookkeeping tags and preserves bookkeeping tags on merge', () => {
    const { authorTags, bookkeepingTags } = splitBookkeepingTags([
      'upload-session-123',
      'glass',
      'legacy-story',
      'kyoto',
    ]);
    expect(authorTags).toEqual(['glass', 'kyoto']);
    expect(bookkeepingTags).toEqual(['upload-session-123', 'legacy-story']);

    expect(mergeWithBookkeepingTags('glass, studio, glass', bookkeepingTags)).toEqual([
      'glass',
      'studio',
      'upload-session-123',
      'legacy-story',
    ]);
  });
});
