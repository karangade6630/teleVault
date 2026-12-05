declare module 'telegram/Password' {
  export function computeCheck(
    srp: unknown,
    password: string
  ): Promise<{
    srpId: unknown;
    A: Buffer | Uint8Array;
    M1: Buffer | Uint8Array;
  }>;
}

declare module 'telegram/sessions/StringSession' {
  import type { Session } from 'telegram/sessions/Abstract';
  export class StringSession extends Session {
    constructor(session?: string);
    save(): string;
  }
}

declare module 'react-native-quick-crypto' {
  import type { BinaryLike, CipherKey } from 'crypto';
  const QuickCrypto: {
    Buffer: typeof Buffer;
    install?: () => void;
    createCipheriv(
      algorithm: string,
      key: CipherKey,
      iv: BinaryLike
    ): {
      update(data: string, inputEncoding: BufferEncoding): Buffer;
      final(): Buffer;
      getAuthTag(): Buffer;
    };
    createDecipheriv(
      algorithm: string,
      key: CipherKey,
      iv: BinaryLike
    ): {
      setAuthTag(tag: NodeJS.ArrayBufferView): void;
      update(data: NodeJS.ArrayBufferView): Buffer;
      final(): Buffer;
    };
  };
  export const install: (() => void) | undefined;
  export default QuickCrypto;
}

declare module '*.css';
