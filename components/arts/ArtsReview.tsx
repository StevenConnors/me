'use client';

import Image from 'next/image';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import type { AdminReviewArtwork } from '@/lib/arts/presentation';
import type { ArtistAuthorPatch, ArtworkAuthorPatch } from '@/lib/arts/schemas';
import styles from './arts-review.module.css';

type ReviewStatus = 'draft' | 'published' | 'rejected';
type UpdateResult = { error?: string };
type ReviewPhoto = AdminReviewArtwork['photos'][number];
type ReviewEvidence = AdminReviewArtwork['evidence'];
type ReviewEvidenceSource = ReviewEvidence['sources'][number];
type ReviewArtist = NonNullable<AdminReviewArtwork['artist']>;

const tabs: { status: ReviewStatus; label: string }[] = [
  { status: 'draft', label: 'Drafts' },
  { status: 'published', label: 'Published' },
  { status: 'rejected', label: 'Rejected' },
];

export function ArtsReview() {
  const [status, setStatus] = useState<ReviewStatus>('draft');
  const [artworks, setArtworks] = useState<AdminReviewArtwork[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadArtworks = useCallback(async (nextStatus: ReviewStatus) => {
    setError(null);
    try {
      const response = await fetch(`/api/admin/arts/artworks?status=${nextStatus}`, { cache: 'no-store' });
      if (!response.ok) throw new Error('The Arts review queue could not be loaded.');
      const payload: unknown = await response.json();
      if (!isReviewResponse(payload)) throw new Error('The Arts review queue returned invalid data.');
      setArtworks(payload.artworks);
    } catch (loadError) {
      setArtworks([]);
      setError(loadError instanceof Error ? loadError.message : 'The Arts review queue could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadArtworks('draft');
  }, [loadArtworks]);

  const patchArtwork = useCallback(async (
    id: string,
    patch: ArtworkAuthorPatch,
  ): Promise<UpdateResult> => {
    try {
      const response = await fetch(`/api/admin/arts/artworks/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!response.ok) return { error: await responseError(response) };
      await loadArtworks(status);
      return {};
    } catch {
      return { error: 'Unable to save this artwork right now.' };
    }
  }, [loadArtworks, status]);

  const patchArtist = useCallback(async (
    slug: string,
    patch: ArtistAuthorPatch,
  ): Promise<UpdateResult> => {
    try {
      const response = await fetch(`/api/admin/arts/artists/${encodeURIComponent(slug)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!response.ok) return { error: await responseError(response) };
      await loadArtworks(status);
      return {};
    } catch {
      return { error: 'Unable to save this artist right now.' };
    }
  }, [loadArtworks, status]);

  return (
    <section className={styles.workspace}>
      <p className={styles.eyebrow}>Collection</p>
      <h1 className={styles.title}>Arts review</h1>
      <p className={styles.lede}>Compare each submission with its evidence before it becomes public.</p>
      <nav aria-label="Artwork status" className={styles.tabs}>
        {tabs.map((tab) => (
          <button
            aria-pressed={tab.status === status}
            className={styles.tab}
            key={tab.status}
            onClick={() => {
              setStatus(tab.status);
              void loadArtworks(tab.status);
            }}
            type="button"
          >
            {tab.label}
          </button>
        ))}
      </nav>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {loading ? <p className={styles.empty}>Loading the review queue…</p> : null}
      {!loading && !error && !artworks.length ? (
        <p className={styles.empty}>{emptyMessage(status)}</p>
      ) : null}
      <div className={styles.reviewList}>
        {artworks.map((artwork) => (
          <ReviewCard
            artwork={artwork}
            key={artwork._id}
            onSaveArtwork={patchArtwork}
            onSaveArtist={patchArtist}
          />
        ))}
      </div>
    </section>
  );
}

function ReviewCard({
  artwork,
  onSaveArtwork,
  onSaveArtist,
}: {
  artwork: AdminReviewArtwork;
  onSaveArtwork: (id: string, patch: ArtworkAuthorPatch) => Promise<UpdateResult>;
  onSaveArtist: (slug: string, patch: ArtistAuthorPatch) => Promise<UpdateResult>;
}) {
  const [title, setTitle] = useState(artwork.title);
  const [year, setYear] = useState(artwork.year ?? '');
  const [medium, setMedium] = useState(artwork.medium ?? '');
  const [dimensions, setDimensions] = useState(artwork.dimensions ?? '');
  const [venueName, setVenueName] = useState(artwork.venue?.name ?? '');
  const [venueCity, setVenueCity] = useState(artwork.venue?.city ?? '');
  const [venueCountry, setVenueCountry] = useState(artwork.venue?.country ?? '');
  const [exhibitionTitle, setExhibitionTitle] = useState(artwork.exhibition?.title ?? '');
  const [exhibitionUrl, setExhibitionUrl] = useState(artwork.exhibition?.url ?? '');
  const [viewedOn, setViewedOn] = useState(artwork.viewedOn ?? '');
  const [labelText, setLabelText] = useState(artwork.labelText ?? '');
  const [wallTextExcerpt, setWallTextExcerpt] = useState(artwork.wallTextExcerpt ?? '');
  const [summary, setSummary] = useState(artwork.summary ?? '');
  const [personalNote, setPersonalNote] = useState(artwork.personalNote ?? '');
  const [artistName, setArtistName] = useState(artwork.artist?.name ?? '');
  const [artistSortName, setArtistSortName] = useState(artwork.artist?.sortName ?? '');
  const [artistBio, setArtistBio] = useState(artwork.artist?.bio ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const isUnverified = artwork.evidence.tier === 'unverified';

  useEffect(() => {
    setTitle(artwork.title);
    setYear(artwork.year ?? '');
    setMedium(artwork.medium ?? '');
    setDimensions(artwork.dimensions ?? '');
    setVenueName(artwork.venue?.name ?? '');
    setVenueCity(artwork.venue?.city ?? '');
    setVenueCountry(artwork.venue?.country ?? '');
    setExhibitionTitle(artwork.exhibition?.title ?? '');
    setExhibitionUrl(artwork.exhibition?.url ?? '');
    setViewedOn(artwork.viewedOn ?? '');
    setLabelText(artwork.labelText ?? '');
    setWallTextExcerpt(artwork.wallTextExcerpt ?? '');
    setSummary(artwork.summary ?? '');
    setPersonalNote(artwork.personalNote ?? '');
  }, [
    artwork._id,
    artwork.title,
    artwork.year,
    artwork.medium,
    artwork.dimensions,
    artwork.venue?.name,
    artwork.venue?.city,
    artwork.venue?.country,
    artwork.exhibition?.title,
    artwork.exhibition?.url,
    artwork.viewedOn,
    artwork.labelText,
    artwork.wallTextExcerpt,
    artwork.summary,
    artwork.personalNote,
  ]);

  useEffect(() => {
    setArtistName(artwork.artist?.name ?? '');
    setArtistSortName(artwork.artist?.sortName ?? '');
    setArtistBio(artwork.artist?.bio ?? '');
  }, [artwork.artist?._id, artwork.artist?.name, artwork.artist?.sortName, artwork.artist?.bio]);

  async function saveArtwork(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    const result = await onSaveArtwork(artwork._id, {
      title,
      year: year.trim() || null,
      medium: medium.trim() || null,
      dimensions: dimensions.trim() || null,
      venue: venueName.trim()
        ? {
            name: venueName.trim(),
            ...(venueCity.trim() ? { city: venueCity.trim() } : {}),
            ...(venueCountry.trim() ? { country: venueCountry.trim() } : {}),
          }
        : null,
      exhibition: exhibitionTitle.trim()
        ? {
            ...artwork.exhibition,
            title: exhibitionTitle.trim(),
            ...(exhibitionUrl.trim() ? { url: exhibitionUrl.trim() } : { url: undefined }),
          }
        : null,
      viewedOn: viewedOn || null,
      labelText: labelText.trim() || null,
      wallTextExcerpt: wallTextExcerpt.trim() || null,
      summary: summary.trim() || null,
      personalNote: personalNote.trim() || null,
    });
    setMessage(result.error ?? 'Artwork saved.');
    setBusy(false);
  }

  async function saveArtist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!artwork.artist) return;
    setBusy(true);
    setMessage('');
    const result = await onSaveArtist(artwork.artist._id, {
      name: artistName,
      sortName: artistSortName,
      bio: artistBio.trim() || null,
    });
    setMessage(result.error ?? 'Artist saved.');
    setBusy(false);
  }

  async function changeStatus(nextStatus: 'published' | 'rejected') {
    setBusy(true);
    setMessage('');
    const result = await onSaveArtwork(artwork._id, { status: nextStatus });
    setMessage(result.error ?? (nextStatus === 'published' ? 'Artwork published.' : 'Artwork rejected.'));
    setBusy(false);
  }

  return (
    <article aria-label={artwork.title} className={styles.reviewCard}>
      <header className={styles.cardHeading}>
        <div>
          <span className={styles.tier} data-tier={artwork.evidence.tier}>{artwork.evidence.tier}</span>
          <h2>{artwork.title}</h2>
          <p>{artwork.artist?.name ?? artwork.artistSlug}</p>
        </div>
        <span className={styles.status}>{artwork.status}</span>
      </header>
      <section aria-label="Evidence" className={styles.evidence}>
        <section aria-label="Artwork and reference images" className={styles.evidenceGrid}>
          {artwork.photos.map((photo) => (
            <figure className={styles.evidencePhoto} key={`${photo.mediaAssetId}-${photo.role}`}>
              <Image
                alt={`${photo.role.replace('-', ' ')} photo`}
                height={photo.height}
                src={photo.imageUrl}
                unoptimized
                width={photo.width}
              />
              <figcaption>{photo.role.replace('-', ' ')}</figcaption>
            </figure>
          ))}
          {artwork.evidence.sources.flatMap((source) => source.referenceImageUrl ? [
            <figure className={styles.evidencePhoto} key={source.referenceImageUrl}>
              <a href={source.referenceImageUrl} rel="noopener noreferrer" target="_blank">
                <Image
                  alt={`Reference image for ${artwork.title}`}
                  height={900}
                  src={source.referenceImageUrl}
                  unoptimized
                  width={1200}
                />
              </a>
              <figcaption>Reference image</figcaption>
            </figure>,
          ] : [])}
        </section>
        <ul className={styles.sourceList}>
          {artwork.evidence.sources.map((source) => (
            <li key={source.url}>
              <a href={source.url} rel="noopener noreferrer" target="_blank">{source.title}<span aria-hidden="true"> ↗</span></a>
              <span>{source.kind}</span>
            </li>
          ))}
        </ul>
        {artwork.evidence.notes ? <p className={styles.evidenceNotes}>{artwork.evidence.notes}</p> : null}
        {artwork.labelText ? <p className={styles.labelText}><strong>Verbatim label</strong>{artwork.labelText}</p> : null}
        {artwork.wallTextExcerpt ? <p className={styles.labelText}><strong>Wall text</strong>{artwork.wallTextExcerpt}</p> : null}
      </section>

      {artwork.status === 'draft' ? (
        <div aria-label="Review actions" className={styles.actions} role="group">
          <div className={styles.publishAction}>
            <button
              aria-describedby={isUnverified ? `${artwork._id}-publish-hint` : undefined}
              className={styles.publishButton}
              disabled={busy || isUnverified}
              onClick={() => void changeStatus('published')}
              type="button"
            >
              Publish
            </button>
            {isUnverified ? (
              <p className={styles.publishHint} id={`${artwork._id}-publish-hint`}>
                Add a label photo or verified source before publishing
              </p>
            ) : null}
          </div>
          <button className={styles.rejectButton} disabled={busy} onClick={() => void changeStatus('rejected')} type="button">
            Reject
          </button>
        </div>
      ) : null}

      <details className={styles.editDetails}>
        <summary>Edit details</summary>
        <form className={styles.editForm} onSubmit={saveArtwork}>
          <div className={styles.fieldGrid}>
            <label className={styles.field}>
              <span>Artwork title</span>
              <input onChange={(event) => setTitle(event.target.value)} required value={title} />
            </label>
            <label className={styles.field}>
              <span>Year</span>
              <input onChange={(event) => setYear(event.target.value)} value={year} />
            </label>
            <label className={styles.field}>
              <span>Medium</span>
              <input onChange={(event) => setMedium(event.target.value)} value={medium} />
            </label>
            <label className={styles.field}>
              <span>Dimensions</span>
              <input onChange={(event) => setDimensions(event.target.value)} value={dimensions} />
            </label>
            <label className={styles.field}>
              <span>Venue name</span>
              <input onChange={(event) => setVenueName(event.target.value)} value={venueName} />
            </label>
            <label className={styles.field}>
              <span>Venue city</span>
              <input onChange={(event) => setVenueCity(event.target.value)} value={venueCity} />
            </label>
            <label className={styles.field}>
              <span>Venue country</span>
              <input onChange={(event) => setVenueCountry(event.target.value)} value={venueCountry} />
            </label>
            <label className={styles.field}>
              <span>Exhibition</span>
              <input onChange={(event) => setExhibitionTitle(event.target.value)} value={exhibitionTitle} />
            </label>
            <label className={styles.field}>
              <span>Exhibition URL</span>
              <input onChange={(event) => setExhibitionUrl(event.target.value)} value={exhibitionUrl} />
            </label>
            <label className={styles.field}>
              <span>Date viewed</span>
              <input onChange={(event) => setViewedOn(event.target.value)} type="date" value={viewedOn} />
            </label>
            <label className={styles.field}>
              <span>Label text</span>
              <textarea onChange={(event) => setLabelText(event.target.value)} value={labelText} />
            </label>
            <label className={styles.field}>
              <span>Wall text excerpt</span>
              <textarea onChange={(event) => setWallTextExcerpt(event.target.value)} value={wallTextExcerpt} />
            </label>
            <label className={styles.field}>
              <span>Summary</span>
              <textarea onChange={(event) => setSummary(event.target.value)} value={summary} />
            </label>
            <label className={styles.field}>
              <span>Personal note</span>
              <textarea onChange={(event) => setPersonalNote(event.target.value)} value={personalNote} />
            </label>
          </div>
          <button className={styles.secondaryButton} disabled={busy} type="submit">Save artwork</button>
        </form>

        {artwork.artist ? (
          <form className={styles.artistForm} onSubmit={saveArtist}>
            <h3>Artist information</h3>
            <div className={styles.fieldGrid}>
              <label className={styles.field}>
                <span>Artist name</span>
                <input onChange={(event) => setArtistName(event.target.value)} required value={artistName} />
              </label>
              <label className={styles.field}>
                <span>Artist sort name</span>
                <input onChange={(event) => setArtistSortName(event.target.value)} required value={artistSortName} />
              </label>
              <label className={styles.field}>
                <span>Artist biography</span>
                <textarea onChange={(event) => setArtistBio(event.target.value)} value={artistBio} />
              </label>
            </div>
            <button className={styles.secondaryButton} disabled={busy} type="submit">Save artist</button>
          </form>
        ) : null}

        {message ? <p className={styles.feedback} role="status">{message}</p> : null}
      </details>
    </article>
  );
}

function emptyMessage(status: ReviewStatus): string {
  if (status === 'published') return 'No published artworks yet.';
  if (status === 'rejected') return 'No rejected artworks.';
  return 'The draft queue is clear.';
}

async function responseError(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => undefined);
  if (isRecord(body) && isRecord(body.error) && typeof body.error.message === 'string') {
    return body.error.message;
  }
  return 'The update could not be saved.';
}

function isReviewResponse(value: unknown): value is { artworks: AdminReviewArtwork[] } {
  return isRecord(value)
    && Array.isArray(value.artworks)
    && value.artworks.every(isReviewArtwork);
}

function isReviewArtwork(value: unknown): value is AdminReviewArtwork {
  if (
    !isRecord(value)
    || typeof value._id !== 'string'
    || typeof value.slug !== 'string'
    || typeof value.artistSlug !== 'string'
    || typeof value.title !== 'string'
    || !isReviewStatus(value.status)
    || !Array.isArray(value.photos)
    || !value.photos.every(isReviewPhoto)
    || !isReviewEvidence(value.evidence)
    || !(value.artist === null || isReviewArtist(value.artist))
  ) return false;

  return ['year', 'medium', 'dimensions', 'viewedOn', 'labelText', 'wallTextExcerpt', 'summary', 'personalNote']
    .every((key) => optionalString(value, key))
    && (value.venue === undefined || isReviewVenue(value.venue))
    && (value.exhibition === undefined || isReviewExhibition(value.exhibition));
}

function isReviewPhoto(value: unknown): value is ReviewPhoto {
  return isRecord(value)
    && typeof value.mediaAssetId === 'string'
    && isPhotoRole(value.role)
    && typeof value.imageUrl === 'string'
    && typeof value.width === 'number'
    && Number.isFinite(value.width)
    && value.width > 0
    && typeof value.height === 'number'
    && Number.isFinite(value.height)
    && value.height > 0;
}

function isReviewEvidence(value: unknown): value is ReviewEvidence {
  return isRecord(value)
    && isEvidenceTier(value.tier)
    && Array.isArray(value.sources)
    && value.sources.every(isReviewEvidenceSource)
    && optionalString(value, 'notes');
}

function isReviewEvidenceSource(value: unknown): value is ReviewEvidenceSource {
  return isRecord(value)
    && typeof value.url === 'string'
    && typeof value.title === 'string'
    && isEvidenceKind(value.kind)
    && optionalString(value, 'referenceImageUrl');
}

function isReviewArtist(value: unknown): value is ReviewArtist {
  return isRecord(value)
    && typeof value._id === 'string'
    && typeof value.name === 'string'
    && typeof value.sortName === 'string'
    && optionalString(value, 'bio')
    && optionalString(value, 'nationality')
    && optionalNumber(value, 'birthYear')
    && optionalNumber(value, 'deathYear');
}

function isReviewVenue(value: unknown): boolean {
  return isRecord(value)
    && typeof value.name === 'string'
    && optionalString(value, 'city')
    && optionalString(value, 'country');
}

function isReviewExhibition(value: unknown): boolean {
  return isRecord(value)
    && typeof value.title === 'string'
    && optionalString(value, 'startDate')
    && optionalString(value, 'endDate')
    && optionalString(value, 'url');
}

function optionalString(value: Record<string, unknown>, key: string): boolean {
  return value[key] === undefined || typeof value[key] === 'string';
}

function optionalNumber(value: Record<string, unknown>, key: string): boolean {
  return value[key] === undefined || typeof value[key] === 'number';
}

function isReviewStatus(value: unknown): value is ReviewStatus {
  return value === 'draft' || value === 'published' || value === 'rejected';
}

function isPhotoRole(value: unknown): value is ReviewPhoto['role'] {
  return value === 'primary' || value === 'detail' || value === 'label' || value === 'wall-text';
}

function isEvidenceTier(value: unknown): value is ReviewEvidence['tier'] {
  return value === 'label' || value === 'visual-match' || value === 'unverified';
}

function isEvidenceKind(value: unknown): value is ReviewEvidenceSource['kind'] {
  return value === 'museum' || value === 'gallery' || value === 'artist' || value === 'press' || value === 'other';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
