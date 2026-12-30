import { readCaptureMetadata } from '@/lib/arts/photo-file';

export type MediaUploadPhase = 'authorizing' | 'uploading' | 'finalizing';

type CloudinaryAuthorization = {
  uploadUrl: string;
  parameters: Record<string, string | number | boolean>;
};

export type UploadedMedia = {
  _id: string;
  originalFilename: string;
  width: number;
  height: number;
  format: string;
  resourceType: 'image' | 'video';
  status: 'ready';
};

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function normalizeTags(value: unknown): string[] {
  const tags = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : [];
  return tags.filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.trim()).filter(Boolean);
}

function normalizeVersion(value: unknown): unknown {
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return value;
}

function resourceTypeForMimeType(mimeType: string): 'image' | 'video' {
  if (['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].includes(mimeType)) return 'image';
  if (['video/mp4', 'video/quicktime', 'video/webm'].includes(mimeType)) return 'video';
  throw new Error('Choose a JPEG, PNG, WebP, HEIC, HEIF, MP4, MOV, or WebM file');
}

function toProviderResult(result: Record<string, unknown>) {
  const checksum = nonEmptyString(result.etag);
  return {
    providerAssetId: result.asset_id,
    providerPublicId: result.public_id,
    resourceType: result.resource_type,
    deliveryType: nonEmptyString(result.type) ?? 'upload',
    version: normalizeVersion(result.version),
    originalFilename: nonEmptyString(result.original_filename) ?? nonEmptyString(result.filename) ?? result.public_id,
    format: result.format,
    width: result.width,
    height: result.height,
    bytes: result.bytes,
    ...(checksum ? { checksum } : {}),
    tags: normalizeTags(result.tags),
    signature: result.signature,
  };
}

function responseErrorMessage(payload: unknown, fallback: string): string {
  const error = (payload as { error?: { message?: unknown; details?: unknown } } | null)?.error;
  const message = nonEmptyString(error?.message) ?? fallback;
  if (!Array.isArray(error?.details)) return message;

  const details = error.details
    .slice(0, 3)
    .map((detail) => {
      if (!detail || typeof detail !== 'object') return undefined;
      const issue = detail as { path?: unknown; message?: unknown };
      const path = Array.isArray(issue.path) ? issue.path.filter((part): part is string | number => typeof part === 'string' || typeof part === 'number').join('.') : '';
      const reason = nonEmptyString(issue.message);
      return path && reason ? `${path}: ${reason}` : reason;
    })
    .filter((detail): detail is string => Boolean(detail));
  return details.length ? `${message}: ${details.join('; ')}` : message;
}

async function sendToProvider(
  file: File,
  authorization: CloudinaryAuthorization,
  idempotencyKey: string,
  resourceType: 'image' | 'video',
): Promise<Record<string, unknown>> {
  // Start below Cloudinary's 100 MB single-request limit to leave room for
  // differences between decimal and binary size reporting.
  const chunked = resourceType === 'video' && file.size > 90_000_000;
  const chunkSize = 20 * 1024 * 1024;
  let result: Record<string, unknown> = {};
  for (let start = 0; start < file.size; start += chunked ? chunkSize : file.size) {
    const end = chunked ? Math.min(start + chunkSize, file.size) : file.size;
    const formData = new FormData();
    for (const [key, value] of Object.entries(authorization.parameters)) {
      formData.append(key, String(value));
    }
    formData.append('file', chunked ? file.slice(start, end) : file, file.name);
    const response = await fetch(authorization.uploadUrl, {
      method: 'POST',
      body: formData,
      ...(chunked ? { headers: {
        'X-Unique-Upload-Id': idempotencyKey,
        'Content-Range': `bytes ${start}-${end - 1}/${file.size}`,
      } } : {}),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(responseErrorMessage(payload, 'Cloudinary rejected the file'));
    result = payload as Record<string, unknown>;
  }
  if (result.done === false) throw new Error('Cloudinary did not finish processing the upload');
  return result;
}

function readBytes(file: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(new Uint8Array(reader.result));
      else reject(new Error('The file could not be read'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read'));
    reader.readAsArrayBuffer(file);
  });
}

export async function uploadMedia(
  file: File,
  options: {
    intendedJourneyId?: string;
    onPhase?: (phase: MediaUploadPhase) => void;
  } = {},
): Promise<UploadedMedia> {
  const idempotencyKey = crypto.randomUUID().replace(/-/g, '');
  const resourceType = resourceTypeForMimeType(file.type);
  options.onPhase?.('authorizing');
  const authorizationResponse = await fetch('/api/admin/media/upload-authorizations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: file.name,
      mimeType: file.type,
      bytes: file.size,
      idempotencyKey,
      intendedJourneyId: options.intendedJourneyId,
      resourceType,
    }),
  });
  const authorizationPayload = await authorizationResponse.json();
  if (!authorizationResponse.ok) {
    throw new Error(responseErrorMessage(authorizationPayload, 'Upload could not be prepared'));
  }
  const authorization = authorizationPayload.authorization as CloudinaryAuthorization;

  // The provider strips image metadata on upload, so read GPS for enrichment first.
  const { location } = resourceType === 'image'
    ? readCaptureMetadata(await readBytes(file))
    : {};

  options.onPhase?.('uploading');
  const providerPayload = await sendToProvider(file, authorization, idempotencyKey, resourceType);

  options.onPhase?.('finalizing');
  const body = JSON.stringify({
    idempotencyKey,
    result: toProviderResult(providerPayload),
    ...(location ? { captureLocation: location } : {}),
  });
  const maxAttempts = 3;
  let message = 'The upload needs finalizing again';
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let response: Response | undefined;
    let payload;
    try {
      response = await fetch('/api/admin/media/finalize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      payload = await response.json();
    } catch {
      message = 'The finalization service could not be reached or returned an unreadable response';
    }
    if (response?.ok && payload !== undefined) return payload.media as UploadedMedia;
    if (response && !response.ok) {
      message = responseErrorMessage(payload, 'The upload needs finalizing again');
      if (response.status < 500 || response.status >= 600) throw new Error(message);
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
    }
  }
  throw new Error(`The file uploaded but could not be finalized after ${maxAttempts} attempts. ${message}`);
}
