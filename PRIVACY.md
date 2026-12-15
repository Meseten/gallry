# Gallry v2 privacy policy

Effective date: December 15, 2026

Gallry is an offline gallery app for Android and the web. It does not collect, store, or send personal data.

## Summary

- No accounts.
- No analytics.
- No ads.
- No tracking.
- No remote servers.
- No data leaves your device through Gallry.

## Data we collect

None. Gallry has no company server and no network connection on Android. The Android app does not request the `INTERNET` permission, so Android blocks it from opening network connections.

## Data stored on your device

Gallry saves app data only on your device:

- Settings (theme, accent color, haptics, swipe sensitivity, video mute, AI tags).
- Swipe progress, favorites, trash bin items, and cleanup statistics.
- Chat text with the local assistant Ragie (last 100 messages).
- AI image tags made on the device.
- Swipe samples used by the on-device random forest prediction.
- Vault files, encrypted on the device, and a PIN hash, recovery question, and encrypted recovery data.

You can delete this data in the app with Settings > Delete All Data. Uninstalling the app removes its private data. Files you deleted from the trash are handled by the Android system.

## Permissions

- **Photos and videos (read):** used to show your gallery, find duplicates, and let you pick files. On Android 13 and newer this is `READ_MEDIA_IMAGES` and `READ_MEDIA_VIDEO`. Older versions use storage read permission.
- **Delete and share:** these open Android system dialogs. A file is deleted or shared only after you confirm.
- **No internet permission.**

## AI features

Image tags come from a small TensorFlow Lite model bundled inside the app. The model runs on the device. Images and tags are never uploaded.

The Ragie assistant is a local search engine. It runs on the device and does not call an online AI service.

## Vault

Vault files are encrypted on the device with AES-256-GCM before they are saved. Your PIN is stored only as a salted PBKDF2 hash. Recovery data is encrypted with a key derived from your recovery answer.

A vault backup is created only when you choose Export. The backup file stays where you save it. Gallry does not upload it. Keep the backup and PIN safe.

Screenshots and recent-app previews are blocked while the vault is open.

## Web version

The web version runs in your browser and keeps data in browser storage (IndexedDB and localStorage). It makes no network calls. A service worker caches the app files so it can run offline. You can clear the data by clearing site data or using Delete All Data in Settings.

## Children

Gallry does not collect data from anyone, including children.

## Changes

If this policy changes, the new version will be posted in this file with a new effective date. A change that adds data collection would also need a new app version and store disclosure.

## Contact

Questions or requests: open an issue at https://github.com/Meseten/gallry/issues or contact the repository owner through GitHub (https://github.com/Meseten).
