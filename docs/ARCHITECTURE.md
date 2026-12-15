# Gallry v2 - Architecture

This file explains how the parts of Gallry v2 fit together: layers, modules, data flow, storage, native bridges, and the build pipeline.

## 1. Big picture

```
+---------------------------------------------------------------+
|                        UI (React 19)                          |
|  App.tsx: screens, state, swipe actions, vault UI, settings   |
|  SwipeCard / ChatbotRAG / MediaThumb / PreviewOverlay         |
+-------------------------------+-------------------------------+
|                         Hooks and lib                         |
|  useUniversalGallery  useSlidingDeck  ragEngine  cryptoVault  |
|  GallryMedia bridge   GallryAI bridge   haptics  tour         |
+-----------+-------------------------------------+-------------+
|  Web Workers                                 | Capacitor     |
|  mediaProcessor.worker (dHash, color)        | plugins       |
|  predictive.worker (random forest)           +-------+-------+
|                                              | Android native|
|  IndexedDB (localforage) + localStorage      | Java plugins  |
|  Service worker (web only)                   | MediaStore    |
|                                              | TensorFlowLit |
+----------------------------------------------+---------------+
```

The same web bundle runs in two places:

1. A browser (PWA, with folder import and a service worker).
2. An Android WebView inside Capacitor, with native MediaStore access, on-device AI tags, haptics, and screenshot blocking.

Platform code is reached through two small bridge modules, `src/lib/GallryMedia.ts` and `src/lib/GallryAI.ts`. On the web they report "not available" and the app falls back to web behavior.

## 2. Modules

### 2.1 App shell (`src/App.tsx`)

One large component owns the application state and screens:

- **Gallery state:** albums, selected album, media items, loading, permission error, paging (`useUniversalGallery`).
- **Swipe state:** deck, current index, undo/redo stacks, swiped IDs per album, favorites, trash, stats, predictions.
- **UI state:** active tab (swipe, folders, favorites, trash, settings, smart views), preview overlay, toasts, slideshow, tour.
- **Vault state:** locked/unlocked, PIN setup, PIN entry, lockout timer, recovery flow, encrypted entries, auto-lock timer, backup export/import.
- **Settings:** theme, accent, haptics, mute default, swipe sensitivity, AI tagging, data export/import, reset, delete all.

Heavy logic lives outside this file: crypto in `cryptoVault.ts`, search in `ragEngine.ts`, paging in `useUniversalGallery.ts`, hashing in the worker, prediction in its worker.

### 2.2 Media loading (`src/hooks/useUniversalGallery.ts`)

- **Android:** calls `GallryMedia.loadMedia({ offset, limit: 500 })` in a loop until a short page arrives. Items are mapped to `AppMediaItem` with a stable id, album name from the folder path, type, size, timestamp, URL, and optional content URI. `retryLoad()` re-requests permission and reloads after a permission error.
- **Web:** a folder input reads files with the File System API. IDs are derived from the relative path so a second import of the same folder updates items instead of duplicating them. Object URLs are created for each file.
- Albums are built by grouping items by album name, sorted by most recent item, with a cover item and a count.

### 2.3 Swipe deck (`src/hooks/useSlidingDeck.ts`, `src/components/SwipeCard.tsx`)

- The hook returns URLs for the current, previous, and next card. Images over 1080 px are downscaled through an `OffscreenCanvas` to JPEG 0.85. Old object URLs are revoked.
- `SwipeCard` handles drag with Framer Motion, rotation, four direction labels, threshold checks, off-screen spring animation, and a reset spring when the swipe promise resolves `false`.
- `App.tsx` maps a direction to an action:
  - left -> remove from deck, add to trash, update stats
  - right -> remove from deck, add to stats
  - up -> toggle favorite, remove from deck
  - down -> open vault; if locked, ask for PIN first; if the user cancels, return `false` so the card returns
- Undo and redo stacks hold the action and its payload. Progress (`swipedIds`) is saved per album in localStorage.

### 2.4 Image worker (`src/workers/mediaProcessor.worker.ts`)

- Input: image URLs or blobs in batches of 50.
- Output per image: 64-bit dHash string, dominant color name, `isDuplicate`, `isBurst`.
- Keeps hashes across batches (cap 4000) so duplicates in different batches are caught.
- Results are stored in the metadata map in app state and passed to smart views, screenshot detection, and Ragie.

### 2.5 Prediction worker (`src/workers/predictive.worker.ts`)

- Keeps a random forest (7 trees) and the training set in memory.
- Messages: `INIT` (load saved dataset, fit if >= 5 rows), `TRAIN` (add row, refit every 10, sync dataset), `PREDICT` (return label and vote share), `PREDICTION_RESULT`, `SYNC_DATASET`.
- The app saves the dataset to IndexedDB `gallry_ml_dataset` and caches session predictions in React state.
- Details are in `docs/ALGORITHMS.md` section 1.

### 2.6 Ragie (`src/lib/ragEngine.ts`, `src/components/ChatbotRAG.tsx`)

- `LocalRAGEngine` is a class with `indexLibrary(items, meta, aiTags)` and `query(text)`.
- `ChatbotRAG` lazy loads its own chunk, keeps chat messages, quick prompts, result thumbnails, and batch action buttons. It sends commands to `App.tsx`, which shows a confirm card, then runs the same action as a swipe.
- Chat history is persisted in IndexedDB `gallry_chat_history` (last 100 messages).
- Details are in `docs/ALGORITHMS.md` section 6.

### 2.7 Vault (`src/lib/cryptoVault.ts`, vault code in `src/App.tsx`)

- Crypto helpers: `deriveKeyFromPin`, `hashPin`, `verifyPin` (PBKDF2 plus legacy SHA-256),
  `encryptBytes`, `decryptBytes`, recovery payload encrypt/decrypt, timing-safe compare.
- The vault opens only through a one-second long-press on the Gallry logo. There is no visible button.
- Lock state is derived from the raw PIN held in a React ref. Locking wipes it.
- Vault entries, their ciphertext, and the recovery payload live in IndexedDB. PIN hash, fail count, lock end, and recovery question live in localStorage.
- Backup export creates a JSON file with encrypted payloads only. Import validates the type marker and restores.
- Android secure screen: `GallryMedia.setSecureScreen({ enabled })` adds or clears `FLAG_SECURE` while the vault is open or a decrypted item is shown.
- Details are in `docs/SECURITY.md`.

### 2.8 Viewer (`src/components/PreviewOverlay.tsx`)

Shared full-screen viewer used by favorites, trash, smart views, slideshow, and the vault. Supports zoom (buttons, double-tap, pinch), pan, next/previous via buttons, swipe, and keys, slideshow (3 s), share, and close.

### 2.9 Thumbnails (`src/components/MediaThumb.tsx`)

Owns one object URL per item, downscales to 256 px JPEG 0.78 in an `OffscreenCanvas`, and limits work to 4 concurrent jobs with a queue. Revokes URLs on unmount.

### 2.10 Error handling and toasts

- `ErrorBoundary` catches render errors, shows a recovery screen, and keeps the last 10 errors in localStorage `gallry_error_log`.
- Toasts are announced in one place and cleared by timers that are cleaned up on unmount.

### 2.11 Haptics (`src/lib/haptics.ts`)

Calls Capacitor Haptics when available and when the haptics setting is on. Silent on web and on errors.

## 3. Data flow

### 3.1 App start

1. Read settings from localStorage (theme, accent, haptics, mute, sensitivity, AI tagging, tour flag).
2. Load favorites, trash, stats, vault metadata, AI tags, chat history, ML dataset from IndexedDB.
3. Run the trash 30-day cleanup.
4. Register workers and initialize the forest from the saved dataset.
5. Load media: Android pages in groups of 500; web waits for folder selection.
6. Rebuild albums; if an album was open before, open it at the saved position.
7. Run the image worker on the visible album in batches; then update duplicate/burst/color data, smart counts, and Ragie index.

### 3.2 A swipe

1. User drags a card; `SwipeCard` decides the direction or snaps back.
2. `App.handleCardSwipe` runs the action:
   - Trash: add to trash list, remove from deck, record stats, send `TRAIN TRASH` to the forest worker.
   - Keep: remove from deck, record stats, send `TRAIN KEEP`.
   - Star: toggle favorite, remove from deck, send `TRAIN KEEP`.
   - Vault: if the vault is locked open the PIN flow. On success, encrypt the file, add to the vault, remove from deck, send `TRAIN KEEP`. On cancel, return `false`.
3. Push the undo entry, advance the deck, persist swiped IDs, and preload predictions for the next cards.
4. The deck hook builds the next card image and revokes the URL of the card that left the window.

### 3.3 AI tagging

1. When media loads and `gallry_ai_tagging` is on and the platform is Android, the app loops images without tags.
2. Calls `GallryAI.classify({ path })` in batches of 8 with a 250 ms pause, at most 400 per session.
3. Stores tags in `gallry_ai_tags`, then updates the Ragie index and smart tag views.

### 3.4 Ragie query

1. User sends text or taps a quick prompt.
2. `LocalRAGEngine.query` detects intent, scores documents, and returns matches plus an optional command.
3. The UI shows thumbnails and a confirm button for commands.
4. Confirm calls the same action code as the swipe deck and updates stats and lists.

### 3.5 Vault item view

1. User taps a vault item.
2. The app decrypts bytes with the in-memory key, creates an object URL, and sets the viewer item.
3. The old URL is revoked after the new one exists (this fixed a broken preview).
4. Closing revokes the URL. Locking clears the key and the preview.

## 4. Android layer

```
android/app/src/main/java/com/gallry/app/
  MainActivity.java          registers GallryMediaPlugin and GallryAI
  GallryMediaPlugin.java     loadMedia, deleteMedia, shareMedia, setSecureScreen, permissions
  GallryAI.java              TensorFlow Lite MobileNetV4 inference
```

- `MainActivity` extends `BridgeActivity` and registers both plugins before `super.onCreate`.
- `GallryMediaPlugin` is a Capacitor plugin named `GallryMedia`:
  - `loadMedia({ offset, limit }) -> { items, hasMore }`
  - `deleteMedia({ items }) -> { deleted }`
  - `shareMedia({ item }) -> { shared }`
  - `setSecureScreen({ enabled }) -> { enabled }`
  - permission checks use Capacitor `@Permission` / `@PermissionCallback`
- `GallryAI` is a Capacitor plugin named `GallryAI`:
  - `classify({ path }) -> { labels: string[] }`
  - loads `mobilenetv4_int8.tflite` and `imagenet_labels.json` from assets once.
- Gradle: minSdk 23, compileSdk 35, targetSdk 35, ABI filters `arm64-v8a` and `armeabi-v7a`, TensorFlow Lite `2.16.1`, R8 minify with ProGuard keep rules for Capacitor, plugins, and TFLite.
- The release APK is renamed to `Gallry.apk`. The signed key comes from `android/keystore.properties` plus `android/gallry-release.jks` (both ignored by git).

## 5. Storage map

### localStorage

| Key | Contents |
| --- | --- |
| `gallry_swiped_v1` | swiped item IDs per album |
| `gallry_last_album` | last open album |
| `gallry_theme` | `dark`, `light`, `system` |
| `gallry_accent` | accent color name |
| `gallry_haptics` | `true` / `false` |
| `gallry_mute_default` | `true` / `false` |
| `gallry_swipe_sensitivity` | `low`, `normal`, `high` |
| `gallry_ai_tagging` | `true` / `false` |
| `gallry_vault_pin_hash` | `pbkdf2$salt$hash` or legacy SHA-256 |
| `gallry_vault_fails` | wrong PIN/answer count |
| `gallry_vault_lock_until` | lockout end timestamp |
| `gallry_recovery_q` | recovery question text |
| `gallry_onboarded` | tour seen flag |
| `gallry_error_log` | last 10 errors |

### IndexedDB (localforage)

| Key | Contents |
| --- | --- |
| `gallry_secure_vault` | encrypted vault entries |
| `gallry_recovery_payload` | encrypted PIN for recovery |
| `gallry_favorites` | favorite items |
| `gallry_trash` | trash items with delete time |
| `gallry_app_stats` | swipe counts and freed bytes |
| `gallry_ml_dataset` | random forest training rows |
| `gallry_ai_tags` | tags per item id |
| `gallry_chat_history` | last 100 chat messages |

## 6. Build pipeline

1. `npm run build` runs `tsc -b` and Vite. Output goes to `dist/`.
2. `npx cap sync android` copies `dist/` into `android/app/src/main/assets/public/` and updates native dependencies.
3. `./gradlew assembleRelease` compiles the Java plugins, packs the web bundle and model assets, minifies with R8, signs with the release key, and aligns the APK.
4. `./gradlew assembleDebug` builds the debug APK for quick device tests.
5. Post-build checks: `apksigner verify`, `zipalign -c`, `aapt2 dump badging`, compare bundle hash in APK to `dist/`.

CI is not set up. Builds run locally with JDK 21 and Node 22 (`.nvmrc`).

## 7. Tests

- `tests/logic.test.ts` (Vitest) covers vault crypto (encrypt/decrypt round trip, wrong PIN, PIN hash/verify, legacy hash upgrade, recovery payload) and Ragie search (month+year strict filter, fuzzy token, color, follow-up, action intent).
- Lint: `npm run lint` with ESLint and typescript-eslint. Four hook dependency warnings remain for vault lock helpers.
- Type check: part of `npm run build`.

## 8. Adding a feature

1. Keep platform calls behind `GallryMedia.ts` or `GallryAI.ts` so web builds still compile and work.
2. Put pure logic in `src/lib/` or a worker so Vitest can test it.
3. Add storage keys to the tables above and to `docs/ARCHITECTURE.md`.
4. Rebuild the web bundle, sync Android, rebuild the APK, and update `CHANGELOG.md` and the version in `package.json` and `android/app/build.gradle`.
