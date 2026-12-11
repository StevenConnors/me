import { describe, expect, it } from 'vitest';

import cloudinaryImageLoader, { clampLoaderWidth } from '@/lib/media/next-image-loader';

describe('cloudinaryImageLoader', () => {
  it('rewrites c_limit width segments on Cloudinary image URLs', () => {
    const src = 'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/c_limit,w_768/v1700/folder/photo';
    expect(cloudinaryImageLoader({ src, width: 384 })).toBe(
      'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/c_limit,w_480/v1700/folder/photo',
    );
    expect(cloudinaryImageLoader({ src, width: 1200 })).toBe(
      'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/c_limit,w_1440/v1700/folder/photo',
    );
  });

  it('rewrites c_limit width segments on Cloudinary video poster URLs', () => {
    const src = 'https://res.cloudinary.com/demo/video/upload/so_0,f_jpg,q_auto/c_limit,w_768/v1700/clip.jpg';
    expect(cloudinaryImageLoader({ src, width: 640 })).toBe(
      'https://res.cloudinary.com/demo/video/upload/so_0,f_jpg,q_auto/c_limit,w_640/v1700/clip.jpg',
    );
  });

  it('inserts responsive transforms for raw Cloudinary image upload URLs', () => {
    const src = 'https://res.cloudinary.com/demo/image/upload/v1700/folder/photo.jpg';
    expect(cloudinaryImageLoader({ src, width: 500 })).toBe(
      'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/c_limit,w_640/v1700/folder/photo.jpg',
    );
  });

  it('returns non-Cloudinary URLs unchanged', () => {
    expect(cloudinaryImageLoader({ src: '/api/e2e/media/photo.png', width: 640 })).toBe(
      '/api/e2e/media/photo.png',
    );
    expect(cloudinaryImageLoader({ src: 'https://example.com/photo.jpg', width: 640 })).toBe(
      'https://example.com/photo.jpg',
    );
  });

  it('clamps requested widths to the discrete loader ladder', () => {
    expect(clampLoaderWidth(0)).toBe(320);
    expect(clampLoaderWidth(200)).toBe(320);
    expect(clampLoaderWidth(480)).toBe(480);
    expect(clampLoaderWidth(4000)).toBe(1920);
  });
});
