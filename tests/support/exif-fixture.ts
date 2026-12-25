type Rational = [number, number];
type Entry = { tag: number; type: 2 | 4 | 5; value: string | number | Rational[] };

/** TIFF block with the tags an iPhone writes: capture time, its offset, and GPS. */
export function exifBlock({ date, offset, gps }: {
  date?: string;
  offset?: string;
  gps?: { latitude: Rational[]; latitudeRef: string; longitude: Rational[]; longitudeRef: string };
}): Buffer {
  const exifStart = 8 + 2 + 2 * 12 + 4;
  const exif = directory(exifStart, [
    ...(date ? [{ tag: 0x9003, type: 2 as const, value: date }] : []),
    ...(offset ? [{ tag: 0x9011, type: 2 as const, value: offset }] : []),
  ]);
  const gpsStart = exifStart + exif.length;
  const root = directory(8, [
    { tag: 0x8769, type: 4, value: exifStart },
    { tag: 0x8825, type: 4, value: gpsStart },
  ]);
  const gpsDirectory = directory(gpsStart, gps ? [
    { tag: 1, type: 2, value: gps.latitudeRef },
    { tag: 2, type: 5, value: gps.latitude },
    { tag: 3, type: 2, value: gps.longitudeRef },
    { tag: 4, type: 5, value: gps.longitude },
  ] : []);
  return Buffer.concat([Buffer.from('Exif\0\0MM\0*\0\0\0\x08', 'latin1'), root, exif, gpsDirectory]);
}

/** Puts an Exif block in a JPEG right after its start marker. */
export function withExif(jpeg: Buffer, exif: Buffer): Buffer {
  const header = Buffer.from([0xff, 0xe1, 0, 0]);
  header.writeUInt16BE(exif.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), header, exif, jpeg.subarray(2)]);
}

function directory(start: number, entries: Entry[]): Buffer {
  const table = Buffer.alloc(2 + entries.length * 12 + 4);
  table.writeUInt16BE(entries.length, 0);
  const extra: Buffer[] = [];
  let extraOffset = start + table.length;
  entries.forEach(({ tag, type, value }, index) => {
    const at = 2 + index * 12;
    const data = encode(value);
    table.writeUInt16BE(tag, at);
    table.writeUInt16BE(type, at + 2);
    table.writeUInt32BE(Array.isArray(value) ? value.length : type === 2 ? data.length : 1, at + 4);
    if (data.length <= 4) data.copy(table, at + 8);
    else {
      table.writeUInt32BE(extraOffset, at + 8);
      extra.push(data);
      extraOffset += data.length;
    }
  });
  return Buffer.concat([table, ...extra]);
}

function encode(value: Entry['value']): Buffer {
  if (typeof value === 'string') return Buffer.from(`${value}\0`, 'latin1');
  const numbers = typeof value === 'number' ? [value] : value.flat();
  const data = Buffer.alloc(numbers.length * 4);
  numbers.forEach((number, index) => data.writeUInt32BE(number, index * 4));
  return data;
}
