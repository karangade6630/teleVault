# TeleVault v3 – changes (Expo app, iOS + Android)

All app changes are in `expo-app/`. The native Kotlin app (`app/`) was NOT changed.

## Faster backup, still battery-aware
- Backup used to upload ONE file at a time with a pause between files. Now a small worker pool uploads in
  parallel, sized by battery state (`powerThermalService.ts`):
  - charging: 3 files x 4 streams, no pause
  - on battery (30%+): 2 files x 3 streams
  - under 30%: 1 file x 2 streams + short pause
  - under 15% or Low Power Mode (with "pause on low battery"): paused
- Picked uploads (Upload files / photos) now run in parallel the same way and all show as "queued" at once.
- Resume checkpoints only count the contiguous finished parts, so resume stays correct with parallel parts.
- Uploads no longer re-read + decrypt the whole database after every file (in-memory insert).

## Backup folder + realtime progress
- The destination folder is created FIRST, then files upload into it.
- Each file appears inside its folder the moment it finishes.
- Files not uploaded yet show in that folder as "Not uploaded yet" (Waiting / Uploading 43% / Failed + retry).
- Transfers tab shows overall "Backing up 12 of 40" with the current pace.

## List / Grid + gallery
- Toggle (top right of Files and every folder): List or Grid, remembered.
- 3-dot menu exists in LIST view only: Open, Details, Move to, Hold, Edit details, Move to Trash.
- Tap a photo/video: full-screen gallery you can swipe left/right. Tap = show/hide bars.
  Bottom bar: Share, Info (i), Edit, Delete.
  - Info: every detail (size, type, location, dates, source, message id, checksum, hold, metadata)
  - Edit: Move, Hold, Edit metadata, Share, Save to gallery, Move to Trash
- Zoom: iOS pinch + double-tap; Android double-tap then drag (no native pinch without a gesture library).
- Lists are virtualised (FlatList) and rows are memoised.

## Verified here
`tsc --noEmit` clean, 10 unit tests pass, Android Hermes bundle builds.
NOT verified (no device / SDK here): behaviour on a real phone. Test: backup of ~50 photos, grid/list switch,
swipe gallery, delete from gallery, kill + resume an upload.
