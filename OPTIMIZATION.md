# TeleVault size optimization

## Build the small APK / IPA (Expo app, `expo-app/`)
    cd expo-app && npm install
    eas build -p android --profile production        # arm64-only, minified APK
    eas build -p android --profile production-store  # .aab for Play Store (Play splits it per device)
    eas build -p ios --profile production            # .ipa (App Store thins it per device)
Run `npm install` again once (it adds `expo-build-properties`; lockfile is included).

## What changed
- expo-app: lucide icon barrel import -> 60 per-icon imports (`src/components/common/icons.ts`).
  Hermes JS bundle 9.6 MB -> 7.1 MB (measured with `expo export`). Add new icons in that file only.
- expo-app `app.json`: `expo-build-properties` -> arm64-v8a only, R8 minify, resource shrinking,
  PNG crunch, compressed native libs. `eas.json`: production builds an APK.
- Images: splash icon 239 KB -> 37 KB; native app hero 518 KB -> 38 KB, empty-state 399 KB -> 12 KB,
  launcher foreground 239 KB -> 37 KB (visually checked).
- Web client: removed 6 unused runtime deps (express, dotenv, @google/genai, motion, @capacitor/*),
  dead capacitor scripts, and 630 KB of unreferenced pasted images in `public/`.

## Not verified here (no Android SDK / Xcode in this environment)
Actual APK/IPA size, and that the R8-minified release build runs. Install the release APK and test login,
upload, download, background backup. If something breaks, set `enableMinifyInReleaseBuilds` to false.
Expected APK: roughly 25-35 MB (arm64-only). The universal 4-ABI APK would be much larger.
Trade-off: arm64-only excludes very old 32-bit phones and x86 emulators.
Remaining bulk is the GramJS `telegram` library (about 5 MB of the JS bundle) which the app needs.
