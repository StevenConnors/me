import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { ArtsArtworkDetail } from '@/components/arts/ArtsGallery';
import { HeldPlacesFooter, HeldPlacesHeader } from '@/components/held-places/HeldPlaces';
import { PUBLIC_CACHE_TAGS, cachedPublicRead } from '@/lib/cache/public-data';
import { findPublicArtwork, loadPublicArts } from '@/lib/arts/gallery';
import styles from '@/components/held-places/held-places.module.css';
import type { PublicArtsArtist } from '@/lib/arts/presentation';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Artwork — Arts' };

type ArtsArtworkPageProps = {
  params: Promise<{ slug: string }>;
};

export default async function ArtsArtworkPage({ params }: ArtsArtworkPageProps) {
  let artists: PublicArtsArtist[];
  try {
    artists = await cachedPublicRead(
      ['public-arts-gallery'],
      [PUBLIC_CACHE_TAGS.arts],
      () => loadPublicArts(),
    );
  } catch {
    console.error('Unable to load the Arts artwork');
    return (
      <main className={styles.paper}>
        <HeldPlacesHeader current="arts" />
        <section className={styles.indexEmpty}>
          <h1>Arts is temporarily unavailable.</h1>
          <p>Please try again shortly.</p>
        </section>
        <HeldPlacesFooter />
      </main>
    );
  }

  const { slug } = await params;
  const result = findPublicArtwork(artists, slug);
  if (!result) notFound();

  return (
    <ArtsArtworkDetail
      artist={{ name: result.artist.name }}
      artwork={result.artwork}
    />
  );
}
