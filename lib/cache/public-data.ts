import 'server-only';

import { revalidateTag, unstable_cache } from 'next/cache';

import { isE2ETestMode } from '@/lib/e2e/test-mode';

export const PUBLIC_CACHE_TAGS = {
  home: 'public:home',
  journeys: 'public:journeys',
  photos: 'public:photos',
  travel: 'public:travel',
  glass: 'public:glass',
  arts: 'public:arts',
} as const;

export type PublicCacheTag = (typeof PUBLIC_CACHE_TAGS)[keyof typeof PUBLIC_CACHE_TAGS];

export const DEFAULT_PUBLIC_REVALIDATE_SECONDS = 300;

/**
 * Caches a JSON-serializable public read in the Next.js Data Cache with tag
 * invalidation. Bypassed in E2E test mode and Vitest so direct DB fixtures are
 * reflected immediately.
 */
export async function cachedPublicRead<T>(
  keyParts: string[],
  tags: PublicCacheTag[],
  loader: () => Promise<T>,
  revalidateSeconds = DEFAULT_PUBLIC_REVALIDATE_SECONDS,
): Promise<T> {
  if (isE2ETestMode() || process.env.VITEST) {
    return loader();
  }
  const cached = unstable_cache(loader, keyParts, {
    tags,
    revalidate: revalidateSeconds,
  });
  return cached();
}

export function revalidatePublicTags(...tags: PublicCacheTag[]): void {
  if (isE2ETestMode() || process.env.VITEST) return;
  for (const tag of Array.from(new Set(tags))) {
    try {
      revalidateTag(tag);
    } catch {
      // Outside a Next.js request context (e.g. unit tests or scripts).
    }
  }
}
