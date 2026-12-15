# Changelog

All notable changes to Gallry are recorded here. Versions follow the Android `versionName` and `versionCode`.

## Unreleased - open source preparation

### Added
- `LICENSE` (Apache License 2.0), `NOTICE`, and `THIRD_PARTY_NOTICES.md`.
- `PRIVACY.md` privacy policy: no data collection, no network, permissions, vault, and AI notes.
- Apache-2.0 license field in `package.json`.

### Changed
- Repository is now public.
- Release APKs are distributed only from GitHub Releases and are no longer tracked in git.
- `knowledge.md` agent instruction file removed from the repository and from git history.
- README links to the new license, notice, and privacy files.

Renamed to Gallry v2 with a full documentation pass.

### Changed
- App name is now **Gallry v2** (`com.gallry.app`, versionName 2.0.0, versionCode 4).
- Settings footer shows `Gallry v2.0.0`.
- APK copy is named `Gallry-v2.0.0.apk`.
- README rewritten for v2 with links to detailed docs.

### Added
- `docs/ALGORITHMS.md`: every algorithm with steps, thresholds, pseudocode, cost, and limits. Includes the random forest keep/trash prediction (features, Gini impurity, tree building, bootstrap, voting, lifecycle, pseudocode), dHash and duplicate/burst rules, Ragie scoring and fuzzy search, vault crypto and lockout, AI preprocessing and decoding, swipes, thumbnails, paging, and caching.
- `docs/ARCHITECTURE.md`: layers, modules, data flow, plugin APIs, storage map, and build pipeline.
- `docs/SECURITY.md`: threat model, vault cryptography, Android hardening, web CSP, and what is not protected.
- `docs/AI_MODEL.md`: model facts, tensors, preprocessing, thresholds, and how to replace the model.
- `CHANGELOG.md`: this file.
- Repository description and topics on GitHub.

### Fixed
- Docs now match the code for the random forest: the root starts at depth 1 (at most 4 split levels), leaf ties go to TRASH, a forest prediction needs 4 of 7 votes, and training starts at 5 rows.

## v1.0.0 - versionCode 3

First full release.

### Added
- Swipe deck with undo, redo, skip, per-album saved progress, undo/redo stacks, and keyboard shortcuts.
- Hidden vault behind a one-second logo long-press.
- Vault conversion to PBKDF2-SHA256 PIN hashing with legacy SHA-256 upgrade.
- 5-attempt, 30-second lockout saved across restarts.
- Auto-lock after 3 minutes and on background.
- Encrypted vault backup export and import.
- Android `FLAG_SECURE` screenshot and recent-app protection while the vault is open.
- On-device AI tags with bundled MobileNetV4 int8 TensorFlow Lite model.
- Smart Views for duplicates, burst photos, large files, screenshots, and AI tags.
- Ragie assistant improvements: strict month+year filter, content token matching, greetings, stats intent, quick prompts, chat history, batch commands.
- Favorites: search, sort, multi-select, unfavorite, preview, slideshow, share.
- Trash bin: persisted, 30-day cleanup, restore to deck, preview, select, confirm before clear.
- Shared preview overlay with zoom, pan, slideshow, keyboard navigation.
- Thumbnail pool with 256 px JPEG thumbnails and URL cleanup.
- Deck window with 3 items and 1080 px downscale.
- dHash duplicate and burst detection across batches with bit-count Hamming distance.
- Random forest keep/trash prediction in a Web Worker.
- Paged native media loading (500 per page).
- Random forest and dHash workers.
- Error boundary with local error log.
- Service worker, PWA manifest, CSP, offline caching.
- Vitest unit tests for vault crypto and Ragie search.
- Release hardening: no INTERNET permission, backup off, cleartext off, R8, ProGuard keep rules.
- Smaller release APK: 24.1 MB to 11.7 MB with int8 model and ARM-only libraries.
- README, asset README, `.nvmrc`.

### Fixed
- Card no longer stays off-screen when a vault swipe is cancelled or rejected.
- Vault preview URL no longer breaks (decrypt before revoking the old URL).
- Undo/redo steps removed for permanently deleted trash items.
- Vault entries deduplicated by id.
- Build and lint updated for Node 22, capacitor haptics added.
