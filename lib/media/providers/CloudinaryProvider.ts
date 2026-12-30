import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

import {
  ExportReference,
  ExportReferenceSchema,
  ImageDeliveryInput,
  ImageDeliveryInputSchema,
  MediaProvider,
  ProviderAsset,
  ProviderAssetDeletionInput,
  ProviderAssetDeletionInputSchema,
  ProviderAssetPage,
  ProviderAssetPageSchema,
  ProviderAssetSchema,
  ProviderUploadResult,
  ProviderUploadResultSchema,
  ServerMediaUploadInput,
  STRIP_METADATA_TRANSFORMATION,
  UploadAuthorization,
  UploadAuthorizationSchema,
  UploadIntent,
  UploadIntentSchema,
  VideoDeliveryInput,
  VideoDeliveryInputSchema,
  VideoPosterInput,
  VideoPosterInputSchema,
} from './MediaProvider';

export const SUPPORTED_MEDIA_WIDTHS = [320, 480, 768, 1024, 1440, 1920] as const;

type SignatureAlgorithm = 'sha1' | 'sha256';
type CloudinaryScalar = string | number | boolean;

type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

export type CloudinaryProviderOptions = {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  uploadFolder?: string;
  maxUploadBytes?: number;
  maxVideoUploadBytes?: number;
  uploadTtlSeconds?: number;
  signatureAlgorithm?: SignatureAlgorithm;
  responseSignatureAlgorithm?: SignatureAlgorithm;
  fetch?: FetchLike;
  now?: () => Date;
};

type CloudinaryResource = {
  asset_id?: unknown;
  public_id?: unknown;
  resource_type?: unknown;
  type?: unknown;
  version?: unknown;
  original_filename?: unknown;
  filename?: unknown;
  format?: unknown;
  width?: unknown;
  height?: unknown;
  bytes?: unknown;
  etag?: unknown;
  tags?: unknown;
  image_metadata?: unknown;
  media_metadata?: unknown;
};

const CloudinaryUploadResponseSchema = z.object({
  asset_id: z.string().min(1),
  public_id: z.string().min(1),
  resource_type: z.literal('image'),
  type: z.string().optional(),
  version: z.number().int().nonnegative(),
  original_filename: z.string().optional(),
  filename: z.string().optional(),
  format: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  bytes: z.number().int().nonnegative(),
  etag: z.string().optional(),
  tags: z.array(z.string()).optional(),
}).passthrough();

export class MediaProviderError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(code: string, message: string, status?: number) {
    super(message);
    this.name = 'MediaProviderError';
    this.code = code;
    this.status = status;
  }
}

export function clampMediaWidth(requestedWidth: number): (typeof SUPPORTED_MEDIA_WIDTHS)[number] {
  if (!Number.isFinite(requestedWidth) || requestedWidth <= 0) {
    throw new MediaProviderError('INVALID_WIDTH', 'Media width must be a positive number');
  }

  return (
    SUPPORTED_MEDIA_WIDTHS.find((width) => width >= requestedWidth) ??
    SUPPORTED_MEDIA_WIDTHS[SUPPORTED_MEDIA_WIDTHS.length - 1]
  );
}

function encodePublicId(publicId: string): string {
  return publicId
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function positiveInteger(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return undefined;
  return value;
}

function mapCloudinaryResource(resource: CloudinaryResource): ProviderAsset {
  return ProviderAssetSchema.parse({
    providerAssetId: resource.asset_id,
    providerPublicId: resource.public_id,
    resourceType: resource.resource_type,
    deliveryType: resource.type ?? 'upload',
    version: positiveInteger(resource.version),
    originalFilename: resource.original_filename ?? resource.filename ?? resource.public_id,
    format: resource.format,
    width: resource.width,
    height: resource.height,
    bytes: resource.bytes,
    checksum: typeof resource.etag === 'string' && resource.etag ? resource.etag : undefined,
    tags: Array.isArray(resource.tags) ? resource.tags : [],
  });
}

function serializeSignatureParameters(parameters: Record<string, CloudinaryScalar>): string {
  return Object.entries(parameters)
    .filter(([, value]) => value !== '' && value !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, value]) => `${key}=${String(value)}`)
    .join('&');
}

function createSignature(
  parameters: Record<string, CloudinaryScalar>,
  secret: string,
  algorithm: SignatureAlgorithm,
): string {
  return createHash(algorithm)
    .update(`${serializeSignatureParameters(parameters)}${secret}`)
    .digest('hex');
}

function transformNumber(value: number): string {
  return Number(value.toFixed(4)).toString();
}

function buildImageTransformations(input: ImageDeliveryInput): string[] {
  const width = clampMediaWidth(input.width);
  const transformations = ['f_auto,q_auto'];

  if (input.crop?.mode === 'manual' && input.crop.rect) {
    const x = Math.round(input.crop.rect.x * input.sourceWidth);
    const y = Math.round(input.crop.rect.y * input.sourceHeight);
    const cropWidth = Math.max(1, Math.round(input.crop.rect.width * input.sourceWidth));
    const cropHeight = Math.max(1, Math.round(input.crop.rect.height * input.sourceHeight));
    transformations.push(`c_crop,x_${x},y_${y},w_${cropWidth},h_${cropHeight}`);
  } else if (input.crop?.mode === 'focal-fill' && input.crop.aspectRatio) {
    const focalPoint = input.crop.focalPoint ?? { x: 0.5, y: 0.5 };
    const x = Math.round(focalPoint.x * input.sourceWidth);
    const y = Math.round(focalPoint.y * input.sourceHeight);
    const zoom = input.crop.zoom ? `,z_${transformNumber(input.crop.zoom)}` : '';
    transformations.push(
      `c_fill,ar_${transformNumber(input.crop.aspectRatio)},g_xy_center,x_${x},y_${y}${zoom}`,
    );
  }

  transformations.push(`c_limit,w_${width}`);
  return transformations;
}

export class CloudinaryProvider implements MediaProvider {
  private readonly cloudName: string;
  private readonly apiKey: string;
  private readonly apiSecret: string;
  private readonly uploadFolder: string;
  private readonly maxUploadBytes: number;
  private readonly maxVideoUploadBytes: number;
  private readonly uploadTtlSeconds: number;
  private readonly signatureAlgorithm: SignatureAlgorithm;
  private readonly responseSignatureAlgorithm: SignatureAlgorithm;
  private readonly fetcher: FetchLike;
  private readonly now: () => Date;

  constructor(options: CloudinaryProviderOptions) {
    this.cloudName = options.cloudName.trim();
    this.apiKey = options.apiKey.trim();
    this.apiSecret = options.apiSecret;
    this.uploadFolder = options.uploadFolder?.trim() || 'journey-editor';
    this.maxUploadBytes = options.maxUploadBytes ?? 20 * 1024 * 1024;
    this.maxVideoUploadBytes = options.maxVideoUploadBytes ?? 250 * 1024 * 1024;
    this.uploadTtlSeconds = options.uploadTtlSeconds ?? 5 * 60;
    this.signatureAlgorithm = options.signatureAlgorithm ?? 'sha256';
    this.responseSignatureAlgorithm = options.responseSignatureAlgorithm ?? 'sha1';
    this.fetcher = options.fetch ?? fetch;
    this.now = options.now ?? (() => new Date());

    if (!this.cloudName || !this.apiKey || !this.apiSecret) {
      throw new MediaProviderError(
        'INVALID_CONFIGURATION',
        'Cloudinary cloud name, API key, and API secret are required',
      );
    }
    if (!Number.isInteger(this.maxUploadBytes) || this.maxUploadBytes <= 0) {
      throw new MediaProviderError('INVALID_CONFIGURATION', 'Maximum upload size must be positive');
    }
    if (!Number.isInteger(this.maxVideoUploadBytes) || this.maxVideoUploadBytes <= 0) {
      throw new MediaProviderError('INVALID_CONFIGURATION', 'Maximum video upload size must be positive');
    }
    if (!Number.isInteger(this.uploadTtlSeconds) || this.uploadTtlSeconds <= 0) {
      throw new MediaProviderError('INVALID_CONFIGURATION', 'Upload TTL must be positive');
    }
  }

  async createUploadAuthorization(intent: UploadIntent): Promise<UploadAuthorization> {
    const parsedIntent = UploadIntentSchema.parse(intent);
    const maxBytes = parsedIntent.resourceType === 'video' ? this.maxVideoUploadBytes : this.maxUploadBytes;
    if (parsedIntent.bytes > maxBytes) {
      throw new MediaProviderError(
        'UPLOAD_TOO_LARGE',
        `${parsedIntent.resourceType === 'video' ? 'Video' : 'Image'} exceeds the configured ${maxBytes}-byte upload limit`,
      );
    }

    const timestamp = Math.floor(this.now().getTime() / 1_000);
    const tags = `upload-session-${parsedIntent.idempotencyKey}`;
    const signedParameters = {
      allowed_formats: parsedIntent.resourceType === 'video' ? 'mp4,mov,webm' : 'jpg,jpeg,png,webp,heic,heif',
      folder: this.uploadFolder,
      overwrite: false,
      tags,
      timestamp,
      unique_filename: true,
      use_filename: false,
      ...(parsedIntent.resourceType === 'image' ? { transformation: STRIP_METADATA_TRANSFORMATION } : {}),
    };

    return UploadAuthorizationSchema.parse({
      provider: 'cloudinary',
      uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(this.cloudName)}/${parsedIntent.resourceType}/upload`,
      expiresAt: new Date((timestamp + this.uploadTtlSeconds) * 1_000).toISOString(),
      parameters: {
        api_key: this.apiKey,
        ...signedParameters,
        signature: createSignature(signedParameters, this.apiSecret, this.signatureAlgorithm),
      },
    });
  }

  async uploadBuffer(input: ServerMediaUploadInput): Promise<ProviderAsset> {
    if (!input.bytes.byteLength) {
      throw new MediaProviderError('EMPTY_UPLOAD', 'The uploaded image is empty');
    }
    if (input.bytes.byteLength > this.maxUploadBytes) {
      throw new MediaProviderError('UPLOAD_TOO_LARGE', 'The image exceeds the configured upload limit');
    }

    const timestamp = Math.floor(this.now().getTime() / 1_000);
    const signedParameters: Record<string, CloudinaryScalar> = {
      allowed_formats: 'jpg,jpeg,png,webp,heic',
      folder: this.uploadFolder,
      overwrite: false,
      tags: input.tags.join(','),
      timestamp,
      transformation: STRIP_METADATA_TRANSFORMATION,
      unique_filename: true,
      use_filename: false,
    };
    const formData = new FormData();
    for (const [key, value] of Object.entries(signedParameters)) {
      formData.set(key, String(value));
    }
    formData.set('api_key', this.apiKey);
    formData.set('signature', createSignature(signedParameters, this.apiSecret, this.signatureAlgorithm));
    formData.set(
      'file',
      new Blob([Buffer.from(input.bytes)], { type: input.mimeType }),
      input.filename,
    );

    const url = `https://api.cloudinary.com/v1_1/${encodeURIComponent(this.cloudName)}/image/upload`;
    const response = await this.fetcher(url, {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(25_000),
    });
    if (!response.ok) {
      throw new MediaProviderError('UPLOAD_FAILED', 'Cloudinary image upload failed', response.status);
    }
    let responseData: unknown;
    try {
      responseData = await response.json();
    } catch {
      throw new MediaProviderError('INVALID_UPLOAD_RESPONSE', 'Cloudinary returned an invalid upload response');
    }
    const result = CloudinaryUploadResponseSchema.safeParse(responseData);
    if (!result.success) {
      throw new MediaProviderError('INVALID_UPLOAD_RESPONSE', 'Cloudinary returned an invalid upload response');
    }
    return mapCloudinaryResource(result.data);
  }

  /**
   * Cloudinary signs upload responses over public_id and version. Routes may
   * use this inexpensive check before (or in addition to) inspectAsset.
   */
  verifyUploadResult(result: ProviderUploadResult): boolean {
    const parsedResult = ProviderUploadResultSchema.parse(result);
    const expected = createSignature(
      {
        public_id: parsedResult.providerPublicId,
        version: parsedResult.version,
      },
      this.apiSecret,
      this.responseSignatureAlgorithm,
    );

    const expectedBytes = Buffer.from(expected, 'utf8');
    const actualBytes = Buffer.from(parsedResult.signature, 'utf8');
    return expectedBytes.length === actualBytes.length && timingSafeEqual(expectedBytes, actualBytes);
  }

  buildImageUrl(unparsedInput: ImageDeliveryInput): string {
    const input = ImageDeliveryInputSchema.parse(unparsedInput);
    const transformations = buildImageTransformations(input).join('/');
    const version = input.version === undefined ? '' : `v${input.version}/`;
    const publicId = encodePublicId(input.providerPublicId);
    return `https://res.cloudinary.com/${encodeURIComponent(this.cloudName)}/image/upload/${transformations}/${version}${publicId}`;
  }

  buildVideoUrl(unparsedInput: VideoDeliveryInput): string {
    const input = VideoDeliveryInputSchema.parse(unparsedInput);
    const width = clampMediaWidth(input.width);
    const version = input.version === undefined ? '' : `v${input.version}/`;
    const publicId = encodePublicId(input.providerPublicId);
    return `https://res.cloudinary.com/${encodeURIComponent(this.cloudName)}/video/upload/f_${input.format},q_auto/c_limit,w_${width}/${version}${publicId}.${input.format}`;
  }

  buildVideoPosterUrl(unparsedInput: VideoPosterInput): string {
    const input = VideoPosterInputSchema.parse(unparsedInput);
    const width = clampMediaWidth(input.width);
    const version = input.version === undefined ? '' : `v${input.version}/`;
    const publicId = encodePublicId(input.providerPublicId);
    return `https://res.cloudinary.com/${encodeURIComponent(this.cloudName)}/video/upload/so_0,f_jpg,q_auto/c_limit,w_${width}/${version}${publicId}.jpg`;
  }

  async inspectAsset(providerAssetId: string): Promise<ProviderAsset> {
    const assetId = zodNonEmpty(providerAssetId, 'providerAssetId');
    const url = `https://api.cloudinary.com/v1_1/${encodeURIComponent(this.cloudName)}/resources/${encodeURIComponent(assetId)}`;
    const response = await this.fetcher(url, {
      headers: this.authorizationHeaders(),
      signal: AbortSignal.timeout(25_000),
    });
    if (!response.ok) {
      throw new MediaProviderError(
        'ASSET_INSPECTION_FAILED',
        'Cloudinary asset inspection failed',
        response.status,
      );
    }
    return mapCloudinaryResource((await response.json()) as CloudinaryResource);
  }

  async getAssetMetadata(providerAssetId: string): Promise<Record<string, unknown>> {
    const assetId = zodNonEmpty(providerAssetId, 'providerAssetId');
    // The by-asset-ID Admin API route names this option image_metadata; Cloudinary
    // retains it for this endpoint even though media_metadata is preferred elsewhere.
    const url = `https://api.cloudinary.com/v1_1/${encodeURIComponent(this.cloudName)}/resources/${encodeURIComponent(assetId)}?image_metadata=true`;
    const response = await this.fetcher(url, {
      headers: this.authorizationHeaders(),
      signal: AbortSignal.timeout(25_000),
    });
    if (!response.ok) {
      throw new MediaProviderError('ASSET_METADATA_FAILED', 'Cloudinary asset metadata lookup failed', response.status);
    }
    const resource = await response.json() as CloudinaryResource;
    const metadata = resource.image_metadata ?? resource.media_metadata;
    return metadata && typeof metadata === 'object' ? metadata as Record<string, unknown> : {};
  }

  buildAnalysisImageUrl(asset: ProviderAsset): string {
    const version = asset.version === undefined ? '' : `v${asset.version}/`;
    return `https://res.cloudinary.com/${encodeURIComponent(this.cloudName)}/image/upload/f_jpg,q_auto,c_limit,w_1280/${version}${encodePublicId(asset.providerPublicId)}.jpg`;
  }

  async deleteAsset(unparsedInput: ProviderAssetDeletionInput): Promise<void> {
    const input = ProviderAssetDeletionInputSchema.parse(unparsedInput);
    const timestamp = Math.floor(this.now().getTime() / 1_000);
    const signedParameters: Record<string, CloudinaryScalar> = {
      public_id: input.providerPublicId,
      timestamp,
      type: input.deliveryType,
      invalidate: true,
    };
    const body = new URLSearchParams({
      ...Object.fromEntries(
        Object.entries(signedParameters).map(([key, value]) => [key, String(value)]),
      ),
      api_key: this.apiKey,
      signature: createSignature(signedParameters, this.apiSecret, this.signatureAlgorithm),
    });
    const url = `https://api.cloudinary.com/v1_1/${encodeURIComponent(this.cloudName)}/${input.resourceType}/destroy`;
    const response = await this.fetcher(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!response.ok) {
      throw new MediaProviderError('ASSET_DELETION_FAILED', 'Cloudinary asset deletion failed', response.status);
    }

    const result = (await response.json()) as { result?: unknown };
    if (result.result !== 'ok' && result.result !== 'not found') {
      throw new MediaProviderError('ASSET_DELETION_FAILED', 'Cloudinary asset deletion failed');
    }
  }

  async listAssets(cursor?: string, resourceType?: 'image' | 'video'): Promise<ProviderAssetPage> {
    const body: Record<string, unknown> = {
      expression: resourceType === 'video'
        ? 'resource_type:video AND type:upload AND width>0 AND height>0'
        : resourceType === 'image'
          ? 'resource_type:image AND type:upload'
          : '(resource_type:image OR resource_type:video) AND type:upload',
      max_results: 100,
      sort_by: [{ created_at: 'desc' }],
    };
    if (cursor) body.next_cursor = zodNonEmpty(cursor, 'cursor');

    const url = `https://api.cloudinary.com/v1_1/${encodeURIComponent(this.cloudName)}/resources/search`;
    const response = await this.fetcher(url, {
      method: 'POST',
      headers: {
        ...this.authorizationHeaders(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new MediaProviderError('ASSET_LIST_FAILED', 'Cloudinary asset listing failed', response.status);
    }

    const data = (await response.json()) as { resources?: CloudinaryResource[]; next_cursor?: unknown };
    return ProviderAssetPageSchema.parse({
      assets: (data.resources ?? []).map(mapCloudinaryResource),
      nextCursor: typeof data.next_cursor === 'string' ? data.next_cursor : undefined,
    });
  }

  async getOriginalExportReference(providerAssetId: string): Promise<ExportReference> {
    const asset = await this.inspectAsset(providerAssetId);
    const version = asset.version === undefined ? '' : `v${asset.version}/`;
    const extension = encodeURIComponent(asset.format);
    return ExportReferenceSchema.parse({
      providerAssetId: asset.providerAssetId,
      providerPublicId: asset.providerPublicId,
      resourceType: asset.resourceType,
      url: `https://res.cloudinary.com/${encodeURIComponent(this.cloudName)}/${asset.resourceType}/upload/${version}${encodePublicId(asset.providerPublicId)}.${extension}`,
    });
  }

  private authorizationHeaders(): HeadersInit {
    return {
      Authorization: `Basic ${Buffer.from(`${this.apiKey}:${this.apiSecret}`).toString('base64')}`,
    };
  }
}

function zodNonEmpty(value: string, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new MediaProviderError('INVALID_INPUT', `${field} is required`);
  }
  return value.trim();
}
