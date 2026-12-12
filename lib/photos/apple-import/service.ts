import type { Collection } from 'mongodb';
import { ObjectId } from 'mongodb';

import { getApplePhotosImportCollection } from '@/lib/db/collections';
import { MediaRepository } from '@/lib/media/repository';
import {
  PhotosPageConflictError,
  PhotosPageNotFoundError,
  PhotosPageRepository,
} from '@/lib/photos/repository';
import { PhotosPageDocumentSchema } from '@/lib/photos/schemas';

import { planApplePhotosSync, type ApplePhotosSyncSummary } from './plan';
import {
  ApplePhotosImportStateSchema,
  type ApplePhotosImportState,
  type ApplePhotosRegisterUploadsRequest,
  type ApplePhotosSyncRequest,
} from './schemas';

const STATE_ID = 'apple-photos';
const MAX_CONFLICT_ATTEMPTS = 3;

export class ApplePhotosMediaUnavailableError extends Error {
  constructor(readonly mediaAssetIds: string[]) {
    super('Some synced photos are not ready images in the media library');
    this.name = 'ApplePhotosMediaUnavailableError';
  }
}

export class ApplePhotosDraftInvalidError extends Error {
  constructor(readonly issues: string[]) {
    super('The synced albums do not fit on the Photos page');
    this.name = 'ApplePhotosDraftInvalidError';
  }
}

export class ApplePhotosImportService {
  constructor(
    readonly imports: Pick<Collection<ApplePhotosImportState>, 'findOne' | 'updateOne'>,
    readonly photosPages: Pick<PhotosPageRepository, 'get' | 'updateDraft'>,
    readonly media: Pick<MediaRepository, 'findByIds'>,
    readonly createId: () => string = () => new ObjectId().toHexString(),
  ) {}

  static async connect(): Promise<ApplePhotosImportService> {
    const [imports, photosPages, media] = await Promise.all([
      getApplePhotosImportCollection(),
      PhotosPageRepository.connect(),
      MediaRepository.connect(),
    ]);
    return new ApplePhotosImportService(imports, photosPages, media);
  }

  /** Uploads the script can reuse; deleted or broken media is left out so it is uploaded again. */
  async manifest() {
    const photos = (await this.loadState())?.photos ?? [];
    const ready = await this.readyMediaIds(photos.map((photo) => photo.mediaAssetId));
    const unique = new Map<string, { sourcePhotoId: string; sourceVersion: string; mediaAssetId: string }>();
    for (const photo of photos) {
      if (!ready.has(photo.mediaAssetId)) continue;
      const key = `${photo.sourcePhotoId}\0${photo.sourceVersion}`;
      if (!unique.has(key)) {
        unique.set(key, {
          sourcePhotoId: photo.sourcePhotoId,
          sourceVersion: photo.sourceVersion,
          mediaAssetId: photo.mediaAssetId,
        });
      }
    }
    return { photos: Array.from(unique.values()) };
  }

  /** Register standalone pick uploads in the shared manifest without touching the Photos draft. */
  async registerUploads(
    request: ApplePhotosRegisterUploadsRequest,
    options: { now?: Date } = {},
  ): Promise<{ registered: number }> {
    const requestedIds = Array.from(new Set(request.photos.map((photo) => photo.mediaAssetId)));
    const ready = await this.readyMediaIds(requestedIds);
    const missing = requestedIds.filter((id) => !ready.has(id));
    if (missing.length) throw new ApplePhotosMediaUnavailableError(missing);

    const state = await this.loadState();
    const albums = state?.albums ?? [];
    const existing = [...(state?.photos ?? [])];
    const seenKeys = new Set(existing.map((photo) => `${photo.sourcePhotoId}\0${photo.sourceVersion}`));
    let registered = 0;

    for (const upload of request.photos) {
      const key = `${upload.sourcePhotoId}\0${upload.sourceVersion}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      existing.push({
        sourcePhotoId: upload.sourcePhotoId,
        sourceVersion: upload.sourceVersion,
        mediaAssetId: upload.mediaAssetId,
      });
      registered += 1;
    }

    if (registered > 0) {
      await this.saveState(albums, existing, options.now ?? new Date());
    }
    return { registered };
  }

  async sync(
    request: ApplePhotosSyncRequest,
    options: { now?: Date } = {},
  ): Promise<ApplePhotosSyncSummary & { draftVersion: number; draftChanged: boolean }> {
    await this.assertMediaReady(request);

    for (let attempt = 1; ; attempt += 1) {
      const page = await this.photosPages.get();
      if (!page) throw new PhotosPageNotFoundError();
      const state = await this.loadState();
      const plan = planApplePhotosSync({
        document: page.draftDocument,
        albums: state?.albums ?? [],
        photos: state?.photos ?? [],
        request,
        createId: this.createId,
      });
      const parsed = PhotosPageDocumentSchema.safeParse(plan.document);
      if (!parsed.success) throw new ApplePhotosDraftInvalidError(parsed.error.issues.map((issue) => issue.message));

      // Record block IDs before the draft write so a crash between the two
      // writes is repaired by the next sync instead of duplicating sections.
      // Cover tags are only marked as seen once the draft has them.
      const now = options.now ?? new Date();
      const coverKey = (photo: { sourceAlbumId?: string; sourcePhotoId: string }) => `${photo.sourceAlbumId ?? ''}\0${photo.sourcePhotoId}`;
      const seenCovers = new Set((state?.photos ?? []).filter((photo) => photo.cover).map(coverKey));
      const pendingPhotos = plan.photos.map(({ cover: _cover, ...photo }) => (
        seenCovers.has(coverKey(photo)) ? { ...photo, cover: true } : photo
      ));
      await this.saveState(plan.albums, pendingPhotos, now);

      if (JSON.stringify(parsed.data) === JSON.stringify(page.draftDocument)) {
        await this.saveState(plan.albums, plan.photos, now);
        return { ...plan.summary, draftVersion: page.draftVersion, draftChanged: false };
      }
      try {
        const updated = await this.photosPages.updateDraft(page.draftVersion, parsed.data, { now });
        await this.saveState(plan.albums, plan.photos, now);
        return { ...plan.summary, draftVersion: updated.draftVersion, draftChanged: true };
      } catch (error) {
        if (!(error instanceof PhotosPageConflictError) || attempt >= MAX_CONFLICT_ATTEMPTS) throw error;
      }
    }
  }

  private async saveState(albums: ApplePhotosImportState['albums'], photos: ApplePhotosImportState['photos'], now: Date) {
    await this.imports.updateOne(
      { _id: STATE_ID },
      { $set: { schemaVersion: 1, albums, photos, updatedAt: now }, $setOnInsert: { createdAt: now } },
      { upsert: true },
    );
  }

  private async loadState(): Promise<ApplePhotosImportState | null> {
    const raw = await this.imports.findOne({ _id: STATE_ID });
    return raw ? ApplePhotosImportStateSchema.parse(raw) : null;
  }

  private async assertMediaReady(request: ApplePhotosSyncRequest) {
    const ids = Array.from(new Set(request.albums.flatMap((album) => album.photos.map((photo) => photo.mediaAssetId))));
    const ready = await this.readyMediaIds(ids);
    const unavailable = ids.filter((id) => !ready.has(id));
    if (unavailable.length) throw new ApplePhotosMediaUnavailableError(unavailable);
  }

  private async readyMediaIds(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    return new Set((await this.media.findByIds(Array.from(new Set(ids))))
      .filter((asset) => asset.status === 'ready' && asset.resourceType === 'image')
      .map((asset) => asset._id));
  }
}
