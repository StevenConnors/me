'use client';

import React, { useState } from 'react';

import { MediaLibraryWorkspace } from '@/app/admin/(protected)/media/MediaLibraryWorkspace';
import styles from '@/app/admin/admin.module.css';

import workspaceStyles from './photos-workspace.module.css';

type PhotosAdminTab = 'albums' | 'library';

export function PhotosAdminTabs({
  initialTab,
  albumsContent,
}: {
  initialTab: PhotosAdminTab;
  albumsContent: React.ReactNode;
}) {
  const [activeTab, setActiveTab] = useState<PhotosAdminTab>(initialTab);
  const [libraryVisited, setLibraryVisited] = useState(initialTab === 'library');

  function selectTab(event: React.MouseEvent<HTMLAnchorElement>, next: PhotosAdminTab) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    setActiveTab(next);
    if (next === 'library') setLibraryVisited(true);
    const nextUrl = next === 'library' ? '/admin/photos?tab=library' : '/admin/photos';
    window.history.replaceState(null, '', nextUrl);
  }

  return <>
    <p className={styles.eyebrow}>Photo-first publishing</p>
    <h1 className={styles.title}>Photos</h1>
    <p className={styles.lede}>
      {activeTab === 'library'
        ? 'Upload once, edit tags and captions, and reuse photographs in Albums and Journeys. Uploading does not publish anything.'
        : 'Arrange Albums on the published page directly. Edits are autosaved to a private draft and become public only when you publish.'}
    </p>
    <nav aria-label="Photos sections" className={workspaceStyles.pageTabs}>
      <a
        aria-current={activeTab === 'albums' ? 'page' : undefined}
        className={workspaceStyles.pageTab}
        href="/admin/photos"
        onClick={(event) => selectTab(event, 'albums')}
      >
        Albums
      </a>
      <a
        aria-current={activeTab === 'library' ? 'page' : undefined}
        className={workspaceStyles.pageTab}
        href="/admin/photos?tab=library"
        onClick={(event) => selectTab(event, 'library')}
      >
        Library
      </a>
    </nav>
    <div hidden={activeTab !== 'albums'}>{albumsContent}</div>
    {libraryVisited ? <div hidden={activeTab !== 'library'}><MediaLibraryWorkspace /></div> : null}
  </>;
}
