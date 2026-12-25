import { createHash } from 'node:crypto';

import { NextResponse } from 'next/server';
import { ObjectId } from 'mongodb';
import { ZodError } from 'zod';

import { apiError, requireAuthorOrImportApi } from '@/lib/http/admin-api';
import { ArtsRepository } from '@/lib/arts/repository';
import {
  ArtPhotoSchema,
  ArtPhotoUploadMetadataSchema,
  type ArtPhoto,
  type ArtPhotoUploadMetadata,
} from '@/lib/arts/schemas';
import { getCloudinaryMediaProvider } from '@/lib/media/provider';
import { MediaProviderError } from '@/lib/media/providers/CloudinaryProvider';
import { MediaAssetSchema } from '@/lib/media/schemas';
import type { ProviderAsset } from '@/lib/media/providers/MediaProvider';

export const runtime = 'nodejs';

const MAX_ART_IMAGE_BYTES = 4 * 1024 * 1024;
const ACCEPTED_ART_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/webp',
]);

function formString(formData: FormData, field: string): string | undefined {
  const value = formData.get(field);
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function createArtPhoto(
  existing: ArtPhoto | null,
  mediaAssetId: string,
  checksum: string,
  metadata: ArtPhotoUploadMetadata,
  now: Date,
): ArtPhoto {
  const takenAt = metadata.takenAt ?? existing?.takenAt;
  const location = metadata.location ?? existing?.location;
  const album = metadata.album ?? existing?.album;
  const batchId = metadata.batchId ?? existing?.batchId;

  return ArtPhotoSchema.parse({
    _id: existing?._id ?? new ObjectId().toHexString(),
    mediaAssetId,
    checksum,
    ...(takenAt ? { takenAt } : {}),
    ...(location ? { location } : {}),
    ...(album ? { album } : {}),
    ...(batchId ? { batchId } : {}),
    status: 'pending',
    createdAt: existing?.createdAt ?? now,
  });
}

async function removeUploadedAsset(
  provider: ReturnType<typeof getCloudinaryMediaProvider>,
  asset: ProviderAsset,
): Promise<void> {
  try {
    await provider.deleteAsset({
      providerPublicId: asset.providerPublicId,
      resourceType: asset.resourceType,
      deliveryType: asset.deliveryType,
    });
  } catch (error) {
    console.error('Unable to remove unpersisted art upload from the media provider', error);
  }
}

export async function POST(request: Request) {
  const authorization = await requireAuthorOrImportApi(request);
  if (authorization.response) return authorization.response;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return apiError('INVALID_ART_UPLOAD', 'A multipart image upload is required', 400);
  }

  const file = formData.get('file');
  if (!(file instanceof File)) {
    return apiError('ART_IMAGE_REQUIRED', 'Choose an image to upload', 400);
  }
  if (!file.name.trim() || file.name.length > 255) {
    return apiError('INVALID_ART_FILENAME', 'Image filenames must be 1 to 255 characters', 400);
  }
  if (!ACCEPTED_ART_IMAGE_TYPES.has(file.type)) {
    return apiError('UNSUPPORTED_ART_IMAGE', 'Use a JPEG, PNG, HEIC, or WebP image', 400);
  }
  if (!file.size) {
    return apiError('EMPTY_ART_IMAGE', 'The image is empty', 400);
  }
  if (file.size > MAX_ART_IMAGE_BYTES) {
    return apiError('ART_IMAGE_TOO_LARGE', 'Art photos must be 4 MB or smaller', 413);
  }

  let uploadedAsset: ProviderAsset | undefined;
  let provider: ReturnType<typeof getCloudinaryMediaProvider> | undefined;
  let persisted = false;
  try {
    const latitude = formString(formData, 'latitude');
    const longitude = formString(formData, 'longitude');
    const metadata = ArtPhotoUploadMetadataSchema.parse({
      ...(formString(formData, 'takenAt') ? { takenAt: formString(formData, 'takenAt') } : {}),
      ...(latitude !== undefined || longitude !== undefined
        ? { location: { latitude: Number(latitude), longitude: Number(longitude) } }
        : {}),
      ...(formString(formData, 'album') ? { album: formString(formData, 'album') } : {}),
      ...(formString(formData, 'batchId') ? { batchId: formString(formData, 'batchId') } : {}),
    });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const checksum = createHash('sha256').update(bytes).digest('hex');
    const repository = await ArtsRepository.connect();
    const duplicate = await repository.findPhotoByChecksum(checksum);
    let missingMediaPhoto: ArtPhoto | null = null;
    if (duplicate) {
      if (await repository.hasMediaAsset(duplicate.mediaAssetId)) {
        return NextResponse.json(
          { photoId: duplicate._id, mediaAssetId: duplicate.mediaAssetId },
          { status: 200 },
        );
      }
      missingMediaPhoto = duplicate;
    }

    provider = getCloudinaryMediaProvider();
    uploadedAsset = await provider.uploadBuffer({
      filename: file.name,
      mimeType: file.type,
      bytes,
      tags: ['arts-inbox'],
    });

    const now = new Date();
    const takenAt = metadata.takenAt ?? missingMediaPhoto?.takenAt;
    const location = metadata.location ?? missingMediaPhoto?.location;
    const mediaAsset = MediaAssetSchema.parse({
      _id: new ObjectId().toHexString(),
      schemaVersion: 1,
      provider: 'cloudinary',
      providerAssetId: uploadedAsset.providerAssetId,
      providerPublicId: uploadedAsset.providerPublicId,
      resourceType: uploadedAsset.resourceType,
      deliveryType: uploadedAsset.deliveryType,
      version: uploadedAsset.version,
      originalFilename: uploadedAsset.originalFilename,
      format: uploadedAsset.format,
      width: uploadedAsset.width,
      height: uploadedAsset.height,
      bytes: uploadedAsset.bytes,
      ...(uploadedAsset.checksum ? { checksum: uploadedAsset.checksum } : {}),
      tags: ['arts-inbox'],
      ...(takenAt ? { captureDate: takenAt.slice(0, 10) } : {}),
      showInPhotos: false,
      ...(location ? { privateMetadata: { originalLocation: location } } : {}),
      status: 'ready',
      createdAt: now,
      updatedAt: now,
    });
    const photo = createArtPhoto(missingMediaPhoto, mediaAsset._id, checksum, metadata, now);
    if (missingMediaPhoto) {
      const restoredPhoto = await repository.restoreMissingMediaPhoto(
        missingMediaPhoto,
        photo,
        mediaAsset,
      );
      persisted = true;
      return NextResponse.json(
        { photoId: restoredPhoto._id, mediaAssetId: restoredPhoto.mediaAssetId },
        { status: 201 },
      );
    }

    const result = await repository.insertUploadedPhoto(photo, mediaAsset);
    if (!result.created) {
      if (!(await repository.hasMediaAsset(result.photo.mediaAssetId))) {
        const restoredPhoto = createArtPhoto(result.photo, mediaAsset._id, checksum, metadata, now);
        const persistedPhoto = await repository.restoreMissingMediaPhoto(
          result.photo,
          restoredPhoto,
          mediaAsset,
        );
        persisted = true;
        return NextResponse.json(
          { photoId: persistedPhoto._id, mediaAssetId: persistedPhoto.mediaAssetId },
          { status: 201 },
        );
      }
      await removeUploadedAsset(provider, uploadedAsset);
      return NextResponse.json(
        { photoId: result.photo._id, mediaAssetId: result.photo.mediaAssetId },
        { status: 200 },
      );
    }

    persisted = true;
    return NextResponse.json(
      { photoId: result.photo._id, mediaAssetId: result.photo.mediaAssetId },
      { status: 201 },
    );
  } catch (error) {
    if (uploadedAsset && provider && !persisted) {
      await removeUploadedAsset(provider, uploadedAsset);
    }
    if (error instanceof ZodError) {
      return apiError('INVALID_ART_UPLOAD', 'Art upload metadata is invalid', 400, error.issues);
    }
    if (error instanceof MediaProviderError) {
      return apiError(error.code, error.message, 502);
    }
    console.error('Unable to upload art photo', error);
    return apiError('ART_UPLOAD_FAILED', 'Unable to save this art photo right now', 503);
  }
}
