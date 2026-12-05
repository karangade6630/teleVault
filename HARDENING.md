# TeleVault hardening pass

Verified by running: backend `tsc --noEmit` + 7 tests, expo-app `tsc --noEmit` + 9 tests.
NOT verified (no Android SDK / Gradle / Xcode available): the native Android Kotlin changes, the release R8 build,
and anything on a real device. Build and test those before shipping.

## Bugs fixed
- expo-app `driveStore.ts`: the catch blocks of `runFolderBackup` and `retryFailedBackups` referenced an undefined
  variable (`failedBackupItems`), so any backup error crashed the error handler and left the UI stuck on "Backing up...".
- expo-app: opening the app offline logged the user out (any restore error -> login screen). It now stays signed in
  using the saved session, cached profile and saved channel, and only goes to login on a real auth failure.
- expo-app: Keychain/Keystore items used WHEN_UNLOCKED, so background backups failed while the phone was locked.
  Now AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, with a one-time migration of existing items.
- Android native: `runCatching` (102 uses) swallowed coroutine cancellation; replaced with `runCatchingNonCancel`.
- Android native: `DocumentFile.exists()/canRead()` can throw SecurityException when a folder grant is revoked;
  this aborted the whole scan/backup. Now treated as "permission lost" for that folder only.
- Android native: SAF folder scan stopped at depth 5 (silently skipped deep folders); now 12, and one unreadable
  entry no longer aborts the scan.
- Android native: failure to persist a folder grant was ignored (backups then broke after reboot); now reported.
- Removed two `!!` null assertions (VaultRepository thumbnails, VaultComponents preview).

## Security
- Backend: no more spoofable rate limit (used raw X-Forwarded-For); per-phone limit; bounded memory;
  max 5 wrong codes/passwords per login; unknown Telegram errors no longer echoed to clients; security headers;
  CORS wildcard ignored when NODE_ENV=production; graceful shutdown; request timeouts; 404/413/400 handling.
- expo-app: backend URL must be https in release builds; 30s request timeout with clear network errors;
  `android:allowBackup=false`.
- Android native: release build no longer signed with the debug keystore / hard-coded password; R8 minify + resource
  shrinking on; keep rules for the WebView JavaScript bridge.

## You must do
1. Backend `.env`: set TELEGRAM_API_ID / TELEGRAM_API_HASH, NODE_ENV=production, ALLOWED_ORIGINS (if you have a web client),
   TRUST_PROXY_HOPS to match your host. Host it behind HTTPS.
2. Android native: create `keystore.properties` (see app/build.gradle.kts) and test `assembleRelease` on a device,
   since minification can break reflection-heavy code. `applicationId` is still the AI Studio placeholder
   (com.aistudio.televault.krmxpq): change it BEFORE first Play Store upload.
3. iOS: background tasks are opportunistic (iOS decides when to run them); backup completes mostly while the app is open.
   `UIFileSharingEnabled` is still true, which exposes the app's Documents folder in the Files app; turn it off if the
   vault cache should stay private. MTProto uses encryption: answer Apple's export-compliance questions accordingly.
4. Rotate any Telegram API credentials that were ever committed or shared.
5. The Vite web client (`src/`) was not changed in this pass.

## UI redesign (Expo app, iOS + Android)
Google Drive style: Material-3 palette (light + dark) via the Tailwind `slate`/`sky` re-map and `theme/tokens.ts`;
search-bar home header with avatar, category filter chips, "Suggested" list, simplified Storage card; bottom navigation
with pill indicator (Home / Files / Transfers / Settings; Search opens from the Home search bar); extended "New" button
and "Create new" bottom sheet (Folder / Upload files / Upload photos and videos); Drive-style file rows
(type-coloured icons, "Today / Nov 3" dates, overflow button), two-column folder tiles, flat top app bar.
Not redesigned: the native Android Compose app and the Vite web client (they keep their previous UI).
Verify on a device: layout on small phones, dark mode, and the hidden Search tab navigation.
