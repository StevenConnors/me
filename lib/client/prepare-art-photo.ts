import { readCaptureMetadata, type CaptureMetadata } from '@/lib/arts/photo-file';

const MAX_EDGE = 2560;
const MAX_BYTES = 4 * 1024 * 1024;
const JPEG_QUALITIES = [0.85, 0.7, 0.5];

export type PreparedArtPhoto = { file: File; metadata: CaptureMetadata };

/** Redraws the photo as a JPEG, which drops every embedded tag, after reading its date and location. */
export async function prepareArtPhoto(source: File): Promise<PreparedArtPhoto> {
  const metadata = readCaptureMetadata(new Uint8Array(await source.arrayBuffer()));
  const canvas = await drawPhoto(source);
  try {
    for (const quality of JPEG_QUALITIES) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (!blob || blob.type !== 'image/jpeg') throw new Error('This browser could not convert the photo to JPEG.');
      if (blob.size > MAX_BYTES) continue;
      if (readCaptureMetadata(new Uint8Array(await blob.arrayBuffer())).location) {
        throw new Error('The converted photo still contained GPS, so it was not uploaded.');
      }
      const name = `${source.name.replace(/\.[^.]*$/, '').slice(0, 200) || 'photo'}.jpg`;
      return { file: new File([blob], name, { type: 'image/jpeg' }), metadata };
    }
    throw new Error('The photo is still over 4 MB after compression.');
  } finally {
    // Mobile Safari caps total canvas memory and frees it late.
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function drawPhoto(source: File): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(source);
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new Error('This browser could not open the photo.');
    }
    const scale = Math.min(1, MAX_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser could not convert the photo.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}
