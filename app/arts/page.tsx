import type { Metadata } from 'next';

import { ArtsGallery } from '@/components/arts/ArtsGallery';
import { PUBLIC_CACHE_TAGS, cachedPublicRead } from '@/lib/cache/public-data';
import { loadPublicArts } from '@/lib/arts/gallery';
import type { PublicArtsArtist } from '@/lib/arts/presentation';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Arts' };

export default async function ArtsPage() {
  let artists: PublicArtsArtist[] = [];
  let unavailable = false;
  try {
    artists = await cachedPublicRead(
      ['public-arts-gallery'],
      [PUBLIC_CACHE_TAGS.arts],
      () => loadPublicArts(),
    );
  } catch {
    console.error('Unable to render the Arts collection');
    unavailable = true;
  }

  return <ArtsGallery artists={artists} unavailable={unavailable} />;
}
