import Image from 'next/image';
import Link from 'next/link';

import type { PublicArtsArtist, PublicArtwork } from '@/lib/arts/presentation';
import { HeldPlacesFooter, HeldPlacesHeader } from '@/components/held-places/HeldPlaces';
import styles from './arts-public.module.css';

export function ArtsGallery({ artists, unavailable = false }: { artists: PublicArtsArtist[]; unavailable?: boolean }) {
  return (
    <main className={`${styles.paper} ${styles.galleryPage}`}>
      <HeldPlacesHeader current="arts" />
      <header className={styles.galleryIntro}>
        <p className={styles.kicker}>Collection</p>
        <h1>Arts</h1>
        <p>Works encountered in museums and galleries, held with the records that identify them.</p>
      </header>
      {artists.length ? (
        <div className={styles.artistGroups}>
          {artists.map((artist) => (
            <section aria-labelledby={`artist-${artist._id}`} className={styles.artistGroup} key={artist._id}>
              <header className={styles.artistHeading}>
                <div>
                  <p className={styles.kicker}>{artist.birthYear || artist.deathYear
                    ? `${artist.birthYear ?? '—'}–${artist.deathYear ?? 'present'}`
                    : artist.nationality ?? 'Artist'}</p>
                  <h2 id={`artist-${artist._id}`}>{artist.name}</h2>
                  {artist.bio ? <p className={styles.artistBio}>{artist.bio}</p> : null}
                </div>
                <span aria-label={`${artist.artworks.length} works`}>
                  {String(artist.artworks.length).padStart(2, '0')}
                </span>
              </header>
              <div className={styles.artworkGrid}>
                {artist.artworks.map((artwork) => (
                  <ArtworkCard artwork={artwork} key={artwork.slug} />
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <section className={styles.emptyState}>
          <h2>{unavailable ? 'Arts is temporarily unavailable.' : 'Works are being prepared.'}</h2>
          <p>{unavailable ? 'Please try again shortly.' : 'Verified artworks will appear here after review.'}</p>
        </section>
      )}
      <HeldPlacesFooter />
    </main>
  );
}

export function ArtsArtworkDetail({
  artist,
  artwork,
}: {
  artist: Pick<PublicArtsArtist, 'name'>;
  artwork: PublicArtwork;
}) {
  return (
    <main className={`${styles.paper} ${styles.detailPage}`}>
      <HeldPlacesHeader current="arts" />
      <article>
        <header className={styles.detailHeading}>
          <Link className={styles.backLink} href="/arts">← Arts collection</Link>
          <p className={styles.kicker}>{artist.name}</p>
          <h1>{artwork.title}</h1>
          <p className={styles.detailMeta}>{artworkMetadata(artwork)}</p>
        </header>
        <div className={styles.detailPhotos}>
          {artwork.photos.map((photo, index) => (
            <figure className={styles.detailPhoto} key={`${photo.mediaAssetId}-${photo.role}`}>
              <Image
                alt={`${artwork.title} — ${photo.role.replace('-', ' ')} photo`}
                height={photo.height}
                src={photo.imageUrl}
                unoptimized
                width={photo.width}
                priority={index === 0}
                sizes="(max-width: 700px) 100vw, 70vw"
              />
              <figcaption>{photo.role.replace('-', ' ')}</figcaption>
            </figure>
          ))}
        </div>
        <div className={styles.detailCopy}>
          {artwork.venue || artwork.exhibition ? (
            <section aria-labelledby="art-context">
              <h2 id="art-context">Place and exhibition</h2>
              <p>
                {artwork.venue ? [
                  artwork.venue.name,
                  artwork.venue.city,
                  artwork.venue.country,
                ].filter((value): value is string => Boolean(value)).join(' · ') : null}
                {artwork.venue && artwork.exhibition ? ' · ' : null}
                {artwork.exhibition?.url ? (
                  <a className={styles.sourceLink} href={artwork.exhibition.url} rel="noopener noreferrer" target="_blank">
                    {artwork.exhibition.title}
                  </a>
                ) : artwork.exhibition?.title}
              </p>
            </section>
          ) : null}
          {artwork.labelText ? (
            <section aria-labelledby="art-label">
              <h2 id="art-label">Label</h2>
              <p className={styles.verbatim}>{artwork.labelText}</p>
            </section>
          ) : null}
          {artwork.wallTextExcerpt ? (
            <section aria-labelledby="wall-text">
              <h2 id="wall-text">Wall text</h2>
              <p className={styles.verbatim}>{artwork.wallTextExcerpt}</p>
            </section>
          ) : null}
          {artwork.summary ? (
            <section aria-labelledby="art-summary">
              <h2 id="art-summary">About this work</h2>
              <p>{artwork.summary}</p>
            </section>
          ) : null}
          {artwork.personalNote ? (
            <section aria-labelledby="personal-note">
              <h2 id="personal-note">A note</h2>
              <p>{artwork.personalNote}</p>
            </section>
          ) : null}
          {artwork.sources.length ? (
            <section aria-labelledby="art-sources">
              <h2 id="art-sources">Sources</h2>
              <ul className={styles.sourceList}>
                {artwork.sources.map((source) => (
                  <li key={source.url}>
                    <a className={styles.sourceLink} href={source.url} rel="noopener noreferrer" target="_blank">
                      {source.title}<span aria-hidden="true"> ↗</span>
                      <span className={styles.visuallyHidden}> (opens in a new tab)</span>
                    </a>
                    {source.referenceImageUrl ? (
                      <a className={styles.referenceLink} href={source.referenceImageUrl} rel="noopener noreferrer" target="_blank">
                        View reference image
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </article>
      <HeldPlacesFooter />
    </main>
  );
}

function ArtworkCard({ artwork }: { artwork: PublicArtwork }) {
  const primary = artwork.photos.find((photo) => photo.role === 'primary');
  if (!primary) return null;

  return (
    <article className={styles.artworkCard}>
      <Link aria-label={artwork.title} className={styles.artworkLink} href={`/arts/${artwork.slug}`} passHref>
        <Image
          alt={artwork.title}
          height={primary.height}
          src={primary.imageUrl}
          unoptimized
          width={primary.width}
          sizes="(max-width: 700px) 100vw, (max-width: 1100px) 50vw, 33vw"
        />
        <span className={styles.artworkTitle}>{artwork.title}</span>
      </Link>
      <p className={styles.artworkMeta}>{artworkMetadata(artwork)}</p>
      {artwork.venue ? (
        <p className={styles.artworkVenue}>
          {artwork.venue.name}
          {artwork.venue.city ? ` · ${artwork.venue.city}` : ''}
          {artwork.venue.country ? ` · ${artwork.venue.country}` : ''}
        </p>
      ) : null}
    </article>
  );
}

function artworkMetadata(artwork: PublicArtwork): string {
  return [
    artwork.year,
    artwork.medium,
    artwork.dimensions,
    artwork.exhibition?.title,
    artwork.viewedOn ? viewedMonth(artwork.viewedOn) : undefined,
  ].filter((value): value is string => Boolean(value)).join(' · ');
}

function viewedMonth(value: string): string {
  return new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${value}T00:00:00.000Z`));
}
