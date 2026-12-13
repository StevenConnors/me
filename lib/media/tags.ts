/** Tags written by upload sessions and the MDX journey migration, not by the author. */
export function isBookkeepingTag(tag: string): boolean {
  return tag.startsWith('upload-session-') || tag === 'legacy-story';
}

export function splitBookkeepingTags(tags: string[]): { authorTags: string[]; bookkeepingTags: string[] } {
  const authorTags: string[] = [];
  const bookkeepingTags: string[] = [];
  for (const tag of tags) {
    if (isBookkeepingTag(tag)) bookkeepingTags.push(tag);
    else authorTags.push(tag);
  }
  return { authorTags, bookkeepingTags };
}

export function mergeWithBookkeepingTags(rawInput: string, bookkeepingTags: string[]): string[] {
  const authorTags = rawInput
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
  return Array.from(new Set([...authorTags, ...bookkeepingTags]));
}
