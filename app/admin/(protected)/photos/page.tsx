import Link from 'next/link';

import { MediaLibraryWorkspace } from '@/app/admin/(protected)/media/MediaLibraryWorkspace';
import styles from '@/app/admin/admin.module.css';
import { getCloudinaryMediaProvider } from '@/lib/media/provider';
import { MediaRepository } from '@/lib/media/repository';
import { serializePhotosEditorMedia } from '@/lib/photos/editor-media';
import { PhotosPageRepository } from '@/lib/photos/repository';
import { serializePhotosPage } from '@/lib/photos/serializers';

import { PhotosWorkspace } from './PhotosWorkspace';
import workspaceStyles from './photos-workspace.module.css';

type PhotosEditorPageProps = {
  searchParams?: Promise<{ tab?: string | string[] }>;
};

export default async function PhotosEditorPage({ searchParams }: PhotosEditorPageProps) {
  const params = searchParams ? await searchParams : undefined;
  const tabParam = Array.isArray(params?.tab) ? params.tab[0] : params?.tab;
  const activeTab = tabParam === 'library' ? 'library' : 'albums';

  const header = <>
    <p className={styles.eyebrow}>Photo-first publishing</p>
    <h1 className={styles.title}>Photos</h1>
    <p className={styles.lede}>
      {activeTab === 'library'
        ? 'Upload once, edit tags and captions, and reuse photographs in Albums and Journeys. Uploading does not publish anything.'
        : 'Arrange Albums on the published page directly. Edits are autosaved to a private draft and become public only when you publish.'}
    </p>
    <nav aria-label="Photos sections" className={workspaceStyles.pageTabs}>
      <Link aria-current={activeTab === 'albums' ? 'page' : undefined} className={workspaceStyles.pageTab} href="/admin/photos">
        Albums
      </Link>
      <Link aria-current={activeTab === 'library' ? 'page' : undefined} className={workspaceStyles.pageTab} href="/admin/photos?tab=library">
        Library
      </Link>
    </nav>
  </>;

  if (activeTab === 'library') {
    return <>
      {header}
      <MediaLibraryWorkspace />
    </>;
  }

  try {
    const [photosRepository, mediaRepository, provider] = await Promise.all([
      PhotosPageRepository.connect(),
      MediaRepository.connect(),
      Promise.resolve(getCloudinaryMediaProvider()),
    ]);
    const page = await photosRepository.get();
    if (!page) {
      return <>
        {header}
        <section className={`${styles.panel} ${styles.error}`}><p className={styles.empty}>The Photos page has not been initialized yet. Run <code>npm run photos:migrate -- --apply</code> before using the authoring canvas; this preserves the current public page during rollout.</p></section>
      </>;
    }

    // Keep draft identities complete, but fetch preview assets only as they enter the canvas.
    const mediaIds = page.draftDocument.blocks.flatMap((block) => block.type === 'media' ? [block.mediaAssetId] : []).slice(0, 24);
    const assets = await mediaRepository.findByIds(mediaIds);
    const editorMedia = Object.values(serializePhotosEditorMedia(assets, provider));
    const serialized = serializePhotosPage(page);

    return <>
      {header}
      <PhotosWorkspace initialDocument={serialized.draftDocument} initialDraftVersion={serialized.draftVersion} initialPublishedDocument={serialized.publishedDocument} media={editorMedia} />
    </>;
  } catch (error) {
    console.error('Unable to render the Photos editor', error);
    return <>
      {header}
      <section className={`${styles.panel} ${styles.error}`}><p className={styles.empty}>The Photos editor could not reach its server-only services. Check the database and media-provider configuration, then reload.</p></section>
    </>;
  }
}
