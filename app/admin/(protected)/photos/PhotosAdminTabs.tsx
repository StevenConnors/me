'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';

import { MediaLibraryWorkspace } from '@/app/admin/(protected)/media/MediaLibraryWorkspace';
import styles from '@/app/admin/admin.module.css';

import workspaceStyles from './photos-workspace.module.css';

type PhotosAdminTab = 'albums' | 'library';

export const PHOTOS_LIBRARY_REFRESH_EVENT = 'photos-library-refresh';

export function PhotosAdminTabs({
  initialTab,
  albumsContent,
}: {
  initialTab: PhotosAdminTab;
  albumsContent: React.ReactNode;
}) {
  const searchParams = useSearchParams();
  const resolvedTab: PhotosAdminTab = searchParams.get('tab') === 'library' ? 'library' : 'albums';
  const [albumsVisited, setAlbumsVisited] = useState(initialTab === 'albums' || resolvedTab === 'albums');
  const [libraryVisited, setLibraryVisited] = useState(initialTab === 'library' || resolvedTab === 'library');
  const previousTabRef = useRef<PhotosAdminTab>(resolvedTab);

  useEffect(() => {
    if (resolvedTab === 'albums') setAlbumsVisited(true);
    if (resolvedTab === 'library') setLibraryVisited(true);
    if (previousTabRef.current === 'library' && resolvedTab === 'albums') {
      window.dispatchEvent(new Event(PHOTOS_LIBRARY_REFRESH_EVENT));
    }
    previousTabRef.current = resolvedTab;
  }, [resolvedTab]);

  function selectTab(event: React.MouseEvent<HTMLAnchorElement>, next: PhotosAdminTab) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    if (next === resolvedTab) return;
    const nextUrl = next === 'library' ? '/admin/photos?tab=library' : '/admin/photos';
    window.history.pushState(null, '', nextUrl);
  }

  return <>
    <p className={styles.eyebrow}>Photo-first publishing</p>
    <h1 className={styles.title}>Photos</h1>
    <p className={styles.lede}>
      {resolvedTab === 'library'
        ? 'Upload once, edit tags and captions, and reuse photographs in Albums and Journeys. Uploading does not publish anything.'
        : 'Arrange Albums on the published page directly. Edits are autosaved to a private draft and become public only when you publish.'}
    </p>
    <nav aria-label="Photos sections" className={workspaceStyles.pageTabs}>
      <a
        aria-current={resolvedTab === 'albums' ? 'page' : undefined}
        className={workspaceStyles.pageTab}
        href="/admin/photos"
        onClick={(event) => selectTab(event, 'albums')}
      >
        Albums
      </a>
      <a
        aria-current={resolvedTab === 'library' ? 'page' : undefined}
        className={workspaceStyles.pageTab}
        href="/admin/photos?tab=library"
        onClick={(event) => selectTab(event, 'library')}
      >
        Library
      </a>
    </nav>
    {albumsVisited ? <div hidden={resolvedTab !== 'albums'}>{albumsContent}</div> : null}
    {libraryVisited ? <div hidden={resolvedTab !== 'library'}><MediaLibraryWorkspace /></div> : null}
  </>;
}
