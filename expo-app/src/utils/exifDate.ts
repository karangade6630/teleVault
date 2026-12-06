import { File as ModernFile } from 'expo-file-system';

const MIN_VALID_EPOCH_MS = Date.UTC(1995, 0, 1);

function normalizeEpochMs(raw: number | null | undefined): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null;
  const ms = raw < 10_000_000_000 ? raw * 1000 : raw;
  return ms >= MIN_VALID_EPOCH_MS ? ms : null;
}

function parseExifDateTimeString(raw: string): string | null {
  const cleaned = raw.replace(/\0/g, '').trim();
  const m = cleaned.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return null;
  const year = Number.parseInt(m[1]!, 10);
  const month = Number.parseInt(m[2]!, 10);
  const day = Number.parseInt(m[3]!, 10);
  const hour = Number.parseInt(m[4]!, 10);
  const minute = Number.parseInt(m[5]!, 10);
  const second = Number.parseInt(m[6]!, 10);
  if (year < 1995 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(year, month - 1, day, hour, minute, second);
  if (Number.isNaN(dt.getTime()) || dt.getTime() < MIN_VALID_EPOCH_MS) return null;
  return dt.toISOString();
}

function readU16(bytes: Uint8Array, offset: number, littleEndian: boolean): number {
  if (offset + 2 > bytes.length) return 0;
  return littleEndian
    ? bytes[offset]! | (bytes[offset + 1]! << 8)
    : (bytes[offset]! << 8) | bytes[offset + 1]!;
}

function readU32(bytes: Uint8Array, offset: number, littleEndian: boolean): number {
  if (offset + 4 > bytes.length) return 0;
  const val = littleEndian
    ? bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)
    : (bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!;
  return val >>> 0;
}

function readAsciiString(bytes: Uint8Array, offset: number, count: number): string {
  if (offset < 0 || offset + count > bytes.length) return '';
  let out = '';
  for (let i = 0; i < count; i++) {
    const ch = bytes[offset + i]!;
    if (ch === 0) break;
    out += String.fromCharCode(ch);
  }
  return out;
}

/**
 * Parses JPEG APP1 EXIF DateTimeOriginal (0x9003), DateTimeDigitized (0x9004), or IFD0 DateTime (0x0132)
 * from the leading header bytes of a JPEG image without invoking MediaLibrary.getAssetInfoAsync on Android.
 */
export function parseJpegExifDateFromBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;

  let pos = 2;
  while (pos + 4 <= bytes.length) {
    if (bytes[pos] !== 0xff) break;
    const marker = bytes[pos + 1]!;
    if (marker === 0xda || marker === 0xd9) break; // SOS / EOI
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
      pos += 2;
      continue;
    }

    const segmentLen = (bytes[pos + 2]! << 8) | bytes[pos + 3]!;
    if (segmentLen < 2 || pos + 2 + segmentLen > bytes.length) break;

    if (
      marker === 0xe1 &&
      segmentLen >= 16 &&
      bytes[pos + 4] === 0x45 && // E
      bytes[pos + 5] === 0x78 && // x
      bytes[pos + 6] === 0x69 && // i
      bytes[pos + 7] === 0x66 && // f
      bytes[pos + 8] === 0x00 &&
      bytes[pos + 9] === 0x00
    ) {
      const tiffStart = pos + 10;
      const tiffSlice = bytes.subarray(tiffStart, pos + 2 + segmentLen);
      const byteOrder =
        tiffSlice[0] === 0x49 && tiffSlice[1] === 0x49
          ? 'LE'
          : tiffSlice[0] === 0x4d && tiffSlice[1] === 0x4d
            ? 'BE'
            : null;
      if (!byteOrder) return null;
      const le = byteOrder === 'LE';
      if (readU16(tiffSlice, 2, le) !== 42) return null;

      const ifd0Offset = readU32(tiffSlice, 4, le);
      let exifIfdOffset: number | null = null;
      let ifd0DateTime: string | null = null;

      const scanIfd = (offset: number, targets: Set<number>): Map<number, string> => {
        const res = new Map<number, string>();
        if (offset <= 0 || offset + 2 > tiffSlice.length) return res;
        const count = readU16(tiffSlice, offset, le);
        for (let i = 0; i < count; i++) {
          const entryOffset = offset + 2 + i * 12;
          if (entryOffset + 12 > tiffSlice.length) break;
          const tag = readU16(tiffSlice, entryOffset, le);
          const type = readU16(tiffSlice, entryOffset + 2, le);
          const valueCount = readU32(tiffSlice, entryOffset + 4, le);
          if (tag === 0x8769 && type === 4) {
            exifIfdOffset = readU32(tiffSlice, entryOffset + 8, le);
          } else if (targets.has(tag) && type === 2 && valueCount >= 19) {
            const valOffset =
              valueCount <= 4 ? entryOffset + 8 : readU32(tiffSlice, entryOffset + 8, le);
            const raw = readAsciiString(tiffSlice, valOffset, Math.min(valueCount, 32));
            const iso = parseExifDateTimeString(raw);
            if (iso) res.set(tag, iso);
          }
        }
        return res;
      };

      const ifd0Map = scanIfd(ifd0Offset, new Set([0x0132]));
      ifd0DateTime = ifd0Map.get(0x0132) ?? null;

      if (exifIfdOffset !== null) {
        const exifMap = scanIfd(exifIfdOffset, new Set([0x9003, 0x9004]));
        const best = exifMap.get(0x9003) ?? exifMap.get(0x9004);
        if (best) return best;
      }
      if (ifd0DateTime) return ifd0DateTime;
      return null;
    }

    pos += 2 + segmentLen;
  }

  return null;
}

export async function extractPhotoCapturedAtIso(params: {
  localUri?: string | null;
  mimeType?: string | null;
  creationTimeMs?: number | null;
  modificationTimeMs?: number | null;
}): Promise<{ capturedAt: string | null; sourceModifiedAt: string | null }> {
  let capturedAt: string | null = null;
  const mime = (params.mimeType || '').toLowerCase();

  if (
    params.localUri &&
    params.localUri.startsWith('file://') &&
    (mime === 'image/jpeg' ||
      mime === 'image/jpg' ||
      /\.(jpe?g)$/i.test(params.localUri))
  ) {
    try {
      const f = new ModernFile(params.localUri);
      if (f.exists) {
        const handle = f.open();
        try {
          const headerBytes = await handle.readBytes(65536);
          capturedAt = parseJpegExifDateFromBytes(headerBytes);
        } finally {
          handle.close();
        }
      }
    } catch {
      // Safe fallback to creationTime / modificationTime
    }
  }

  if (!capturedAt) {
    const createdMs = normalizeEpochMs(params.creationTimeMs);
    if (createdMs !== null) {
      capturedAt = new Date(createdMs).toISOString();
    }
  }

  const modMs = normalizeEpochMs(params.modificationTimeMs);
  const sourceModifiedAt = modMs !== null ? new Date(modMs).toISOString() : null;

  return {
    capturedAt: capturedAt ?? sourceModifiedAt,
    sourceModifiedAt,
  };
}
