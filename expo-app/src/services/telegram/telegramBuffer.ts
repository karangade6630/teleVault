import { Buffer } from 'buffer';

/**
 * Normalizes any Uint8Array / foreign Buffer polyfill into an instance of the active
 * `globalThis.Buffer` constructor expected by GramJS `instanceof Buffer` checks.
 */
export function toTelegramBuffer(
  data: Uint8Array | ArrayBuffer | ArrayLike<number>
): Buffer {
  const GlobalBuf = (globalThis as unknown as { Buffer?: typeof Buffer }).Buffer;
  const BufCtor =
    GlobalBuf && typeof GlobalBuf.from === 'function' ? GlobalBuf : Buffer;
  const raw = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
  if (raw instanceof BufCtor) {
    return raw as unknown as Buffer;
  }
  return BufCtor.from(raw as Uint8Array) as unknown as Buffer;
}

export function decodeBase64ToTelegramBuffer(base64: string): Buffer {
  const GlobalBuf = (globalThis as unknown as { Buffer?: typeof Buffer }).Buffer;
  const BufCtor =
    GlobalBuf && typeof GlobalBuf.from === 'function' ? GlobalBuf : Buffer;
  return BufCtor.from(base64, 'base64') as unknown as Buffer;
}
