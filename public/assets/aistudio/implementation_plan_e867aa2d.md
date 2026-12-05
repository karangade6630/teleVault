# TeleVault Cloud: Cross-Platform Backup Engine, Gallery Viewer & File Management Plan

Upgrade the backup pipeline, folder synchronization, file browsing views, full-screen image gallery, and batch Trash management across both the Native Android app and the Expo iOS/Android app so large libraries upload quickly without draining battery, folders update live, and media browsing matches modern cloud-gallery standards.

---

## User Review & Critical Decisions

> [!IMPORTANT] All key product and technical decisions from your specification are confirmed and locked into this plan below. Review the architecture and flows and approve to begin implementation across both platforms.

- **Confirmed Decision 1 — Target Platforms**: Apply upgrades across **both the Native Android app and the Expo iOS/Android app** with full behavioral and UX parity.
- **Confirmed Decision 2 — Modified Local File Handling**: When a previously backed-up local file changes on disk (modified timestamp or file size changes at the same folder path), upload the new version in place, refresh the cloud record rather than leaving a duplicate item, and label its badge/status as **Updated**.
- **Confirmed Decision 3 — Adaptive Parallelism & Battery Profile**: Run **2–3 concurrent file uploads** by default (3 while charging/optimal, 2 on healthy battery), automatically throttle down to **1 concurrent upload** with inter-file cooldowns when warm or below 25–30% battery, and safely pause/resume on overheating or Low Power Mode.
- **Confirmed Decision 4 — Gallery Download, Delete & Trash Batch Actions**: Saving from the Gallery exports photos and videos directly to the **device Gallery** (while documents save to Downloads), Delete confirms and **moves to Trash** (skipping files with Temporary Hold), and the **Trash view adds Multi-Select and Select All** controls so multiple trashed items can be restored or permanently purged in one action.

---

## 1. Overview & Core Concept

- **What It Does**: Delivers a unified, battery-conscious backup engine paired with a responsive Cloud Drive browser featuring clean thumbnail Grid and metadata-rich List modes, a List-exclusive three-dot context menu, a distraction-free swipeable Full-Screen Image Gallery with full action tools, and multi-select Trash cleanup.
- **Target Audience / Persona**: Everyday mobile users and power backup users on Android and iOS who archive thousands of photos, videos, and documents to their private Telegram cloud channel and expect instant visual feedback without sluggish UI or battery drain.
- **Key Value**: Eliminates sequential upload bottlenecks, ensures mirrored backup folders exist and show live item statuses before the first byte completes, fixes truncated image navigation in the full-screen viewer, and streamlines bulk cleanup in Trash across both codebases.

---

## 2. User Experience & Visual Design

### Key User Flows

1. **Automatic Backup Folder & Real-Time Live Progress**
   - User selects local folders or albums and taps **Back Up**.
   - Before any file transfer starts, the app immediately creates the mirrored cloud folder tree (and subfolders) inside **My Cloud Storage** and seeds all pending files into the live queue.
   - Opening the target folder (or **Uploads**) shows queued, currently uploading (with live percentage bars), completed, **Updated**, and failed files in real time.
   - Completed and updated files replace pending rows in the folder view immediately so displayed contents stay 100% synchronized with cloud state.

2. **Grid & List View Modes Across Drive & Search**
   - A segmented **Grid / List toggle** appears in **Files**, **Folder Detail**, and **Search** across both platforms.
   - **Grid View**: Clean square gallery-style thumbnails (3–6 responsive columns based on screen width), video play indicator, Temporary Hold lock icon, and **Updated** pill—with **no three-dot button** cluttering thumbnails.
   - **List View**: High-clarity rows showing thumbnail/file icon, file name, **Updated** badge, formatted size, uploaded/modified date, Temporary Hold indicator, and a **three-dot (`⋮`) context menu button** (visible exclusively in List View) exposing *Open / Preview, Info / Details, Rename, Move to Folder, Temporary Hold Toggle, Share, Save to Gallery/Downloads, and Move to Trash*.

3. **Full-Screen Swipeable Image Gallery**
   - Tapping an image from **any** entry point (Home Suggested, Files Grid/List, Folder Detail Grid/List, or Search) launches the dedicated full-screen black-canvas gallery at that exact image, backed by **all matching images in that active view/folder** (removing any 6-item recents cap).
   - File-list chrome is completely hidden; users swipe smoothly left/right or tap accessible Previous/Next controls, pinch-to-zoom, or double-tap to zoom (temporarily locking outer pager swipe while zoomed).
   - Displays crisp cached thumbnail immediately while streaming the HD original on demand.
   - Single-tap toggles clean translucent top bar (Back/Close, file name, `X of Y` counter) and bottom bar (**Share**, **Download to Gallery**, **Select**, **Info (`ⓘ`)**, **Edit** sheet, **Delete** confirmation -> Trash).
   - Tapping **Select** returns to the originating list/grid in multi-select mode with that item pre-selected.

4. **File Management, Fallbacks & Multi-Select Trash**
   - Non-image documents/audio/video open their native in-app previewer (PDF page viewer, video player, audio scrubber) or an **Unsupported File Fallback** card with *Open With…*, *Share*, and *Save to Downloads*.
   - **Trash View** adds a **Select / Done** mode, **Select All / Deselect All**, row checkboxes, and a batch bar for **Restore Selected** and **Delete Forever** (with confirmation dialog protecting held items).

### Visual Identity & Theme

- **Aesthetic Direction**: Calm, high-contrast Material 3 utility meets crisp cloud photo gallery; pure black (`#000000`) immersive canvas exclusively inside the Full-Screen Image Gallery, balanced against adaptive light/dark surfaces everywhere else.
- **Color Palette & Mood**: Uses centralized Material 3 dynamic tokens (`primary`, `surface`, `surfaceVariant`, `error`, plus Sky-blue accent badges for **Updated** and live sync indicators) on Native Android and matching `useAppTheme()` Slate/Sky/Rose tokens on Expo iOS/Android.
- **Typography & Hierarchy**: Clean system sans-serif display headings, single-line ellipsized filenames with bold `Updated` status pills, and tabular/subdued secondary metadata (`Date · Size`).
- **Component Styling & Layout**: Minimum `48dp` (`44–48pt`) touch targets on every interactive button, `⋮` action icon, checkbox, and gallery bar item; edge-to-edge safe-area insets on both system bars and gallery toolbars.

### Interactive Feedback & Motion

- Debounced progress flushes (~4 updates/sec) keep UI responsive at 60fps even when 3 uploads run simultaneously on large batches.
- Shimmer/spinner HD load indicator appears smoothly on top of the cached thumbnail while full-resolution image data downloads.
- Non-blocking snackbar/toast confirmations report *Saved to device Gallery*, *Moved to Trash*, and batch *Purged X files from Trash*.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1 — Bounded Adaptive Worker Pool (2–3 Concurrent Uploads)**
  - *Chosen Approach*: Replace sequential single-file loops in Native Android (folder backup and manual upload queues) with a bounded coroutine worker pool controlled dynamically by battery, charging, and thermal state, matching the Expo backup worker pool and adding thermal awareness.
  - *Why*: Telegram chunked uploads benefit substantially from overlapping network RTT across small/medium files while capping at 3 workers avoids Telegram flood limits, excessive radio wake locks, and device overheating.
  - *Alternatives Considered*: Keeping 1-by-1 sequential uploads (too slow on photo libraries) or unbounded concurrency (causes out-of-memory crashes and thermal throttling).

- **Decision 2 — In-Place Versioning for Modified Local Files (`Updated`)**
  - *Chosen Approach*: Track canonical local path/folder identity alongside `(fileSize, lastModified)` signature. When a file at an existing backed-up path changes size or timestamp, re-upload it targeting the existing cloud folder and file record, update metadata/message ID, and mark `UPDATED` rather than creating a second duplicate entry.
  - *Why*: Users expect edited photos or updated PDFs to remain a single up-to-date item in their cloud folder with clear `Updated` feedback.
  - *Alternatives Considered*: Appending duplicate `(1)` files or ignoring edited files once backed up.

- **Decision 3 — Dedicated Paged Image Sequence for Full-Screen Gallery**
  - *Chosen Approach*: Feed the Native Android gallery screen from a scope-aware full image list (current folder, current search/filter query, or full active drive loaded via DAO cursor/query) rather than the 6-item Dashboard recents snapshot.
  - *Why*: Ensures users can swipe seamlessly across every photo in a paginated 1,000+ file folder, not just the newest 6 files.
  - *Alternatives Considered*: Passing image IDs through navigation arguments (hits Android Binder transaction size limits on large folders).

- **Decision 4 — MediaStore Gallery Export vs. Downloads-Only**
  - *Chosen Approach*: On Android 10+, save images to `MediaStore.Images` (`Pictures/TeleVault`) and videos to `MediaStore.Video` (`Movies/TeleVault`), while keeping documents/audio in `MediaStore.Downloads` (`Downloads/TeleVault`); keep Expo saving photos/videos via `MediaLibrary.saveToLibraryAsync`.
  - *Why*: Downloaded photos appear immediately in the user's system Photos/Gallery app without requiring broad storage permissions.
  - *Alternatives Considered*: Saving everything silently into `Downloads/TeleVault` (hidden from many default photo gallery apps).

---

## 4. Technical Architecture & Data Strategy

### Architecture & Component Diagram

```
┌───────────────────────────────────────────────────────────────────────────┐
│                         UI Layer (Native Android & Expo)                  │
│  ┌─────────────┐  ┌───────────────┐  ┌──────────────┐  ┌───────────────┐  │
│  │  Files/Home │  │ Folder Detail │  │    Search    │  │  Full-Screen  │  │
│  │  Grid/List  │  │  + Live Rows  │  │  Grid/List   │  │ Image Gallery │  │
│  │ + Trash Bulk│  │  + Live Sync  │  │ + Actions    │  │ + Bottom Bar  │  │
│  └──────┬──────┘  └───────┬───────┘  └──────┬───────┘  └───────┬───────┘  │
└─────────┼─────────────────┼─────────────────┼──────────────────┼──────────┘
          │                 │                 │                  │
          ▼                 ▼                 ▼                  ▼
┌───────────────────────────────────────────────────────────────────────────┐
│                   Shared State & Coordinator Layer                        │
│  • View Mode Store (Grid vs List; List-only ⋮ Menu Flag)                  │
│  • Full-Scope Gallery Image Provider (Folder / Search / All Active)       │
│  • Trash Batch Selection State (Select All, Restore Batch, Purge Batch)   │
│  • Live Backup Coordinator (Pre-creates Folders · Real-time Item Feed)    │
└─────────┬───────────────────────────────────────────┬─────────────────────┘
          │                                           │
          ▼                                           ▼
┌──────────────────────────────────┐    ┌───────────────────────────────────┐
│  Adaptive Parallel Upload Engine │    │  Local SQLite/Room & Cache Layer  │
│  • Concurrency Pool (0/1/2/3)    │◄──►│  • Path+Signature Update Tracking │
│  • Power / Battery / Heat Guard  │    │  • SyncStatus (SYNCED / UPDATED)  │
│  • Retry + Resumable Checkpoints │    │  • Chunk & Thumbnail Disk Cache   │
│  • Gallery MediaStore / Library  │    │  • Scoped Cursor Pagination       │
└──────────────────┬───────────────┘    └───────────────────────────────────┘
                   │
                   ▼
     ┌───────────────────────────┐
     │  Telegram MTProto Channel │
     │  (Resumable Chunks + Meta)│
     └───────────────────────────┘
```

### Data Model & State

- **File Sync & Version Identity**:
  - Extend local file and backup tracking to associate each backed-up source `(folderId/Uri, relativeSubpath, fileName)` with its latest `fileId` and content signature `(size, lastModified)`.
  - Sync state supports `SYNCED` (initial clean upload) and `UPDATED` (re-uploaded after local edit), surfaced in both Grid badges, List rows, and Live Upload feeds.
- **Live Backup Item Feed**:
  - Tracks per-item `key`, `fileName`, destination `folderId`/`folderName`, `previewUri`, `status` (`PENDING`, `UPLOADING`, `COMPLETED`, `UPDATED`, `FAILED`), `progress` (`0f..1f`), and actionable `errorReason`.
  - Pre-populated for the entire batch immediately after destination folders are created and throttled to ~250ms UI state emissions.
- **Scoped Gallery State**:
  - Carries target `startFileId`, `folderId`, `fromSearch`, and filter/sort context so the Full-Screen Image Gallery loads the complete ordered matching image list from the database rather than a dashboard preview slice.

### Interactive Component & State Mapping

- **Parallel Folder & Manual Upload Workers**:
  - Pre-create all mirrored folders/subfolders upfront inside a folder-creation mutex before dispatching worker coroutines/promises.
  - Each worker polls `PowerThermalMonitor` (Android) / `evaluatePowerGuard` (Expo) before picking the next queued item:
    - Charging & cool -> **3 concurrent uploads**
    - Healthy battery & cool -> **2 concurrent uploads**
    - Warm thermal or battery under threshold -> **1 concurrent upload** + cooldown delay
    - Overheating or critical battery / Low Power Mode -> pause gracefully and persist resumable state
  - Drives both Native `UploadCoordinator` / `LiveBackupStatusCard` and Expo `liveBackupStore` / `PendingSection` in real time.
- **Grid vs. List & Context Menu Routing**:
  - Toggle switches `FilesViewMode` across **Files**, **Folder Detail**, and **Search** on both Native Android and Expo.
  - **List View** renders the `⋮` action button triggering the shared File Actions Sheet; **Grid View** suppresses the `⋮` button cleanly while keeping long-press multi-select and tap-to-open.
- **Full-Screen Image Gallery Actions**:
  - Clicking an image from **any** screen navigates directly to the Full-Screen Gallery screen (non-images still open File Inspector / Details).
  - Bottom bar handlers wire directly to: OS Share sheet, MediaStore/MediaLibrary **Save to Gallery**, Select mode handoff back to parent list, Full Info modal sheet, Edit modal (Move, Rename, Hold, Metadata Inspector, Open With), and Delete confirmation (Move to Trash, advancing pager or returning cleanly if last image).
- **Trash Multi-Select Batch Engine**:
  - Selecting **Select** (or long-pressing a trashed row) activates checkboxes + **Select All / Deselect All** + sticky batch bar with **Restore** and **Delete Forever**.
  - Batch purge deletes remote Telegram messages (where valid and not on Temporary Hold), cleans local thumbnails/cache files, removes SQLite/Room records in batch, and clears selection.

### Key Sequences & Integrations

```
[Tap Back Up]
     │
     ▼
Pre-create Mirrored Folders & Subfolders in Cloud + DB
     │
     ▼
Seed Live Items (PENDING) ──► Display Immediately in Folder & Uploads Views
     │
     ▼
Bounded Worker Pool (1–3 workers governed by Battery & Thermal State)
     ├── Unchanged signature ──► Skip cleanly
     ├── New file ─────────────► Chunked Upload ──► Insert Record ──► Mark COMPLETED
     └── Modified at same path ► Re-upload in-place ──► Update Record ► Mark UPDATED
```
