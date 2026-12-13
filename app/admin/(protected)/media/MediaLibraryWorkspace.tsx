'use client';

import Image from 'next/image';
import React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { MediaMetadataForm } from './MediaMetadataForm';
import { MediaUploadPanel } from './MediaUploadPanel';
import styles from './media-library.module.css';

const assetSchema = z.object({
  _id: z.string(),
  title: z.string().optional(),
  originalFilename: z.string(),
  previewUrl: z.string().optional(),
  resourceType: z.enum(['image', 'video']),
  width: z.number(),
  height: z.number(),
  format: z.string(),
  status: z.string(),
  captureDate: z.string().optional(),
  altText: z.string().optional(),
  caption: z.string().optional(),
  tags: z.array(z.string()).default([]),
});

const mediaPageResponseSchema = z.object({
  media: z.array(assetSchema),
  nextCursor: z.string().nullable().optional(),
  total: z.number().optional(),
});

const importVideosResponseSchema = z.object({
  imported: z.number(),
  examined: z.number(),
  nextCursor: z.string().nullable().optional(),
});

const errorPayloadSchema = z.object({
  error: z.object({ message: z.string().optional() }).optional(),
});

type Asset = z.infer<typeof assetSchema>;
type PlacementFilter = 'all' | 'unplaced';

function errorMessage(payload: unknown, fallback: string) {
  const parsed = errorPayloadSchema.safeParse(payload);
  return parsed.success && parsed.data.error?.message ? parsed.data.error.message : fallback;
}

export function MediaLibraryWorkspace() {
  const [items, setItems] = useState<Asset[]>([]);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [placement, setPlacement] = useState<PlacementFilter>('all');
  const [cursor, setCursor] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [importing, setImporting] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const loadingMoreRef = useRef(false);

  const load = useCallback(async (next: string | null, append: boolean, signal?: AbortSignal) => {
    if (append && loadingMoreRef.current) return;
    if (append) loadingMoreRef.current = true;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ paged: 'true', limit: '24' });
      if (search.trim()) params.set('q', search.trim());
      if (kind) params.set('resourceType', kind);
      if (placement === 'unplaced') params.set('unplaced', 'true');
      if (next) params.set('cursor', next);
      const response = await fetch(`/api/admin/media?${params}`, { signal });
      const raw: unknown = await response.json();
      if (!response.ok) throw new Error(errorMessage(raw, 'Unable to load media'));
      if (signal?.aborted) return;
      const parsed = mediaPageResponseSchema.parse(raw);
      setItems((current) => append
        ? [...current, ...parsed.media.filter((asset) => !current.some((known) => known._id === asset._id))]
        : parsed.media);
      setCursor(parsed.nextCursor ?? null);
      setTotal(typeof parsed.total === 'number' ? parsed.total : null);
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) {
        setError(cause instanceof Error ? cause.message : 'Unable to load media');
      }
    } finally {
      if (append) loadingMoreRef.current = false;
      if (!signal?.aborted) setLoading(false);
    }
  }, [search, kind, placement]);

  useEffect(() => {
    const controller = new AbortController();
    void load(null, false, controller.signal);
    return () => controller.abort();
  }, [load, refresh]);

  useEffect(() => {
    if (!cursor || !sentinelRef.current || typeof IntersectionObserver === 'undefined' || error) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void load(cursor, true);
    }, { rootMargin: '600px 0px' });
    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [cursor, error, load]);

  async function importCloudinaryVideos() {
    setImporting(true); setError(''); setNotice('');
    let nextCursor: string | null = null;
    let imported = 0;
    let examined = 0;
    const seen = new Set<string>();
    try {
      do {
        const response = await fetch('/api/admin/media/import-cloudinary-videos', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(nextCursor ? { cursor: nextCursor } : {}),
        });
        const raw: unknown = await response.json();
        if (!response.ok) throw new Error(errorMessage(raw, 'Unable to import Cloudinary videos'));
        const payload = importVideosResponseSchema.parse(raw);
        imported += payload.imported;
        examined += payload.examined;
        nextCursor = payload.nextCursor ?? null;
        if (nextCursor && seen.has(nextCursor)) throw new Error('Cloudinary returned a repeated page');
        if (nextCursor) seen.add(nextCursor);
        setNotice(`Cloudinary videos: ${imported} imported from ${examined} checked…`);
      } while (nextCursor);
      setNotice(`Cloudinary videos: ${imported} imported from ${examined} checked.`);
      setRefresh((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to import Cloudinary videos');
    } finally { setImporting(false); }
  }

  return <div className={styles.workspace}>
    <MediaUploadPanel onUploaded={() => { setSearch(''); setQuery(''); setKind(''); setPlacement('all'); setRefresh((value) => value + 1); }} />
    <section className={styles.collections} aria-label="Cloudinary imports">
      <h2>Already in Cloudinary?</h2>
      <p>Register existing uploaded videos so they can be chosen for journeys. Existing library details are preserved.</p>
      <button disabled={importing} onClick={() => void importCloudinaryVideos()} type="button">{importing ? 'Importing videos…' : 'Import Cloudinary videos'}</button>
    </section>
    <section aria-label="Media library" className={styles.library} id="media-library">
      <header className={styles.header}>
        <div><h2>Library</h2><p>{total === null ? 'Loading media…' : `${total} ${total === 1 ? 'asset' : 'assets'} in this view`}</p></div>
        <form role="search" onSubmit={(event) => { event.preventDefault(); setSearch(query); }}>
          <input aria-label="Search media" onChange={(event) => setQuery(event.target.value)} placeholder="Filename, title, caption, or tag" type="search" value={query} />
          <button type="submit">Search</button>
        </form>
      </header>
      <div className={styles.filters}>
        <label>Filter by type<select onChange={(event) => setKind(event.target.value)} value={kind}><option value="">Images and videos</option><option value="image">Images</option><option value="video">Videos</option></select></label>
        <label>Filter by placement<select aria-label="Filter by placement" onChange={(event) => setPlacement(event.target.value === 'unplaced' ? 'unplaced' : 'all')} value={placement}><option value="all">All assets</option><option value="unplaced">Unplaced only</option></select></label>
      </div>
      {notice ? <p className={styles.success} role="status">{notice}</p> : null}
      {error ? <p className={styles.error} role="alert">{error} <button onClick={() => setRefresh((value) => value + 1)} type="button">Retry</button></p> : null}
      <div className={styles.grid}>{items.map((asset) => <article aria-label={asset.originalFilename} className={styles.card} key={asset._id}>
        <div className={styles.image}>{asset.previewUrl ? <Image alt="" fill sizes="(max-width: 700px) 90vw, 260px" src={asset.previewUrl} unoptimized /> : <span>No preview</span>}</div>
        <div className={styles.cardBody}>
          <strong>{asset.title || asset.originalFilename}</strong>
          <small>{asset.width} × {asset.height} · {asset.format.toUpperCase()} · {asset.status}</small>
          <details className={styles.details}><summary>Edit details</summary><MediaMetadataForm media={{ id: asset._id, title: asset.title, caption: asset.caption, altText: asset.altText, captureDate: asset.captureDate, tags: asset.tags }} /></details>
        </div>
      </article>)}</div>
      {!items.length && !loading && !error ? <p className={styles.empty}>No matching media. Upload media or change your filters.</p> : null}
      {cursor ? <div className={styles.more} ref={sentinelRef}>
        {loading ? <span role="status">Loading more media…</span> : null}
        {error ? <button onClick={() => void load(cursor, true)} type="button">Try again</button> : <button disabled={loading} onClick={() => void load(cursor, true)} type="button">Load more</button>}
      </div> : null}
    </section>
  </div>;
}
