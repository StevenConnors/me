'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';

import { keepTabFocusWithin } from '@/components/focusTrap';
import styles from './photos-gallery.module.css';
import { photoPlacementKey, PhotosPageView, type PublicPhoto, type PublicPhotoSection } from './PhotosPageView';

export type { PublicPhoto } from './PhotosPageView';

type LoadFailure = {
  message: string;
  reloadRequired: boolean;
};

export function PhotosGallery({
  initialItems,
  initialCursor,
  sections = [],
}: {
  initialItems: PublicPhoto[];
  initialCursor: string | null;
  sections?: PublicPhotoSection[];
}) {
  const [photos, setPhotos] = useState(initialItems);
  const [nextCursor, setNextCursor] = useState(initialCursor);
  const [loadState, setLoadState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [loadFailure, setLoadFailure] = useState<LoadFailure | null>(null);
  const [loadedMessage, setLoadedMessage] = useState('');
  const [requestedPhotoId, setRequestedPhotoId] = useState<string | null>(null);
  const [selectedPlacementKey, setSelectedPlacementKey] = useState<string | null>(null);
  const [pendingNextIndex, setPendingNextIndex] = useState<number | null>(null);
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  const [pendingSectionId, setPendingSectionId] = useState<string | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const lightboxRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loadingRef = useRef(false);
  const activeIndex = selectedPlacementKey
    ? photos.findIndex((photo) => photoPlacementKey(photo) === selectedPlacementKey)
    : requestedPhotoId
      ? photos.findIndex((photo) => photo.id === requestedPhotoId)
      : -1;
  const activePhoto = activeIndex < 0 ? null : photos[activeIndex];
  const selectPhoto = useCallback((photo: PublicPhoto) => {
    const url = new URL(window.location.href);
    url.searchParams.set('photo', photo.id);
    const placementKey = photoPlacementKey(photo);
    window.history.pushState({ placementKey }, '', `${url.pathname}${url.search}${url.hash}`);
    setPendingNextIndex(null);
    setRequestedPhotoId(photo.id);
    setSelectedPlacementKey(placementKey);
  }, []);
  const openPhoto = useCallback((photo: PublicPhoto) => {
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    selectPhoto(photo);
    try {
      navigator.sendBeacon(
        '/api/photos/open',
        new Blob([JSON.stringify({ photoId: photo.id })], { type: 'application/json' }),
      );
    } catch {
      // Photo-open analytics must never block the gallery interaction.
    }
  }, [selectPhoto]);
  const open = useCallback((index: number) => {
    const photo = photos[index];
    if (photo) openPhoto(photo);
  }, [openPhoto, photos]);
  const close = useCallback(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete('photo');
    window.history.pushState(null, '', `${url.pathname}${url.search}${url.hash}`);
    setPendingNextIndex(null);
    setRequestedPhotoId(null);
    setSelectedPlacementKey(null);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);
  const previous = useCallback(() => {
    if (activeIndex > 0) selectPhoto(photos[activeIndex - 1]);
    else if (activeIndex === 0 && !nextCursor) selectPhoto(photos[photos.length - 1]);
  }, [activeIndex, nextCursor, photos, selectPhoto]);
  const next = useCallback(() => {
    if (activeIndex < 0) return;
    if (activeIndex < photos.length - 1) selectPhoto(photos[activeIndex + 1]);
    else if (nextCursor) setPendingNextIndex(photos.length);
    else selectPhoto(photos[0]);
  }, [activeIndex, nextCursor, photos, selectPhoto]);

  useEffect(() => {
    const syncFromUrl = () => {
      setPendingNextIndex(null);
      const historyState = window.history.state;
      const placementKey = historyState && typeof historyState === 'object' && 'placementKey' in historyState && typeof historyState.placementKey === 'string'
        ? historyState.placementKey
        : null;
      setSelectedPlacementKey(placementKey);
      setRequestedPhotoId(new URL(window.location.href).searchParams.get('photo'));
    };
    syncFromUrl();
    window.addEventListener('popstate', syncFromUrl);
    return () => window.removeEventListener('popstate', syncFromUrl);
  }, []);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingRef.current) return;
    loadingRef.current = true;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadState('loading');
    setLoadFailure(null);
    try {
      const parameters = new URLSearchParams({ limit: '24', cursor: nextCursor });
      const response = await fetch(`/api/photos?${parameters.toString()}`, { signal: controller.signal });
      const payload = await response.json();
      if (!response.ok) {
        const failure = new Error(payload?.error?.message ?? 'Unable to load more photos') as Error & { code?: string };
        failure.code = payload?.error?.code;
        throw failure;
      }
      const items = payload.items as PublicPhoto[];
      setPhotos((current) => {
        const knownKeys = new Set(current.map((known) => photoPlacementKey(known)));
        return [...current, ...items.filter((item) => !knownKeys.has(photoPlacementKey(item)))];
      });
      setNextCursor((payload.nextCursor as string | null) ?? null);
      setLoadedMessage(items.length ? `${items.length} more photo${items.length === 1 ? '' : 's'} loaded.` : 'No additional photos were loaded.');
      setLoadState('idle');
    } catch (error) {
      if ((error as DOMException).name !== 'AbortError') {
        console.error(error);
        setLoadFailure({
          message: error instanceof Error ? error.message : 'Unable to load more photos',
          reloadRequired: (error as Error & { code?: string }).code === 'GALLERY_CURSOR_STALE',
        });
        setLoadState('error');
      }
    } finally {
      loadingRef.current = false;
    }
  }, [nextCursor]);

  useEffect(() => {
    if (!activePhoto) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
      if (event.key === 'ArrowLeft') previous();
      if (event.key === 'ArrowRight') next();
      keepTabFocusWithin(event, lightboxRef.current);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activePhoto, close, next, previous]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (!nextCursor || !sentinelRef.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadMore();
    }, { rootMargin: '800px 0px' });
    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [loadMore, nextCursor]);

  useEffect(() => {
    if (activeIndex >= 0 && nextCursor && activeIndex >= photos.length - 4) void loadMore();
  }, [activeIndex, loadMore, nextCursor, photos.length]);

  useEffect(() => {
    if (requestedPhotoId && activeIndex < 0 && nextCursor && loadState === 'idle') void loadMore();
  }, [activeIndex, loadMore, loadState, nextCursor, requestedPhotoId]);

  useEffect(() => {
    if (pendingNextIndex === null) return;
    if (pendingNextIndex < photos.length) selectPhoto(photos[pendingNextIndex]);
    else if (nextCursor && loadState === 'idle') void loadMore();
    else if (!nextCursor) setPendingNextIndex(null);
  }, [loadMore, loadState, nextCursor, pendingNextIndex, photos, selectPhoto]);

  useEffect(() => {
    const syncSectionFromHash = () => {
      const prefix = '#section-';
      setPendingSectionId(window.location.hash.startsWith(prefix) ? window.location.hash.slice(prefix.length) || null : null);
    };
    syncSectionFromHash();
    window.addEventListener('hashchange', syncSectionFromHash);
    return () => window.removeEventListener('hashchange', syncSectionFromHash);
  }, []);

  useEffect(() => {
    if (!pendingSectionId) return;
    const target = document.getElementById(`section-${pendingSectionId}`);
    if (target) {
      target.scrollIntoView({ block: 'start' });
      setPendingSectionId(null);
    } else if (nextCursor && loadState === 'idle') {
      void loadMore();
    } else if (!nextCursor) {
      setPendingSectionId(null);
    }
  }, [pendingSectionId, photos, nextCursor, loadState, loadMore]);

  function jumpToSection(event: React.MouseEvent<HTMLAnchorElement>, id: string) {
    if (document.getElementById(`section-${id}`)) return;
    event.preventDefault();
    window.history.pushState(null, '', `#section-${id}`);
    setPendingSectionId(id);
  }

  function onTouchStart(event: React.TouchEvent<HTMLDivElement>) {
    const touch = event.changedTouches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  }

  function onTouchEnd(event: React.TouchEvent<HTMLDivElement>) {
    const start = touchStartRef.current;
    const touch = event.changedTouches[0];
    touchStartRef.current = null;
    if (!start || !touch) return;
    const horizontalDistance = touch.clientX - start.x;
    const verticalDistance = touch.clientY - start.y;
    if (Math.abs(verticalDistance) > Math.abs(horizontalDistance) && verticalDistance > 80) close();
    else if (horizontalDistance > 50) previous();
    else if (horizontalDistance < -50) next();
  }

  return (
    <>
      <PhotosPageView browseHref="/photos/themes" collapsedSections={collapsedSections} onOpen={open} onOpenPhoto={openPhoto} onSectionLinkClick={jumpToSection} onToggleSection={(id) => setCollapsedSections((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; })} photos={photos} sectionLinks={sections} />
      {nextCursor ? <div className={styles.loader} ref={sentinelRef}>
        {loadState === 'error' ? <p>{loadFailure?.message ?? 'More photos could not be loaded.'}</p> : null}
        {loadFailure?.reloadRequired
          ? <button onClick={() => window.location.reload()} type="button">Reload gallery</button>
          : <button disabled={loadState === 'loading'} onClick={() => void loadMore()} type="button">{loadState === 'loading' ? 'Loading…' : loadState === 'error' ? 'Try again' : 'Load more'}</button>}
      </div> : null}
      <p aria-live="polite" className="sr-only">{loadedMessage}</p>
      {activePhoto ? (
        <div aria-label={`Photos, ${activeIndex + 1} of ${photos.length}`} aria-modal="true" className={styles.lightbox} onClick={(event) => { if (event.target === event.currentTarget) close(); }} ref={lightboxRef} role="dialog">
          <button aria-label="Close gallery" className={styles.closeButton} onClick={close} ref={closeButtonRef} type="button">×</button>
          <button aria-label="Previous photo" className={`${styles.directionButton} ${styles.previousButton}`} disabled={activeIndex === 0 && Boolean(nextCursor)} onClick={previous} type="button">←</button>
          <div className={styles.lightboxContent} onTouchEnd={onTouchEnd} onTouchStart={onTouchStart}>
            <div className={styles.lightboxImage} key={photoPlacementKey(activePhoto)}>{activePhoto.kind === 'video' && activePhoto.playbackUrl ? <video className={styles.lightboxVideo} controls playsInline poster={activePhoto.posterUrl ?? activePhoto.source} preload="none" src={activePhoto.playbackUrl} /> : <Image alt={activePhoto.alt} fill sizes="(max-width: 900px) 100vw, 85vw" src={activePhoto.displayUrl ?? activePhoto.displaySource ?? activePhoto.source} />}</div>
            {activePhoto.title || activePhoto.caption || activePhoto.captureDate || activePhoto.tags?.length ? <div className={styles.lightboxDetails}>
              {activePhoto.title ? <h2>{activePhoto.title}</h2> : null}
              {activePhoto.caption ? <p className={styles.lightboxCaption}>{activePhoto.caption}</p> : null}
              {activePhoto.captureDate ? <p className={styles.lightboxDate}>{activePhoto.captureDate}</p> : null}
              {activePhoto.tags?.length ? <ul aria-label="Photo tags" className={styles.lightboxTags}>{activePhoto.tags.map((tag) => <li key={tag}>{tag}</li>)}</ul> : null}
            </div> : null}
          </div>
          <button aria-label="Next photo" className={`${styles.directionButton} ${styles.nextButton}`} onClick={next} type="button">→</button>
          <p className={styles.position}>{activeIndex + 1} / {photos.length}</p>
        </div>
      ) : null}
    </>
  );
}
