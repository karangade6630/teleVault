/// <reference types="vite/client" />

declare const __TELEGRAM_API_ID__: string;
declare const __TELEGRAM_API_HASH__: string;

interface ImportMetaEnv {
  readonly VITE_TELEGRAM_API_ID?: string;
  readonly VITE_TELEGRAM_API_HASH?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
