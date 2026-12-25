import type { JourneyRepository } from '@/lib/journeys/repository';
import type { MediaRepository } from '@/lib/media/repository';
import type { PhotosPageRepository } from '@/lib/photos/repository';
import type { MediaCollectionRepository } from '@/lib/media/collections';
import type { ArtsRepository } from '@/lib/arts/repository';

export type MediaDeletionClassification =
  | 'ready_to_delete'
  | 'publish_removal_first'
  | 'used_by_photos_draft'
  | 'used_by_journey'
  | 'used_by_collection'
  | 'used_by_artwork'
  | 'not_found';

export type MediaDeletionPlanItem = {
  id: string;
  filename: string;
  classification: MediaDeletionClassification;
};

type Dependencies = {
  mediaRepository: Pick<MediaRepository, 'findById'>;
  journeyRepository: Pick<JourneyRepository, 'isMediaReferenced'>;
  photosPageRepository: Pick<PhotosPageRepository, 'isMediaReferenced' | 'isMediaReferencedByPublishedDocument'>;
  collectionRepository?: Pick<MediaCollectionRepository, 'isMediaReferenced'>;
  artworkRepository?: Pick<ArtsRepository, 'isMediaReferenced'>;
};

/** Read-only classification; the delete endpoint repeats these checks before every remote deletion. */
export async function planMediaDeletion(
  mediaIds: string[],
  dependencies: Dependencies,
): Promise<MediaDeletionPlanItem[]> {
  return Promise.all(mediaIds.map(async (id) => {
    const media = await dependencies.mediaRepository.findById(id);
    if (!media) return { id, filename: 'Unknown upload', classification: 'not_found' as const };
    if (await dependencies.journeyRepository.isMediaReferenced(id)) {
      return { id, filename: media.originalFilename, classification: 'used_by_journey' as const };
    }
    if (await dependencies.artworkRepository?.isMediaReferenced(id)) {
      return { id, filename: media.originalFilename, classification: 'used_by_artwork' as const };
    }
    const [published, referenced, inCollection] = await Promise.all([
      dependencies.photosPageRepository.isMediaReferencedByPublishedDocument(id),
      dependencies.photosPageRepository.isMediaReferenced(id),
      dependencies.collectionRepository?.isMediaReferenced(id),
    ]);
    if (published) {
      return { id, filename: media.originalFilename, classification: 'publish_removal_first' as const };
    }
    if (inCollection) {
      return { id, filename: media.originalFilename, classification: 'used_by_collection' as const };
    }
    if (referenced) {
      return { id, filename: media.originalFilename, classification: 'used_by_photos_draft' as const };
    }
    return { id, filename: media.originalFilename, classification: 'ready_to_delete' as const };
  }));
}
