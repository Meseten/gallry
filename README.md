# Gallry v2

Gallry v2 is an offline gallery cleaner for Android and the web. Swipe through photos and videos, search with a local assistant, tag images on the device, and keep private files in a hidden encrypted vault. It uses no network.

- Version: 2.0.0
- Android package: `com.gallry.app` (versionCode 4)
- Release APK: [GitHub Releases](https://github.com/Meseten/gallry/releases/latest) (asset `Gallry-v2.0.0.apk`)
- License: Apache-2.0
- Platforms: Android (Capacitor 8) and modern browsers (PWA)

## Table of contents

- [Documentation](#documentation)
- [Features](#features)
- [Algorithms](#algorithms)
- [Security model](#security-model)
- [Architecture and project layout](#architecture-and-project-layout)
- [Tech stack](#tech-stack)
- [Requirements](#requirements)
- [Commands](#commands)
- [Android build and APK](#android-build-and-apk)
- [Release signing](#release-signing)
- [On-device AI model](#on-device-ai-model)
- [Known limits](#known-limits)
- [Backup and data](#backup-and-data)

## Documentation

This README gives the full overview. Each topic also has a deep-dive file:

| File | What it covers |
| --- | --- |
| [`docs/ALGORITHMS.md`](./docs/ALGORITHMS.md) | Every algorithm in detail: random forest prediction (features, Gini impurity, tree building, bootstrap, voting, pseudocode, cost, limits), swipe physics, deck window, thumbnails, dHash duplicates and bursts, Ragie scoring and fuzzy search, vault crypto and lockout, AI preprocessing, native paging, caching, complexity table |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Layers, modules, data flow, native plugin APIs, storage map, build pipeline, tests |
| [`docs/SECURITY.md`](./docs/SECURITY.md) | Vault cryptography, lockout, auto-lock, screenshot blocking, Android hardening, web CSP, what is not protected |
| [`docs/AI_MODEL.md`](./docs/AI_MODEL.md) | Model facts, tensor shapes, preprocessing, output decoding, thresholds, how to replace the model |
| [`CHANGELOG.md`](./CHANGELOG.md) | Version history for v2.0.0 and v1.0.0 |
| [`PRIVACY.md`](./PRIVACY.md) | Privacy policy: no data collection, no network, permissions, vault, AI |
| [`LICENSE`](./LICENSE) | Apache License 2.0 |
| [`NOTICE`](./NOTICE) | Copyright and attribution notice |
| [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) | Third-party packages, model files, and their licenses |
| [`android/app/src/main/assets/README.md`](./android/app/src/main/assets/README.md) | Bundled model files and tensor interface |

## Features

### Swipe deck
- Swipe left to trash, right to keep, up to favorite, down to vault.
- Undo, redo, and skip. Undo and redo cover the last swipe actions.
- Progress is saved per album, so you can close the app and continue later.
- Progress bar and remaining count at the top.
- Swipe sensitivity setting: low, normal, high.
- Keyboard shortcut on the web: Arrow Left (trash), Arrow Right (keep), Arrow Up (star), Arrow Down (vault), Backspace (undo), Space (skip).
- A rejected swipe (locked vault, cancelled PIN) brings the card back.

### Folders and albums
- Loads device photos and videos from Android MediaStore in pages of 500.
- Album grid with a thumbnail, file count, and folder search.
- Permission error banner with a "Try Again" button.
- Web mode imports a local folder with the File System input.
- Stable web IDs so importing the same folder again does not create duplicates.

### Smart Views
- Duplicates
- Burst Photos
- Large Files (15MB+)
- Screenshots (by file name or folder name)
- AI tag views for the top tags with at least 2 files

### On-device AI tags
- Bundled TensorFlow Lite model (MobileNetV4 Conv Small, ImageNet-1k, int8, 4.1 MB).
- Runs fully offline on the phone. No download, no network.
- Tags show on the swipe card, in the details panel, in Ragie search, and in Smart Views.
- Batched background tagging (8 images per batch, 250 ms pause) with a cap of 400 images per session.
- Toggle on or off in Settings, with a tagged-photo counter.

### Ragie assistant
- Offline natural-language search by folder, month, year, date, relative date, color, size, duplicate, burst, and AI tag.
- Follow-up filters on the previous results.
- Batch actions with a confirm button: trash, favorite, vault.
- Greeting and help replies.
- Stats intent opens the settings dashboard.
- Quick prompt buttons send right away.
- Chat text is saved locally (last 100 messages).
- Result thumbnails open the matching item in the swipe deck.

### Media viewer
- Zoom, pan, double-tap zoom, and zoom buttons.
- Swipe and keyboard navigation between items.
- Slideshow (3 seconds per item).
- Share, file details, and trash/favorite state.
- Full vault viewer with the same controls, decryption on demand, and return-to-deck.

### Favorites
- Search, sort (newest, oldest, largest), multi-select, unfavorite, preview, slideshow, and share.
- Saved in IndexedDB, so favorites survive restarts.

### Trash bin
- Saved list with size total. The list clears after 30 days.
- Restore to the deck, delete selected, delete all, preview, and share.
- Android deletes through the system MediaStore trash dialog. The system asks the user first.
- Undo and redo steps for deleted files are removed.
- Confirmation before clearing the whole bin.

### Hidden vault
- Press and hold the Gallry logo for one second to open it. There is no visible vault button.
- AES-256-GCM encrypted files.
- PIN hashed with PBKDF2-SHA256.
- Lockout after 5 wrong PINs or answers for 30 seconds. The count survives an app restart.
- Auto-lock after 3 minutes of no use and when the app goes to the background.
- Recovery question unlocks the session without showing the PIN.
- Change PIN and recovery question, with full re-encryption of the vault.
- Encrypted backup export and import (JSON with base64).
- Screenshots and recent-app previews blocked while open (`FLAG_SECURE`).
- Vault size and item count in Settings.

### Settings
- Theme: dark, light, system. Accent color.
- Haptics toggle.
- Default video mute.
- Swipe sensitivity.
- On-device AI tags toggle with progress.
- Storage metrics: space cleared, library size, photo/video counts, bin/vault/favorite sizes.
- Keep/trash/star rate bar.
- Vault backup export/import.
- Settings and statistics export/import.
- Show the tour again.
- Reset AI data and statistics.
- Delete all app data.
- Web folder import.

### Other
- Hidden vault button, long-press discoverable through the first-run tour.
- Error boundary with a local error log (last 10 errors).
- PWA manifest and service worker for offline web use.
- In-app toasts with cleanup.
- First-run onboarding tour.
- Light, dark, and system theme support.
- Safe-area padding for notch phones.
- Accessible labels on icon buttons, focus outlines, reduced-motion CSS.
- No analytics, no telemetry, no remote logging.

## Algorithms

### 1. Swipe gesture and physics (`src/components/SwipeCard.tsx`)

- Card motion uses Framer Motion `x` and `y` motion values.
- Rotation: `rotate = x` mapped from `[-300, 300]` to `[-12°, 12°]`.
- Direction labels fade in: NOPE (left), KEEP (right), STAR (up), VAULT (down).
- A drag commits when the offset or velocity passes a threshold:

| Sensitivity | Distance threshold | Velocity threshold |
| --- | --- | --- |
| low | 150 px | 1000 px/s |
| normal | 110 px | 750 px/s |
| high | 70 px | 500 px/s |

- A committed card animates off-screen with a spring (stiffness 400, damping 30).
- The swipe handler returns a boolean promise. If it resolves `false` (for example the vault is locked), the card springs back to the center (stiffness 320, damping 22).
- Tap haptics use `@capacitor/haptics` if enabled.

### 2. Deck window and image pipeline (`src/hooks/useSlidingDeck.ts`)

- Keeps decoded media only for `currentIndex - 1`, `currentIndex`, and `currentIndex + 1` (3 cards).
- Images larger than 1080 px on the long side are drawn to an `OffscreenCanvas` at 1080 px and encoded as JPEG at quality 0.85.
- Videos use their direct URL.
- Every `blob:` URL that leaves the window is revoked with `URL.revokeObjectURL`. All remaining URLs are revoked on unmount.
- Async work is cancelled with a flag when the window changes.

### 3. Grid thumbnails (`src/components/MediaThumb.tsx`)

- Grid images are decoded and drawn to a 256 px `OffscreenCanvas`, then encoded as JPEG at quality 0.78.
- A small pool allows 4 thumbnail jobs at once. Extra jobs wait in a queue.
- Each thumbnail owns its `blob:` URL and revokes it on unmount or item change.
- Videos use their own URL directly.
- This cuts memory use a lot on folders with thousands of photos.

### 4. Duplicate, burst, and color detection (`src/workers/mediaProcessor.worker.ts`)

Runs in a Web Worker, 50 images per batch.

**Dominant color**
- Draws the image into a 1 x 1 pixel canvas.
- Gets the average RGB.
- Picks the nearest of 11 named colors by Euclidean distance: red, green, blue, yellow, cyan, purple, orange, pink, black, white, gray.

**dHash (difference hash)**
- The image is decoded at 64 x 64 with `createImageBitmap`.
- Draws it into a 9 x 8 canvas.
- For each of 8 rows and 8 columns, compares the brightness (average of R, G, B) of the left pixel and the right pixel.
- Writes `1` if left is brighter, else `0`. This gives a 64-bit hash string.

**Duplicate and burst**
- Each 64-bit hash is packed into two 32-bit integers (`hi`, `lo`).
- Hamming distance uses a bit-count (popcount) function: `popcount(hi XOR hi) + popcount(lo XOR lo)`.
- Distance <= 10 means duplicate.
- Distance <= 10 and time difference < 2 seconds also marks a burst.
- Distance <= 16 and time difference < 1.5 seconds marks a burst.
- Hashes are kept across batches, up to 4000 entries, so copies far apart in the library are found.
- Comparison stops at the first duplicate found.

**Result per image**
- `dHash`, dominant color, `isDuplicate`, `isBurst`.
- Used by Smart Views, the swipe card badge, and Ragie tokens.

### 5. Keep/trash prediction (`src/workers/predictive.worker.ts`)

A small random forest trained on the user's own swipes.

- Features (4): file size in bytes, time difference from the previous card in ms, hour of day (0–23), video flag (0/1).
- Labels: `TRASH` (swipe left) or `KEEP` (keep, star, vault).
- Forest: 7 decision trees. Each tree trains on a bootstrap sample drawn with replacement.
- Each tree searches every feature and every sample value at each node and picks the split with the lowest weighted Gini impurity.
- Stop rules: depth 5 (the root starts at depth 1, so at most 4 split levels), 2 or fewer samples, or a split that puts all rows on one side.
- Leaf label: majority vote; an exact tie goes to `TRASH`.
- Forest prediction: `TRASH` needs 4 or more of the 7 votes. The vote share is returned as `prob`.
- The forest fits at start when the saved dataset has 5 or more rows, and refits every 10 new swipes.
- The training set is saved in IndexedDB (`gallry_ml_dataset`).
- The swipe card shows a "Suggested Trash" badge when the forest predicts `TRASH`. It is a hint only and never deletes a file.

Full detail and pseudocode: [`docs/ALGORITHMS.md`](./docs/ALGORITHMS.md) section 1.

### 6. Ragie local search engine (`src/lib/ragEngine.ts`)

**Indexing**
- Each item becomes a document with a token set.
- Tokens come from: media type, album name (full and split by `_`, `-`, spaces), file ID parts, month name, short month, year, day of week, time of day bucket (morning 5–11, afternoon 12–16, evening 17–20, night otherwise), day number, exact date string (`august 10 2026`), size bucket (`large` > 5 MB, `small`, `heavy` > 15 MB, `light`), dominant colors, AI tag words, and flags `duplicate` and `burst`.

**Temporal parsing**
- Relative ranges: today, yesterday, this week, last week, this month, last month, and `<n> days ago`.
- A match in the range adds 40 points.

**Scoring**

| Match | Points |
| --- | --- |
| exact date string | 50 |
| time range | 40 |
| month (and year, if given) | 30 |
| color keyword | 15 |
| exact token | 6 |
| fuzzy token | 4 |
| exact token word match (after filters) | required count |

- A year token makes the month and year check strict: a month match counts only if the year also matches.

**Fuzzy matching**
- Exact match passes.
- Words of 3 characters or fewer must match exactly (this blocks noisy guesses).
- A substring match passes (`screen` matches `screenshot`).
- Levenshtein edit distance is allowed by length: 1 edit for 4–5 letters, 2 edits for 6–8 letters, 3 edits for 9+ letters.

**Filtering rules**
- The query is split into tokens. Function words and command words are ignored.
- Content tokens are the rest. At least `ceil(content / 2)` content tokens must match.
- All date tokens (month, short month, 4-digit year) must match.
- Results need a score above 0 and at least one matched attribute.
- Results are sorted by score, highest first.

**Intents**
- Greeting / help: returns a short guide.
- Clear / reset / start over: clears the conversation memory.
- Stats words: returns `STATS_INTENT` and opens the dashboard. Words: stats, statistics, storage, space, memory, usage, analytics, how many.
- Action words: trash/delete/remove/clean/erase/destroy, favorite/star/heart/save/bookmark, vault/lock/hide/encrypt/secure.
- Follow-up words: these, those, them, only, filter, what about, from those, and.
- When action words appear with a follow-up word (or a very short command) and there is conversation memory, Ragie stages the previous results for that action and asks for confirmation.
- Otherwise, a follow-up filters only the previous result set.
- Action words combined with new search terms run the search first, show the matches, and stage the action.

**Conversation memory**
- Stores the last result set as documents.
- Cleared on a new search with 0 results, on reset, and on app reload.

### 7. Vault cryptography (`src/lib/cryptoVault.ts`)

- Key derivation: PBKDF2-SHA256 with 150,000 iterations and a random 16-byte salt, producing a 256-bit AES key.
- File encryption: AES-GCM with a random 12-byte IV per file. Stored fields: ciphertext, IV, salt, MIME type.
- Metadata: each vault entry stores item ID, file name, album, timestamp, and the encrypted payload in IndexedDB.
- PIN storage: `pbkdf2$<salt hex>$<hash hex>` in localStorage. Old unsalted SHA-256 hashes are still accepted and are upgraded to PBKDF2 on the first correct unlock.
- PIN compare: timing-safe character compare.
- Recovery: the PIN is encrypted with a key derived from the lowercased, trimmed security answer. A correct answer unlocks the session without showing the PIN.
- Lockout: 5 wrong PINs or answers trigger a 30-second lock. Failure count and lock end time are saved in localStorage.
- Auto-lock: 3 minutes without pointer or key activity, on `visibilitychange` hidden, and on Capacitor `appStateChange` inactive.
- Raw PIN: kept only in memory and cleared on lock or app close.
- Secure screen: the Android plugin adds and clears `WindowManager.LayoutParams.FLAG_SECURE` while the vault UI or a decrypted file is open.
- Change PIN: decrypts each vault file with the current PIN, then re-encrypts with the new PIN, saves, and swaps the metadata. Storage errors keep the old state.
- Backup export: JSON with base64 ciphertext, IV, salt, recovery payload, PIN hash, recovery question, and a type marker. No raw PIN.
- Backup import: checks the type marker, rebuilds byte buffers, saves vault and recovery data, and locks the screen.
- Viewer: decrypts to an in-memory `blob:` URL, revokes the old URL only after the new decrypt succeeds.

### 8. On-device AI tagging (`GallryAI.java`, `src/lib/GallryAI.ts`)

- Model: MobileNetV4 Conv Small, ImageNet-1k, int8 TFLite, 1000 classes.
- Model bytes are loaded from assets into a direct `ByteBuffer` and given to the TFLite `Interpreter` with up to 4 CPU threads.
- Labels come from `imagenet_labels.json`.
- Image decode uses `inSampleSize` down to about 448 px to keep memory low.
- Preprocessing: resize so the short side is 224 (bilinear), center crop to 224 x 224, read RGB pixels, write `pixel - 128` as signed bytes in RGB order.
- Inference: input `[1, 224, 224, 3]` int8, output `[1, 1000]` int8.
- Probability per class: `(value + 128) / 256`.
- Keeps up to 3 labels with probability >= 0.12; the JS layer keeps labels >= 0.15.
- Tagging runs 8 images per batch with a 250 ms pause. Results are stored in IndexedDB (`gallry_ai_tags`).
- If the model or a file fails, the plugin returns an empty label list and the app continues.

### 9. Native media loading (`GallryMediaPlugin.java`)

- Requests media permissions: `READ_MEDIA_IMAGES` and `READ_MEDIA_VIDEO` on Android 13+, storage permissions below that.
- Queries MediaStore for images and videos, sorted by `DATE_MODIFIED DESC, _ID DESC` (the ID tiebreaker keeps pages stable).
- Paging: API 30+ uses a Bundle with `QUERY_ARG_LIMIT`, `QUERY_ARG_OFFSET`, `QUERY_ARG_SQL_SELECTION`, and `QUERY_ARG_SQL_SORT_ORDER`. Older APIs use `LIMIT` and `OFFSET` in the sort order.
- JavaScript loads 500 items per page until a page is short.
- Trash: API 30+ uses `MediaStore.createTrashRequest` with a system dialog; older APIs delete directly.
- Share: uses the content URI when present, otherwise a FileProvider URI for the path. Adds `ClipData` and read permission.

### 10. Thumbnail and scrub cache limits

- Deck: 3 items, images capped at 1080 px, JPEG 0.85.
- Grid: 256 px, JPEG 0.78, 4 concurrent jobs.
- Object URLs are always revoked.

### 11. Service worker (`public/sw.js`)

- Cache name `gallry-cache-v2`.
- Page navigations: network first, cache fallback, then `/index.html` as a last resort.
- Static files: cache first, then network and cache the result.
- Old caches are deleted on activation.
- Web only. Registered in production builds.

### 12. Data persistence

**localStorage keys**

| Key | What it stores |
| --- | --- |
| `gallry_swiped_v1` | swiped item IDs per album |
| `gallry_last_album` | last opened album |
| `gallry_theme` | dark, light, or system |
| `gallry_accent` | accent color |
| `gallry_haptics` | haptics on or off |
| `gallry_mute_default` | video mute default |
| `gallry_swipe_sensitivity` | low, normal, high |
| `gallry_ai_tagging` | AI tags on or off |
| `gallry_vault_pin_hash` | PBKDF2 PIN hash |
| `gallry_vault_fails` | wrong PIN/answer count |
| `gallry_vault_lock_until` | lockout end time |
| `gallry_recovery_q` | recovery question |
| `gallry_onboarded` | tour seen |
| `gallry_error_log` | last 10 app errors |

**IndexedDB keys (localforage)**

| Key | What it stores |
| --- | --- |
| `gallry_secure_vault` | encrypted vault entries |
| `gallry_recovery_payload` | encrypted PIN recovery payload |
| `gallry_favorites` | favorite items |
| `gallry_trash` | trash items |
| `gallry_app_stats` | swipe counts, freed bytes |
| `gallry_ml_dataset` | swipe training data |
| `gallry_ai_tags` | AI tags per item |
| `gallry_chat_history` | last 100 chat messages |

## Security model

- Android manifest: no `INTERNET` permission, `allowBackup="false"`, `usesCleartextTraffic="false"`.
- FileProvider and the AndroidX startup provider are not exported. Only the launcher activity is exported.
- Content Security Policy in `index.html`: default `self`, no remote scripts, no objects, base-uri and form-action limited to self, scripts and styles limited to self plus inline (needed by the dev server), images and media allowed from self, blob, data, and content.
- Vault: AES-256-GCM, PBKDF2-SHA256, timing-safe compare, lockout persisted, auto-lock, `FLAG_SECURE`, PIN never displayed after recovery.
- Release build: R8 minify and resource shrinking, ProGuard keeps for Capacitor, Gallry plugins, and TensorFlow Lite.
- Export and import only accept JSON with the expected type marker. Passwords and PINs are never written in plain text.
- The app makes no network calls. On Android it cannot, because it has no INTERNET permission.

## Architecture and project layout

```
src/
  App.tsx                    app shell, screens, state, vault, settings
  main.tsx                   entry, error boundary, service worker
  index.css                  theme tokens, focus, reduced motion
  components/
    SwipeCard.tsx            drag card, zoom, details, video controls
    ChatbotRAG.tsx           chat UI, batch buttons, quick prompts
    MediaThumb.tsx           256 px thumbnail worker pool
    PreviewOverlay.tsx       full-screen viewer and slideshow
    ErrorBoundary.tsx        crash screen and local error log
  hooks/
    useUniversalGallery.ts   native paged loading, web folder import
    useSlidingDeck.ts        3-card decoded window and URL cleanup
  lib/
    cryptoVault.ts           AES-GCM, PBKDF2, recovery, backup packing
    ragEngine.ts             offline search and command intents
    GallryMedia.ts           media plugin bridge
    GallryAI.ts              AI plugin bridge
    driverConfig.ts          first-run tour
    haptics.ts               haptic helper with toggle
    useMediaUrl.ts           owned object URL hook
  workers/
    mediaProcessor.worker.ts   dHash, duplicates, burst, color
    predictive.worker.ts       random forest keep/trash
tests/
  logic.test.ts              Vitest tests for crypto and Ragie
public/                      logo, favicon, manifest, service worker
android/                     Capacitor Android project (Java plugins, Gradle)
docs/                        algorithm, architecture, security, and model docs
LICENSE, NOTICE              Apache-2.0 license and copyright notice
THIRD_PARTY_NOTICES.md       third-party packages, model files, licenses
PRIVACY.md                   privacy policy
CHANGELOG.md                 version history
```

Data flow:

1. Gallery hook loads media into album state.
2. Swipe deck or grid renders cards using owned object URLs.
3. Image metadata worker computes hashes and colors; results go to Smart Views, books, and Ragie.
4. Ragie indexes the library and answers queries; commands call the same swipe actions.
5. Vault entries encrypt before they are saved and decrypt only on demand.

## Tech stack

- React 19, TypeScript 6, Vite 8, Tailwind CSS 3, Framer Motion
- localforage (IndexedDB), Web Crypto, Web Workers, OffscreenCanvas
- Capacitor 8 (core, app, haptics, android, cli)
- TensorFlow Lite 2.16.1 (Java)
- driver.js tour, Lucide icons
- Vitest 5 tests, ESLint 10, typescript-eslint

## Requirements

- Node.js 20.19+ (`.nvmrc` uses Node 22)
- A full JDK 21 with `javac` for Android builds (`sudo apt install openjdk-21-jdk-headless`, or Android Studio's JDK)
- Android SDK platform 35 and build tools
- Android Studio is optional

## Commands

```bash
nvm use            # picks Node 22 from .nvmrc
npm install
npm run dev        # start the web dev server
npm run build      # typecheck and build to dist/
npm run lint       # run ESLint
npm test           # run unit tests
npm run preview    # preview the production build
```

## Android build and APK

```bash
npm run build
npx cap sync android
cd android
./gradlew assembleDebug      # debug APK
./gradlew assembleRelease    # signed release APK
```

Outputs:

- `android/app/build/outputs/apk/debug/Gallry.apk`
- `android/app/build/outputs/apk/release/Gallry.apk`
- Release upload copy: `Gallry-v2.0.0.apk` (ignored by git; download the shipped APK from GitHub Releases)

App facts:

- App name: Gallry v2
- App ID: `com.gallry.app`
- versionName 2.0.0, versionCode 4
- minSdk 23, targetSdk 35, compileSdk 35
- Only ARM libraries packed: `arm64-v8a`, `armeabi-v7a`
- Release APK about 11.7 MB, signed with APK Signature Scheme v2, zipaligned
- Permissions: media read permissions only. No internet permission.

## Release signing

The release build reads `android/keystore.properties` and `android/gallry-release.jks`. Both are local files and ignored by git. Keep a safe backup of the keystore. You need the same key for every future update. If the files are missing, the release build falls back to the debug key.

## On-device AI model

Bundled in `android/app/src/main/assets/`:

- `mobilenetv4_int8.tflite` - MobileNetV4 Conv Small, ImageNet-1k, int8 (4.1 MB)
- `imagenet_labels.json` - 1000 ImageNet labels

Links:

- Model: https://huggingface.co/anan19990108/mobilenetv4-conv-small-int8-onnx-tflite-qnn
- Original weights: https://huggingface.co/timm/mobilenetv4_conv_small.e2400_r224_in1k
- License: Apache-2.0

See `android/app/src/main/assets/README.md` for input and output details.

## License

Gallry v2 is open source under the [Apache License 2.0](./LICENSE). You may use, change, and redistribute it, including for commercial use, if you keep the copyright and license notices. See [`NOTICE`](./NOTICE) and [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) for bundled third-party works. The TensorFlow Lite model and MobileNetV4 weights are Apache-2.0.

## Privacy

Gallry collects no data. It has no accounts, no analytics, no ads, and no remote servers. The Android app has no `INTERNET` permission. All data stays on the device. Read the full [privacy policy](./PRIVACY.md).

## Known limits

- The vault PIN is 4 digits. PBKDF2 and the 5-try lockout slow guessing. Six digits or a passphrase would be stronger.
- The recovery question is low entropy by nature. Use the encrypted vault backup for real recovery.
- The random forest uses 4 simple metadata features and starts predicting after 5 samples. It repeats early habits and is a hint only.
- The web build cannot delete files from disk. The Android build can.
- The APK uses a local signing key, not a Play Store key.
- The Content Security Policy allows inline scripts because the dev server needs them.
- Native features (TensorFlow Lite tags, screenshot block) are built and checked statically. They were not yet run on a real phone in this build.
- `npm run lint` reports 4 hook dependency warnings for vault lock helpers. They are warnings, not errors.
- The app is English only. No translations yet.

## Backup and data

- All app data stays on the device (IndexedDB, localStorage, encrypted vault).
- Export encrypted vault files in Settings > Vault Backup.
- Export stats and settings in Settings > Data & Privacy.
- "Delete All Data" clears local data and reloads the app.
- Read the full [privacy policy](./PRIVACY.md) and [license](./LICENSE).
