# Phase 1: GramJS / MTProto Compatibility Audit for React Native (Expo)

## 1. Executive Summary
`telegram` (GramJS) is built primarily for Node.js and browser ESM/CJS bundles. It **does not** run out of the box in React Native's Hermes engine + Metro bundler without explicit shims and transport/filesystem adaptations. However, with an **Expo Development Build** (`expo-dev-client`) and targeted Metro polyfills, GramJS runs directly on-device over MTProto WebSockets (`useWSS: true`) with zero external backend, zero bots, and zero third-party cloud servers.

---

## 2. Dependency & Runtime Compatibility Matrix

| Subsystem | GramJS Default (Node.js) | React Native / Hermes Issue | Verified Resolution in This Project |
| :--- | :--- | :--- | :--- |
| **Random Bytes (`crypto.randomBytes`)** | Node `crypto` | `crypto.getRandomValues` missing in Hermes by default | Install `react-native-get-random-values` and import it as the first line of `index.js` |
| **AES-IGE / SHA-256 / PBKDF2** | Node `crypto` + pure-JS fallback | Pure-JS AES/SHA is slow for multi-hundred-MB transfers | Install `react-native-quick-crypto` (JSI C++ OpenSSL) + `buffer` + `events` + `stream-browserify` mapped in `metro.config.js` |
| **Networking (TCP vs WSS)** | Node `net.Socket` (raw MTProto TCP) | `net` and `tls` do not exist in Expo managed/dev builds without custom sockets | Configure `TelegramClient(..., { useWSS: true })` so GramJS connects over TLS WebSockets (`wss://*.web.telegram.org/apiws`) |
| **File Reading (`fs`)** | Node `fs.createReadStream` / `Buffer` | Node `fs` is unavailable; loading GB files into `Buffer` causes OOM | Custom disk-backed chunk reader using `expo-file-system` (`FileSystem.readAsStringAsync` sliced or `File` handle bytes in Expo SDK 52+) and direct `upload.SaveBigFilePart` calls; never Base64-encode full files |
| **Session Persistence** | `StringSession` in memory / file | Storing raw sessions in `AsyncStorage` or SQLite is unencrypted | Persist GramJS `StringSession` exclusively inside `expo-secure-store` (Keychain on iOS, EncryptedSharedPreferences/Keystore on Android) |
| **64-bit Integers (`BigInt`)** | `big-integer` | Hermes supports ES2020 `BigInt`, and `big-integer` works cleanly | Keep `big-integer` pinned in `package.json` for GramJS TL serialization |
| **Metro Bundler** | Node module resolution | Fails on `node:crypto`, `fs`, `net`, `tls`, `os`, `path` | Configure `metro.config.js` `resolver.extraNodeModules` and empty shims for `fs`/`net`/`tls` |
| **Cross-DC Media (DC 4 / DC 2)** | `upload.GetFile` throws `stored in DC X` | Telegram media files can reside on different DCs than the auth session | Replaced manual `upload.GetFile` with GramJS `client.downloadMedia(msg, { progressCallback })` which handles automatic cross-DC exported authorization handshakes seamlessly |
| **Expo & React Native Runtime** | Expo SDK 52 (legacy) | New Architecture & React 19 compatibility | Upgraded to **Expo SDK 58** (`~58.1.0`), React `19.3.1`, React Native `0.88.1`, unified `~58.0.0` modules |

---

## 3. File Upload & Download Memory Constraints
- **Never** pass a whole file URI or full `Uint8Array` into GramJS `sendFile` for large files.
- Instead, `src/services/telegram/telegramUpload.js` slices files on disk into `512 KiB` (`524288` bytes) parts, computes incremental SHA-256 checksums, and invokes `Api.upload.SaveBigFilePart` (for files > 10 MiB) or `Api.upload.SaveFilePart` (for <= 10 MiB) with conservative concurrency (`concurrency = 2`) and `FLOOD_WAIT` backoff.
- Account-specific part limits are fetched dynamically via `Api.help.GetConfig` (`default_upload_max_fileparts` / `premium_upload_max_fileparts`) rather than hardcoding 2 GB or 4 GB.
- **Cross-DC File Access**: Using `client.downloadMedia` prevents `The file to be accessed is currently stored in DC 4 (caused by upload.GetFile)` by delegating DC connection pool routing to GramJS internal connection management.

---

## 4. Android & iOS Background Execution Reality
- **Android**: Long-running uploads use an Android Foreground Service notification channel (`expo-notifications` + native foreground task bridge) with `FOREGROUND_SERVICE_DATA_SYNC` permission in `app.json`. Process termination is handled by persisting `transfers` checkpoints in `expo-sqlite` so interrupted uploads resume from the next unuploaded `file_part`.
- **iOS**: iOS strictly limits background JS execution (~30 seconds after backgrounding, or scheduled `BGProcessingTask`). The app persists upload part checkpoints in `expo-sqlite`, uses `expo-task-manager` / `URLSession` handoff where supported, and **explicitly notifies the user** when the app should remain open for multi-hundred-MB transfers.
