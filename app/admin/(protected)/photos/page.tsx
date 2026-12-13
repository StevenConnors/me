import styles from '@/app/admin/admin.module.css';
import { getCloudinaryMediaProvider } from '@/lib/media/provider';
import { MediaRepository } from '@/lib/media/repository';
import { serializePhotosEditorMedia } from '@/lib/photos/editor-media';
import { PhotosPageRepository } from '@/lib/photos/repository';
import { serializePhotosPage } from '@/lib/photos/serializers';

import { PhotosAdminTabs } from './PhotosAdminTabs';
import { PhotosWorkspace } from './PhotosWorkspace';

type PhotosEditorPageProps = {
  searchParams?: Promise<{ tab?: string | string[] }>;
};

export default async function PhotosEditorPage({ searchParams }: PhotosEditorPageProps) {
  const params = searchParams ? await searchParams : undefined;
  const tabParam = Array.isArray(params?.tab) ? params.tab[0] : params?.tab;
  const activeTab = tabParam === 'library' ? 'library' : 'albums';

  let albumsContent: React.ReactNode;
  try {
    const [photosRepository, mediaRepository, provider] = await Promise.all([
      PhotosPageRepository.connect(),
      MediaRepository.connect(),
      Promise.resolve(getCloudinaryMediaProvider()),
    ]);
    const page = await photosRepository.get();
    if (!page) {
      albumsContent = (
        <section className={`${styles.panel} ${styles.error}`}>
          <p className={styles.empty}>
            The Photos page has not been initialized yet. Run <code>npm run photos:migrate -- --apply</code> before using the authoring canvas; this preserves the current public page during rollout.
          </p>
        </section>
      );
    } else {
      // Keep draft identities complete, but fetch preview assets only as they enter the canvas.
      const mediaIds = page.draftDocument.blocks.flatMap((block) => block.type === 'media' ? [block.mediaAssetId] : []).slice(0, 24);
      const assets = await mediaRepository.findByIds(mediaIds);
      const editorMedia = Object.values(serializePhotosEditorMedia(assets, provider));
      const serialized = serializePhotosPage(page);
      albumsContent = (
        <PhotosWorkspace
          initialDocument={serialized.draftDocument}
          initialDraftVersion={serialized.draftVersion}
          initialPublishedDocument={serialized.publishedDocument}
          media={editorMedia}
        />
      );
    }
  } catch (error) {
    console.error('Unable to render the Photos editor', error);
    albumsContent = (
      <section className={`${styles.panel} ${styles.error}`}>
        <p className={styles.empty}>The Photos editor could not reach its server-only services. Check the database and media-provider configuration, then reload.</p>
      </section>
    );
  }

  return <PhotosAdminTabs albumsContent={albumsContent} initialTab={activeTab} />;
}
