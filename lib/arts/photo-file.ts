export type CaptureMetadata = {
  takenAt?: string;
  location?: { latitude: number; longitude: number };
};

type ExifValue = string | number[];

const EXIF_MARKER = [0x45, 0x78, 0x69, 0x66, 0, 0];
const ZERO_HEADER_OFFSET = [0, 0, 0, 0];
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_EXIF_CHUNK = [0x65, 0x58, 0x49, 0x66];
const WEBP_EXIF_CHUNK = [0x45, 0x58, 0x49, 0x46];
const TYPE_SIZES = new Map([[2, 1], [3, 2], [4, 4], [5, 8]]);
const TAG = { exifIfd: 0x8769, gpsIfd: 0x8825, dateTimeOriginal: 0x9003, offsetTimeOriginal: 0x9011 };

/** Reads capture time and GPS from a JPEG, HEIC, PNG or WebP by scanning for the TIFF block each embeds. */
export function readCaptureMetadata(bytes: Uint8Array): CaptureMetadata {
  const start = findTiff(bytes, EXIF_MARKER)
    // A HEIC Exif item may omit the marker; its zero header offset then sits right before the TIFF block.
    ?? (isHeif(bytes) ? findTiff(bytes, ZERO_HEADER_OFFSET) : undefined)
    // PNG eXIf and WebP EXIF chunks hold the bare TIFF block; WebP puts its 4-byte chunk size first.
    ?? (isPng(bytes) ? findTiff(bytes, PNG_EXIF_CHUNK) : undefined)
    ?? (isWebp(bytes) ? findTiff(bytes, WEBP_EXIF_CHUNK, 4) : undefined);
  if (start === undefined) return {};
  const tiff = new DataView(bytes.buffer, bytes.byteOffset + start, bytes.byteLength - start);
  return readTiff(tiff, tiff.getUint16(0) === 0x4949);
}

function isHeif(bytes: Uint8Array): boolean {
  return new TextDecoder('latin1').decode(bytes.subarray(4, 8)) === 'ftyp';
}

function isPng(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

function isWebp(bytes: Uint8Array): boolean {
  const latin1 = new TextDecoder('latin1');
  return latin1.decode(bytes.subarray(0, 4)) === 'RIFF' && latin1.decode(bytes.subarray(8, 12)) === 'WEBP';
}

function findTiff(bytes: Uint8Array, prefix: number[], skip = 0): number | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let index = bytes.indexOf(prefix[0]); index !== -1; index = bytes.indexOf(prefix[0], index + 1)) {
    const start = index + prefix.length + skip;
    if (start + 8 > bytes.length) return undefined;
    if (!prefix.every((byte, offset) => bytes[index + offset] === byte)) continue;
    const byteOrder = view.getUint16(start);
    if (byteOrder !== 0x4949 && byteOrder !== 0x4d4d) continue;
    if (view.getUint16(start + 2, byteOrder === 0x4949) === 42) return start;
  }
  return undefined;
}

function readTiff(view: DataView, littleEndian: boolean): CaptureMetadata {
  const root = readDirectory(view, view.getUint32(4, littleEndian), littleEndian);
  const exif = readDirectory(view, firstNumber(root.get(TAG.exifIfd)), littleEndian);
  const gps = readDirectory(view, firstNumber(root.get(TAG.gpsIfd)), littleEndian);
  const takenAt = isoTimestamp(exif.get(TAG.dateTimeOriginal), exif.get(TAG.offsetTimeOriginal));
  const latitude = coordinate(gps.get(2), gps.get(1), { positive: 'N', negative: 'S', limit: 90 });
  const longitude = coordinate(gps.get(4), gps.get(3), { positive: 'E', negative: 'W', limit: 180 });
  return {
    ...(takenAt ? { takenAt } : {}),
    ...(latitude !== undefined && longitude !== undefined ? { location: { latitude, longitude } } : {}),
  };
}

function readDirectory(view: DataView, offset: number | undefined, littleEndian: boolean): Map<number, ExifValue> {
  const values = new Map<number, ExifValue>();
  if (!offset || offset + 2 > view.byteLength) return values;
  const count = view.getUint16(offset, littleEndian);
  for (let index = 0; index < count; index += 1) {
    const entry = offset + 2 + index * 12;
    if (entry + 12 > view.byteLength) break;
    const type = view.getUint16(entry + 2, littleEndian);
    const length = view.getUint32(entry + 4, littleEndian);
    const size = (TYPE_SIZES.get(type) ?? 0) * length;
    if (!size) continue;
    const start = size <= 4 ? entry + 8 : view.getUint32(entry + 8, littleEndian);
    if (start + size > view.byteLength) continue;
    values.set(view.getUint16(entry, littleEndian), readValue(view, { type, start, length, littleEndian }));
  }
  return values;
}

function readValue(
  view: DataView,
  { type, start, length, littleEndian }: { type: number; start: number; length: number; littleEndian: boolean },
): ExifValue {
  if (type === 2) {
    const text = new TextDecoder('latin1').decode(new Uint8Array(view.buffer, view.byteOffset + start, length));
    return text.split('\0')[0].trim();
  }
  return Array.from({ length }, (_, index) => {
    if (type === 3) return view.getUint16(start + index * 2, littleEndian);
    if (type === 4) return view.getUint32(start + index * 4, littleEndian);
    return view.getUint32(start + index * 8, littleEndian) / view.getUint32(start + index * 8 + 4, littleEndian);
  });
}

function firstNumber(value: ExifValue | undefined): number | undefined {
  return Array.isArray(value) ? value[0] : undefined;
}

function isoTimestamp(date: ExifValue | undefined, offset: ExifValue | undefined): string | undefined {
  if (typeof date !== 'string' || typeof offset !== 'string') return undefined;
  const match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(date);
  if (!match || !/^[+-]\d{2}:\d{2}$/.test(offset)) return undefined;
  const timestamp = `${match[1]}-${match[2]}-${match[3]}T${match[4]}${offset}`;
  return Number.isNaN(Date.parse(timestamp)) ? undefined : timestamp;
}

function coordinate(
  parts: ExifValue | undefined,
  reference: ExifValue | undefined,
  { positive, negative, limit }: { positive: string; negative: string; limit: number },
): number | undefined {
  if (!Array.isArray(parts) || parts.length !== 3) return undefined;
  if (reference !== positive && reference !== negative) return undefined;
  const degrees = parts[0] + parts[1] / 60 + parts[2] / 3600;
  if (!Number.isFinite(degrees) || degrees > limit) return undefined;
  return reference === negative ? -degrees : degrees;
}
