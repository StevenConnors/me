import { describe, expect, it } from 'vitest';

import { readCaptureMetadata } from '@/lib/arts/photo-file';
import { exifBlock } from '../support/exif-fixture';

const gps = {
  latitude: [[33, 1], [51, 1], [3600, 100]] as [number, number][],
  latitudeRef: 'S',
  longitude: [[151, 1], [12, 1], [0, 1]] as [number, number][],
  longitudeRef: 'E',
};

describe('photo capture metadata', () => {
  it('reads local time with its offset and signed coordinates', () => {
    const metadata = readCaptureMetadata(exifBlock({ date: '2026:12:25 14:05:09', offset: '+09:00', gps }));
    expect(metadata.takenAt).toBe('2026-12-25T14:05:09+09:00');
    expect(metadata.location?.latitude).toBeCloseTo(-33.86, 6);
    expect(metadata.location?.longitude).toBeCloseTo(151.2, 6);
  });

  it('skips the HEIC item name that precedes the Exif block', () => {
    const file = Buffer.concat([
      Buffer.from('ftypheic....infeExif\0\0\0\0', 'latin1'),
      exifBlock({ date: '2026:12:25 14:05:09', offset: '-05:00' }),
    ]);
    expect(readCaptureMetadata(file)).toEqual({ takenAt: '2026-12-25T14:05:09-05:00' });
  });

  it('reads a HEIC Exif item that points directly to its TIFF block', () => {
    const tiff = exifBlock({ date: '2026:12:25 14:05:09', offset: '+09:00', gps }).subarray('Exif\0\0'.length);
    const metadata = readCaptureMetadata(Buffer.concat([
      Buffer.from('\0\0\0\x18ftypheic....infeExif\0mdat\0\0\0\0', 'latin1'),
      tiff,
    ]));
    expect(metadata.takenAt).toBe('2026-12-25T14:05:09+09:00');
    expect(metadata.location?.latitude).toBeCloseTo(-33.86, 6);
  });

  it.each([
    ['PNG eXIf', (tiff: Buffer) => Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR', 'latin1'), Buffer.alloc(17), Buffer.from([0, 0, 0, tiff.length]), Buffer.from('eXIf'), tiff])],
    ['WebP EXIF', (tiff: Buffer) => Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPEXIF', 'latin1'), Buffer.from([tiff.length, 0, 0, 0]), tiff])],
  ])('reads GPS from a %s chunk holding the bare TIFF block', (_format, wrap) => {
    const tiff = exifBlock({ gps }).subarray('Exif\0\0'.length);
    const metadata = readCaptureMetadata(wrap(tiff));
    expect(metadata.location?.latitude).toBeCloseTo(-33.86, 6);
    expect(metadata.location?.longitude).toBeCloseTo(151.2, 6);
  });

  it('leaves out a date without a time zone and unusable coordinates', () => {
    const zero: [number, number][] = [[0, 0], [0, 0], [0, 0]];
    expect(readCaptureMetadata(exifBlock({
      date: '2026:12:25 14:05:09',
      gps: { ...gps, latitude: zero, longitude: zero },
    }))).toEqual({});
  });

  it('returns nothing for files without metadata or with a truncated block', () => {
    const block = exifBlock({ date: '2026:12:25 14:05:09', offset: '+09:00', gps });
    expect(readCaptureMetadata(Buffer.from('not a photo'))).toEqual({});
    for (let length = 0; length < block.length; length += 1) {
      expect(() => readCaptureMetadata(block.subarray(0, length))).not.toThrow();
    }
  });
});
