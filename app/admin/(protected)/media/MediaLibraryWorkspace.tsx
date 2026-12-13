'use client';

import Image from 'next/image';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';

import { MediaMetadataForm, type EditableMedia } from './MediaMetadataForm';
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

const bulkDeleteResponseSchema = z.object({
  results: z.array(z.object({
    id: z.string(),
    result: z.enum(['deleted', 'protected', 'not_found', 'failed']),
  })),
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

function shortLabel(asset: Asset) {
  if (asset.title?.trim()) return asset.title.trim();
  const slashIndex = asset.originalFilename.lastIndexOf('/');
  return slashIndex >= 0 ? asset.originalFilename.slice(slashIndex + 1) : asset.originalFilename;
}

export function MediaLibraryWorkspace() {
  const [items, setItems] = useState<Asset[]>([]);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [placement, setPlacement] = useState<PlacementFilter>('all');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [inspectorDirty, setInspectorDirty] = useState(false);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => new Set());
  const [lastCheckedId, setLastCheckedId] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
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
    setCheckedIds(new Set());
    setLastCheckedId(null);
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

  const activeIndex = useMemo(
    () => (activeId ? items.findIndex((asset) => asset._id === activeId) : -1),
    [activeId, items],
  );
  const activeAsset = activeIndex >= 0 ? items[activeIndex] : null;

  const selectActiveId = useCallback((nextId: string | null) => {
    if (nextId === activeId) return;
    if (inspectorDirty && !window.confirm('Discard unsaved metadata changes for this photo?')) return;
    setInspectorDirty(false);
    setActiveId(nextId);
  }, [activeId, inspectorDirty]);

  useEffect(() => {
    if (!activeAsset) return;
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
        if (event.key === 'Escape') selectActiveId(null);
        return;
      }
      if (event.key === 'Escape') {
        selectActiveId(null);
      } else if (event.key === 'ArrowRight' && activeIndex < items.length - 1) {
        event.preventDefault();
        selectActiveId(items[activeIndex + 1]._id);
      } else if (event.key === 'ArrowLeft' && activeIndex > 0) {
        event.preventDefault();
        selectActiveId(items[activeIndex - 1]._id);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeAsset, activeIndex, items, selectActiveId]);

  function toggleChecked(index: number, shiftKey: boolean) {
    const targetId = items[index]?._id;
    if (!targetId) return;
    const anchorIndex = lastCheckedId ? items.findIndex((asset) => asset._id === lastCheckedId) : -1;
    setCheckedIds((current) => {
      const next = new Set(current);
      if (shiftKey && anchorIndex >= 0) {
        const start = Math.min(anchorIndex, index);
        const end = Math.max(anchorIndex, index);
        const shouldCheck = !current.has(targetId);
        for (let i = start; i <= end; i += 1) {
          const id = items[i]?._id;
          if (!id) continue;
          if (shouldCheck) next.add(id);
          else next.delete(id);
        }
      } else if (next.has(targetId)) {
        next.delete(targetId);
      } else {
        next.add(targetId);
      }
      return next;
    });
    setLastCheckedId(targetId);
  }

  function handleSaved(updated: EditableMedia) {
    setItems((current) => current.map((asset) => (
      asset._id === updated.id
        ? {
          ...asset,
          title: updated.title,
          altText: updated.altText,
          caption: updated.caption,
          captureDate: updated.captureDate,
          tags: updated.tags,
        }
        : asset
    )));
  }

  function handleDeleted(deletedId: string) {
    setItems((current) => {
      const removedIndex = current.findIndex((asset) => asset._id === deletedId);
      const nextItems = current.filter((asset) => asset._id !== deletedId);
      if (activeId === deletedId) {
        const replacement = nextItems[removedIndex] ?? nextItems[removedIndex - 1] ?? null;
        setActiveId(replacement?._id ?? null);
      }
      return nextItems;
    });
    setCheckedIds((current) => {
      const next = new Set(current);
      next.delete(deletedId);
      return next;
    });
    setLastCheckedId((current) => (current === deletedId ? null : current));
    setTotal((current) => (typeof current === 'number' ? Math.max(0, current - 1) : current));
    setNotice('Media deleted.');
  }

  async function bulkDeleteSelected() {
    const ids = Array.from(checkedIds);
    if (!ids.length) return;
    if (!window.confirm(`Delete ${ids.length} selected ${ids.length === 1 ? 'item' : 'items'} permanently? Assets used by journeys or published pages are protected.`)) return;
    setBulkDeleting(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/admin/media/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaIds: ids }),
      });
      const raw: unknown = await response.json();
      if (!response.ok) throw new Error(errorMessage(raw, 'Unable to delete selected media'));
      const parsed = bulkDeleteResponseSchema.parse(raw);
      const deletedSet = new Set(
        parsed.results
          .filter((entry) => entry.result === 'deleted')
          .map((entry) => entry.id),
      );
      if (deletedSet.size) {
        setItems((current) => current.filter((asset) => !deletedSet.has(asset._id)));
        if (activeId && deletedSet.has(activeId)) setActiveId(null);
        setTotal((current) => (typeof current === 'number' ? Math.max(0, current - deletedSet.size) : current));
      }
      setCheckedIds(new Set());
      const deletedCount = deletedSet.size;
      const protectedCount = parsed.results.filter((entry) => entry.result === 'protected').length;
      const failedCount = parsed.results.filter((entry) => entry.result === 'failed').length;
      setNotice(
        protectedCount > 0 || failedCount > 0
          ? `Deleted ${deletedCount}; ${protectedCount} protected${failedCount ? `, ${failedCount} failed` : ''}.`
          : `Deleted ${deletedCount} ${deletedCount === 1 ? 'asset' : 'assets'}.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete selected media');
    } finally {
      setBulkDeleting(false);
    }
  }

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

  return (
    <div className={styles.workspace}>
      <section aria-label="Media library" className={styles.library} id="media-library">
        <header className={styles.topBar}>
          <div className={styles.titleGroup}>
            <h2>Library</h2>
            <p>{total === null ? 'Loading media…' : `${total} ${total === 1 ? 'asset' : 'assets'} in this view`}</p>
          </div>
          <div className={styles.topActions}>
            <MediaUploadPanel
              compact
              onUploaded={() => {
                setSearch('');
                setQuery('');
                setKind('');
                setPlacement('all');
                setRefresh((value) => value + 1);
              }}
            />
            <button
              className={styles.secondaryButton}
              disabled={importing}
              onClick={() => void importCloudinaryVideos()}
              type="button"
            >
              {importing ? 'Importing videos…' : 'Import videos'}
            </button>
          </div>
        </header>

        <div className={styles.controlsBar}>
          <form className={styles.searchForm} role="search" onSubmit={(event) => { event.preventDefault(); setSearch(query); }}>
            <input
              aria-label="Search media"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search filename, title, caption, or tag"
              type="search"
              value={query}
            />
            <button type="submit">Search</button>
          </form>
          <div className={styles.filters}>
            <label>
              <span>Type</span>
              <select aria-label="Filter by type" onChange={(event) => setKind(event.target.value)} value={kind}>
                <option value="">All media</option>
                <option value="image">Images</option>
                <option value="video">Videos</option>
              </select>
            </label>
            <label>
              <span>Placement</span>
              <select
                aria-label="Filter by placement"
                onChange={(event) => setPlacement(event.target.value === 'unplaced' ? 'unplaced' : 'all')}
                value={placement}
              >
                <option value="all">All assets</option>
                <option value="unplaced">Unplaced only</option>
              </select>
            </label>
          </div>
        </div>

        {checkedIds.size > 0 ? (
          <div className={styles.bulkBar} role="region" aria-label="Bulk actions">
            <span>{checkedIds.size} selected</span>
            <div className={styles.bulkActions}>
              <button
                className={styles.dangerButton}
                disabled={bulkDeleting}
                onClick={() => void bulkDeleteSelected()}
                type="button"
              >
                {bulkDeleting ? 'Deleting…' : 'Delete selected'}
              </button>
              <button
                className={styles.secondaryButton}
                onClick={() => setCheckedIds(new Set())}
                type="button"
              >
                Clear
              </button>
            </div>
          </div>
        ) : null}

        {notice ? <p className={styles.success} role="status">{notice}</p> : null}
        {error ? (
          <p className={styles.error} role="alert">
            {error} <button onClick={() => setRefresh((value) => value + 1)} type="button">Retry</button>
          </p>
        ) : null}

        <div className={styles.splitLayout} data-inspector-open={activeAsset ? 'true' : undefined}>
          <div className={styles.gridColumn}>
            <div className={styles.contactGrid}>
              {items.map((asset, index) => {
                const isActive = activeId === asset._id;
                const isChecked = checkedIds.has(asset._id);
                const label = shortLabel(asset);
                const missingAlt = asset.resourceType === 'image' && !asset.altText?.trim();
                return (
                  <article
                    aria-label={asset.originalFilename}
                    className={styles.tile}
                    data-active={isActive ? 'true' : undefined}
                    data-checked={isChecked ? 'true' : undefined}
                    data-media-id={asset._id}
                    key={asset._id}
                  >
                    <label className={styles.tileCheck} title="Select (Shift-click for range)">
                      <input
                        aria-label={`Select ${asset.originalFilename}`}
                        checked={isChecked}
                        onChange={() => {}}
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleChecked(index, event.shiftKey);
                        }}
                        type="checkbox"
                      />
                    </label>
                    <button
                      aria-label={`Inspect ${asset.title || asset.originalFilename}`}
                      aria-pressed={isActive}
                      className={styles.tileButton}
                      onClick={() => selectActiveId(isActive ? null : asset._id)}
                      type="button"
                    >
                      <span className={styles.thumb}>
                        {asset.previewUrl ? (
                          <Image alt="" fill sizes="(max-width: 720px) 45vw, 180px" src={asset.previewUrl} unoptimized />
                        ) : (
                          <span className={styles.noPreview}>No preview</span>
                        )}
                        {asset.resourceType === 'video' ? <span className={styles.badge}>Video</span> : null}
                        {missingAlt ? <span className={styles.altBadge} title="Missing alt text">No alt</span> : null}
                      </span>
                      <span className={styles.tileCaption} title={asset.title || asset.originalFilename}>
                        {label}
                      </span>
                    </button>
                  </article>
                );
              })}
            </div>

            {!items.length && !loading && !error ? (
              <p className={styles.empty}>No matching media. Upload media or change your filters.</p>
            ) : null}

            {cursor ? (
              <div className={styles.more} ref={sentinelRef}>
                {loading ? <span role="status">Loading more media…</span> : null}
                {error ? (
                  <button onClick={() => void load(cursor, true)} type="button">Try again</button>
                ) : (
                  <button disabled={loading} onClick={() => void load(cursor, true)} type="button">Load more</button>
                )}
              </div>
            ) : null}
          </div>

          {activeAsset ? (
            <aside aria-label="Photo details" className={styles.inspector} role="region">
              <div className={styles.inspectorHeader}>
                <span className={styles.inspectorCounter}>
                  {activeIndex + 1} of {items.length}
                </span>
                <div className={styles.inspectorNav}>
                  <button
                    aria-label="Previous photo"
                    disabled={activeIndex <= 0}
                    onClick={() => selectActiveId(items[activeIndex - 1]._id)}
                    title="Previous (←)"
                    type="button"
                  >
                    ←
                  </button>
                  <button
                    aria-label="Next photo"
                    disabled={activeIndex >= items.length - 1}
                    onClick={() => selectActiveId(items[activeIndex + 1]._id)}
                    title="Next (→)"
                    type="button"
                  >
                    →
                  </button>
                  <button
                    aria-label="Close photo details"
                    onClick={() => selectActiveId(null)}
                    title="Close (Esc)"
                    type="button"
                  >
                    ×
                  </button>
                </div>
              </div>

              <div className={styles.inspectorPreview}>
                {activeAsset.previewUrl ? (
                  <Image
                    alt={activeAsset.altText || activeAsset.title || activeAsset.originalFilename}
                    fill
                    sizes="360px"
                    src={activeAsset.previewUrl}
                    unoptimized
                  />
                ) : (
                  <span className={styles.noPreview}>No preview</span>
                )}
              </div>

              <div className={styles.inspectorMeta}>
                <strong title={activeAsset.originalFilename}>{shortLabel(activeAsset)}</strong>
                <small>
                  {activeAsset.width} × {activeAsset.height} · {activeAsset.format.toUpperCase()} · {activeAsset.status}
                </small>
              </div>

              <MediaMetadataForm
                key={activeAsset._id}
                media={{
                  id: activeAsset._id,
                  title: activeAsset.title,
                  caption: activeAsset.caption,
                  altText: activeAsset.altText,
                  captureDate: activeAsset.captureDate,
                  tags: activeAsset.tags,
                }}
                onDeleted={handleDeleted}
                onDirtyChange={setInspectorDirty}
                onSaved={handleSaved}
              />
            </aside>
          ) : null}
        </div>
      </section>
    </div>
  );
}
