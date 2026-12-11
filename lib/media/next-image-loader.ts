import type { ImageLoaderProps } from 'next/image';

export const CLOUDINARY_LOADER_WIDTHS = [320, 480, 640, 768, 1024, 1440, 1920] as const;

const CLOUDINARY_HOST = 'res.cloudinary.com';
const LIMIT_WIDTH_SEGMENT = /\/c_limit,w_\d+(?=\/)/;

export function clampLoaderWidth(requestedWidth: number): (typeof CLOUDINARY_LOADER_WIDTHS)[number] {
  if (!Number.isFinite(requestedWidth) || requestedWidth <= 0) {
    return CLOUDINARY_LOADER_WIDTHS[0];
  }
  return (
    CLOUDINARY_LOADER_WIDTHS.find((candidate) => candidate >= requestedWidth) ??
    CLOUDINARY_LOADER_WIDTHS[CLOUDINARY_LOADER_WIDTHS.length - 1]
  );
}

export default function cloudinaryImageLoader({ src, width }: ImageLoaderProps): string {
  if (!src.startsWith(`https://${CLOUDINARY_HOST}/`)) {
    return src;
  }

  const targetWidth = clampLoaderWidth(width);
  if (LIMIT_WIDTH_SEGMENT.test(src)) {
    return src.replace(LIMIT_WIDTH_SEGMENT, `/c_limit,w_${targetWidth}`);
  }

  return src.replace('/image/upload/', `/image/upload/f_auto,q_auto/c_limit,w_${targetWidth}/`);
}
