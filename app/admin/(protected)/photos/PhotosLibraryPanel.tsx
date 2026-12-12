'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { z } from 'zod';

import type { PhotosSectionBlock } from '@/lib/photos/schemas';

import type { PickerMedia } from './MediaPicker';
import styles from './photos-workspace.module.css';

const LibraryMediaItemSchema = z.object({
  _id: z.string(),
  originalFilename: z.string(),
  previewUrl: z.string().optional(),
  resourceType: z.enum(['image', 'video']),
  width: z.number(),
  height: z.number(),
  status: z.string(),
  captureDate: z.string().optional(),
  caption: z.string().optional(),
  altText: z.string().optional(),
});

const LibraryResponseSchema = z.object({
  media: z.array(LibraryMediaItemSchema),
  nextCursor: z.string().nullable(),
  total: z.number().optional(),
});

type LibraryFilter = 'unplaced' | 'all';

type Props = {
  albums: PhotosSectionBlock[];
  deletedMediaIds: Set<string>;
  placedCounts: Map<string, number>;
  refreshToken: number;
  onAddToAlbum: (
    items: PickerMedia[],
    target: { albumBlockId: string } | { newAlbumTitle: string },
  ) => Promise<void>;
  onClose: () => void;
};

export function PhotosLibraryPanel({ albums, deletedMediaIds, placedCounts, refreshToken, onAddToAlbum, onClose }: Props) {
  const [filter, setFilter] = useState<LibraryFilter>('unplaced');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<PickerMedia[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [targetValue, setTargetValue] = useState<string>('__new__');
  const [newAlbumTitle, setNewAlbumTitle] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async (mode: LibraryFilter, search: string, cursor?: string) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ resourceType: 'image', limit: '48', paged: 'true' });
      if (mode === 'unplaced') params.set('unplaced', 'true');
      if (search.trim()) params.set('q', search.trim());
      if (cursor) params.set('cursor', cursor);
      const response = await fetch(`/api/admin/media?${params.toString()}`);
      const raw: unknown = await response.json();
      if (!response.ok) throw new Error('Unable to load photo library');
      const parsed = LibraryResponseSchema.parse(raw);
      setItems((current) => (cursor ? [...current, ...parsed.media] : parsed.media));
      setNextCursor(parsed.nextCursor);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to load photo library');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(filter, query); }, query ? 180 : 0);
    return () => window.clearTimeout(timer);
  }, [filter, query, refreshToken, load]);

  const visibleItems = useMemo(() => (
    items.filter((item) => !deletedMediaIds.has(item._id) && (filter === 'all' || !placedCounts.has(item._id)))
  ), [deletedMediaIds, filter, items, placedCounts]);

  const selectedItems = useMemo(
    () => visibleItems.filter((item) => selectedIds.has(item._id)),
    [visibleItems, selectedIds],
  );

  function toggleSelection(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleSubmit() {
    if (!selectedItems.length || submitting) return;
    setSubmitting(true);
    try {
      const target = targetValue === '__new__'
        ? { newAlbumTitle }
        : { albumBlockId: targetValue };
      await onAddToAlbum(selectedItems, target);
      setSelectedIds(new Set());
      if (targetValue === '__new__') setNewAlbumTitle('');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section aria-label="Photo library" className={styles.libraryPanel}>
      <header className={styles.libraryHeader}>
        <div className={styles.libraryTabs} role="tablist" aria-label="Library filter">
          <button
            aria-pressed={filter === 'unplaced'}
            onClick={() => { setFilter('unplaced'); setSelectedIds(new Set()); }}
            type="button"
          >
            Unplaced
          </button>
          <button
            aria-pressed={filter === 'all'}
            onClick={() => { setFilter('all'); setSelectedIds(new Set()); }}
            type="button"
          >
            All photos
          </button>
        </div>
        <input
          aria-label="Search photo library"
          className={styles.librarySearch}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search filename, tag, caption…"
          type="search"
          value={query}
        />
        <button aria-label="Close photo library" onClick={onClose} type="button">Close</button>
      </header>

      <div className={styles.libraryActionBar}>
        <label className={styles.libraryField}>
          <span>Target album</span>
          <select
            aria-label="Target album"
            onChange={(event) => setTargetValue(event.target.value)}
            value={targetValue}
          >
            <option value="__new__">+ Create new album…</option>
            {albums.map((album, index) => (
              <option key={album.id} value={album.id}>
                {album.title || `Untitled album ${index + 1}`}
              </option>
            ))}
          </select>
        </label>
        {targetValue === '__new__' ? (
          <label className={styles.libraryField}>
            <span>New album title</span>
            <input
              aria-label="New album title"
              maxLength={500}
              onChange={(event) => setNewAlbumTitle(event.target.value)}
              placeholder="e.g. Kyoto Picks"
              type="text"
              value={newAlbumTitle}
            />
          </label>
        ) : null}
        <button
          disabled={!selectedItems.length || submitting}
          onClick={() => void handleSubmit()}
          type="button"
        >
          {submitting ? 'Adding…' : selectedItems.length ? `Add to album (${selectedItems.length})` : 'Add to album'}
        </button>
      </div>

      {error ? <p className={styles.fieldError}>{error}</p> : null}

      {loading && !visibleItems.length ? (
        <p className={styles.libraryEmpty}>Loading library photos…</p>
      ) : !visibleItems.length ? (
        <p className={styles.libraryEmpty}>
          {filter === 'unplaced'
            ? 'All library photos are already in an album. Switch to All photos to add a photo to another album.'
            : 'No matching photos in the media library.'}
        </p>
      ) : (
        <div className={styles.libraryGrid}>
          {visibleItems.map((item) => {
            const count = placedCounts.get(item._id) ?? 0;
            const unavailable = item.status !== 'ready';
            const checked = selectedIds.has(item._id);
            return (
              <label
                className={styles.libraryCard}
                data-selected={checked || undefined}
                key={item._id}
              >
                <input
                  aria-label={`Select ${item.originalFilename}`}
                  checked={checked}
                  disabled={unavailable}
                  onChange={() => toggleSelection(item._id)}
                  type="checkbox"
                />
                {item.previewUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img alt={item.altText || item.originalFilename} loading="lazy" src={item.previewUrl} />
                ) : (
                  <span className={styles.libraryEmpty}>Preview unavailable</span>
                )}
                <span className={styles.libraryCardMeta}>
                  <strong>{item.originalFilename}</strong>
                  <small>
                    {unavailable
                      ? 'Not ready'
                      : count === 0
                        ? 'Unplaced'
                        : `In ${count} ${count === 1 ? 'album' : 'albums'}`}
                  </small>
                </span>
              </label>
            );
          })}
        </div>
      )}

      {nextCursor ? (
        <div className={styles.libraryFooter}>
          <button disabled={loading} onClick={() => void load(filter, query, nextCursor)} type="button">
            {loading ? 'Loading…' : 'Load more library photos'}
          </button>
        </div>
      ) : null}
    </section>
  );
}
