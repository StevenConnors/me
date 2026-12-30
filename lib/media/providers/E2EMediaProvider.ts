import { createHash, randomUUID } from 'node:crypto';

import {
  ExportReferenceSchema,
  ImageDeliveryInputSchema,
  ProviderAssetDeletionInputSchema,
  ProviderAssetPageSchema,
  ProviderAssetSchema,
  ProviderUploadResultSchema,
  STRIP_METADATA_TRANSFORMATION,
  UploadAuthorizationSchema,
  UploadIntentSchema,
  VideoDeliveryInputSchema,
  VideoPosterInputSchema,
  type ExportReference,
  type ImageDeliveryInput,
  type MediaProvider,
  type ProviderAsset,
  type ProviderAssetDeletionInput,
  type ProviderAssetPage,
  type ProviderUploadResult,
  type ServerMediaUploadInput,
  type UploadAuthorization,
  type UploadIntent,
  type VideoDeliveryInput,
  type VideoPosterInput,
} from './MediaProvider';

const TEST_SIGNATURE = 'e2e-upload-signature';
const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
const E2E_BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3001';
const JPEG_FRAME_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

type E2EUploadedImage = {
  dataUrl: string;
  width: number;
  height: number;
};

declare global {
  var __journeyEditorE2EUploadedImages: Map<string, E2EUploadedImage> | undefined;
}

const uploadedImages = globalThis.__journeyEditorE2EUploadedImages
  ??= new Map<string, E2EUploadedImage>();

function jpegDimensions(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;

  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset];
    offset += 1;
    if (marker === undefined || marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    const length = ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
    if (length < 2 || offset + length > bytes.length) break;
    if (JPEG_FRAME_MARKERS.has(marker) && length >= 7) {
      const height = ((bytes[offset + 3] ?? 0) << 8) | (bytes[offset + 4] ?? 0);
      const width = ((bytes[offset + 5] ?? 0) << 8) | (bytes[offset + 6] ?? 0);
      if (width > 0 && height > 0) return { width, height };
    }
    offset += length;
  }
  return undefined;
}

function imageDimensions(bytes: Uint8Array, mimeType: string): { width: number; height: number } {
  if (
    mimeType === 'image/png'
    && bytes.length >= 24
    && bytes[0] === 0x89
    && bytes[1] === 0x50
    && bytes[2] === 0x4e
    && bytes[3] === 0x47
  ) {
    const width = (((bytes[16] ?? 0) << 24) | ((bytes[17] ?? 0) << 16) | ((bytes[18] ?? 0) << 8) | (bytes[19] ?? 0)) >>> 0;
    const height = (((bytes[20] ?? 0) << 24) | ((bytes[21] ?? 0) << 16) | ((bytes[22] ?? 0) << 8) | (bytes[23] ?? 0)) >>> 0;
    if (width > 0 && height > 0) return { width, height };
  }
  if (mimeType === 'image/jpeg') {
    const dimensions = jpegDimensions(bytes);
    if (dimensions) return dimensions;
  }
  return { width: 1, height: 1 };
}

/**
 * A server-only provider for local browser tests. It is selected exclusively
 * through E2E_TEST_MODE and never makes a network request or stores files.
 */
export class E2EMediaProvider implements MediaProvider {
  async createUploadAuthorization(unparsedIntent: UploadIntent): Promise<UploadAuthorization> {
    const intent = UploadIntentSchema.parse(unparsedIntent);
    return UploadAuthorizationSchema.parse({
      provider: 'cloudinary',
      uploadUrl: `${E2E_BASE_URL}/api/e2e/media-upload?resourceType=${intent.resourceType}`,
      expiresAt: '2099-01-01T00:00:00.000Z',
      parameters: {
        api_key: 'e2e',
        timestamp: 1,
        signature: TEST_SIGNATURE,
        folder: 'e2e',
        tags: `upload-session-${intent.idempotencyKey}`,
        allowed_formats: intent.resourceType === 'video' ? 'mp4,mov,webm' : 'jpg,jpeg,png,webp,heic,heif',
        overwrite: false,
        unique_filename: true,
        use_filename: false,
        ...(intent.resourceType === 'image' ? { transformation: STRIP_METADATA_TRANSFORMATION } : {}),
      },
    });
  }

  async uploadBuffer(input: ServerMediaUploadInput): Promise<ProviderAsset> {
    const extensionByMimeType: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/heic': 'heic',
      'image/webp': 'webp',
    };
    const providerPublicId = `e2e/arts/${randomUUID()}`;
    const bytes = Buffer.from(input.bytes);
    const dimensions = imageDimensions(bytes, input.mimeType);
    uploadedImages.set(providerPublicId, {
      dataUrl: `data:${input.mimeType};base64,${bytes.toString('base64')}`,
      ...dimensions,
    });
    return ProviderAssetSchema.parse({
      providerAssetId: `e2e-arts-${randomUUID()}`,
      providerPublicId,
      resourceType: 'image',
      deliveryType: 'upload',
      version: 1,
      originalFilename: input.filename,
      format: extensionByMimeType[input.mimeType],
      ...dimensions,
      bytes: input.bytes.byteLength,
      checksum: createHash('sha256').update(input.bytes).digest('hex'),
      tags: input.tags,
    });
  }

  verifyUploadResult(unparsedResult: ProviderUploadResult): boolean {
    const result = ProviderUploadResultSchema.parse(unparsedResult);
    return result.signature === TEST_SIGNATURE && result.providerAssetId.startsWith('e2e-');
  }

  async inspectAsset(providerAssetId: string): Promise<ProviderAsset> {
    const id = providerAssetId.trim();
    const encodedFilename = id.split('~')[1];
    const filename = encodedFilename ? decodeURIComponent(encodedFilename) : undefined;
    return ProviderAssetSchema.parse({
      providerAssetId: id,
      providerPublicId: `e2e/${id}`,
      resourceType: id.startsWith('e2e-video-') ? 'video' : 'image',
      deliveryType: 'upload',
      version: 1,
      originalFilename: filename ?? (id.startsWith('e2e-video-') ? 'sample-video.mp4' : 'sample-image.png'),
      format: id.startsWith('e2e-video-') ? 'mp4' : 'png',
      width: 1,
      height: 1,
      bytes: 68,
      checksum: 'e2e-checksum',
      tags: [],
    });
  }

  async getAssetMetadata(providerAssetId: string): Promise<Record<string, unknown>> {
    const encodedFilename = providerAssetId.split('~')[1];
    const filename = encodedFilename ? decodeURIComponent(encodedFilename) : '';
    if (filename === 'gps-eg-fixture.png') {
      return { GPSLatitude: 30.0444, GPSLatitudeRef: 'N', GPSLongitude: 31.2357, GPSLongitudeRef: 'E' };
    }
    if (filename === 'gps-us-fixture.png') {
      return { GPSLatitude: 37.7749, GPSLatitudeRef: 'N', GPSLongitude: '122.4194', GPSLongitudeRef: 'W' };
    }
    if (filename === 'metadata-failure-fixture.png') {
      throw new Error('E2E asset metadata lookup failed');
    }
    return {};
  }

  async deleteAsset(unparsedInput: ProviderAssetDeletionInput): Promise<void> {
    const input = ProviderAssetDeletionInputSchema.parse(unparsedInput);
    uploadedImages.delete(input.providerPublicId);
  }

  buildImageUrl(unparsedInput: ImageDeliveryInput): string {
    const input = ImageDeliveryInputSchema.parse(unparsedInput);
    return uploadedImages.get(input.providerPublicId)?.dataUrl ?? TRANSPARENT_PIXEL;
  }

  buildVideoUrl(unparsedInput: VideoDeliveryInput): string {
    VideoDeliveryInputSchema.parse(unparsedInput);
    return 'https://e2e.invalid/media.mp4';
  }

  buildVideoPosterUrl(unparsedInput: VideoPosterInput): string {
    VideoPosterInputSchema.parse(unparsedInput);
    return TRANSPARENT_PIXEL;
  }

  async listAssets(cursor?: string, resourceType?: 'image' | 'video'): Promise<ProviderAssetPage> {
    return ProviderAssetPageSchema.parse({ assets: !cursor && resourceType === 'video' ? [{
      providerAssetId: 'e2e-existing-video',
      providerPublicId: 'e2e/existing-video',
      resourceType: 'video',
      deliveryType: 'upload',
      version: 1,
      originalFilename: 'existing-video.mp4',
      format: 'mp4',
      width: 640,
      height: 360,
      bytes: 1024,
      tags: [],
    }] : [] });
  }

  async getOriginalExportReference(providerAssetId: string): Promise<ExportReference> {
    const asset = await this.inspectAsset(providerAssetId);
    return ExportReferenceSchema.parse({
      providerAssetId: asset.providerAssetId,
      providerPublicId: asset.providerPublicId,
      resourceType: asset.resourceType,
      url: 'https://e2e.invalid/media.png',
    });
  }
}
