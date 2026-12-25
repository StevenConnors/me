import { describe, expect, it } from 'vitest';

import { CloudinaryProvider } from '@/lib/media/providers/CloudinaryProvider';
import { E2EMediaProvider } from '@/lib/media/providers/E2EMediaProvider';

const uploadInput = {
  filename: 'museum.jpg',
  mimeType: 'image/jpeg',
  bytes: Buffer.from('image bytes'),
  tags: ['arts-inbox'],
};

describe('server-side art image upload providers', () => {
  it('uploads through the E2E provider without Cloudinary credentials', async () => {
    const asset = await new E2EMediaProvider().uploadBuffer(uploadInput);

    expect(asset).toMatchObject({
      resourceType: 'image',
      originalFilename: 'museum.jpg',
      format: 'jpg',
      bytes: uploadInput.bytes.byteLength,
      tags: ['arts-inbox'],
    });
  });

  it('sends a signed multipart image upload to Cloudinary', async () => {
    let capturedForm: FormData | undefined;
    const provider = new CloudinaryProvider({
      cloudName: 'test-cloud',
      apiKey: 'public-key',
      apiSecret: 'server-secret',
      fetch: async (_url, init) => {
        if (!(init?.body instanceof FormData)) throw new Error('Expected a multipart upload form');
        capturedForm = init.body;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            asset_id: 'cloudinary-asset',
            public_id: 'arts/museum',
            resource_type: 'image',
            type: 'upload',
            version: 12,
            original_filename: 'museum',
            format: 'jpg',
            width: 1200,
            height: 800,
            bytes: uploadInput.bytes.byteLength,
            tags: ['arts-inbox'],
          }),
        };
      },
    });

    const asset = await provider.uploadBuffer(uploadInput);

    expect(asset).toMatchObject({
      providerAssetId: 'cloudinary-asset',
      providerPublicId: 'arts/museum',
      tags: ['arts-inbox'],
    });
    expect(capturedForm?.get('api_key')).toBe('public-key');
    expect(capturedForm?.get('signature')).toEqual(expect.any(String));
    expect(capturedForm?.get('tags')).toBe('arts-inbox');
    expect(capturedForm?.get('file')).toBeInstanceOf(File);
    expect(capturedForm?.get('file')).not.toBeNull();
  });
});
