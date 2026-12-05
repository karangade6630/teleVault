import { Buffer } from 'buffer';

/**
 * Exact 622-byte JPEG JFIF header + SOS marker ported from Telegram Desktop / GramJS Utils.
 * Byte offsets 164 (height) and 166 (width) are patched from stripped PhotoStrippedSize payload.
 */
const JPEG_HEADER = Buffer.from(
  'ffd8ffe000104a46494600010100000100010000ffdb004300281c1e231e19282321232d2b28303c64413c37373c7b585d4964918099968f808c8aa0b4e6c3a0aadaad8a8cc8ffcbdaeef5ffffff9bc1fffffffaffe6fdfff8ffdb0043012b2d2d3c353c76414176f8a58ca5f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8f8ffc00011080000000003012200021101031101ffc4001f0000010501010101010100000000000000000102030405060708090a0bffc400b5100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9faffc4001f0100030101010101010101010000000000000102030405060708090a0bffc400b51100020102040403040705040400010277000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9faffda000c03010002110311003f00',
  'hex'
);

const JPEG_FOOTER = Buffer.from('ffd9', 'hex');

export function hasValidStrippedPhotoHeader(stripped?: Uint8Array | null): boolean {
  return Boolean(stripped && stripped.length >= 3 && stripped[0] === 1);
}

/**
 * Reconstructs a valid JPEG Buffer locally in <1ms from a Telegram `PhotoStrippedSize` payload
 * (`type = 'i'`) with zero network calls.
 */
export function strippedPhotoToJpg(stripped: Uint8Array): Buffer {
  if (!stripped || stripped.length < 3 || stripped[0] !== 1) {
    return Buffer.from(stripped ?? []);
  }
  const header = Buffer.from(JPEG_HEADER);
  header[164] = stripped[1] ?? 0;
  header[166] = stripped[2] ?? 0;
  return Buffer.concat([header, Buffer.from(stripped.subarray(3)), JPEG_FOOTER]);
}
