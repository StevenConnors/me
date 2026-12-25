import type { Metadata } from 'next';

import { HeldPlacesFooter, HeldPlacesHeader } from '@/components/held-places/HeldPlaces';
import { MediaGrid, type GalleryMediaItem } from '@/components/MediaGrid';
import styles from '@/components/held-places/held-places.module.css';
import { cachedPublicRead, PUBLIC_CACHE_TAGS } from '@/lib/cache/public-data';
import { loadGlassGallery } from '@/lib/glass/gallery';

import { TumblerWalkthrough } from './TumblerWalkthrough';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Glass' };

export default async function GlassPage() {
  let glass: GalleryMediaItem[] = [];
  let unavailable = false;
  try {
    glass = await cachedPublicRead(['public-glass-gallery'], [PUBLIC_CACHE_TAGS.glass], () => loadGlassGallery());
  } catch {
    console.error('Unable to render the Glass collection');
    unavailable = true;
  }

  return (
    <main className={styles.paper}>
      <HeldPlacesHeader current="glass" />
      {unavailable ? (
        <section className={styles.indexEmpty}><h1>Glass is temporarily unavailable.</h1><p>Please try again shortly.</p></section>
      ) : glass.length ? (
        <MediaGrid intro="A running log of glass work, grouped by month." items={glass} portrait title="Glass" />
      ) : (
        <section className={styles.indexEmpty}><h1>Glass is being prepared.</h1><p>Photos will appear here once they are added to the Glass album.</p></section>
      )}
      <TumblerWalkthrough />
      <HeldPlacesFooter />
    </main>
  );
}
