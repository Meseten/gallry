# Gallry v2 - Security

This file describes the security design, the Android hardening, the vault cryptography, and what the app does not protect.

## 1. What Gallry protects

- **Vault files:** photos and videos moved into the hidden vault are encrypted with AES-256-GCM before they are saved. Only the vault UI can decrypt them.
- **Vault PIN:** never stored in plain text. Stored as a salted PBKDF2 hash.
- **Recovery answer:** used to derive a key that encrypts the PIN. The answer itself is not stored.
- **Screen content:** while the vault is open, Android blocks screenshots and recent-app previews.
- **App data:** statistics, favorites, trash, chat, tags, and prediction data stay on the device.
- **Network:** the Android app has no `INTERNET` permission, so it cannot send any data out. The web build blocks remote code and connections with a Content Security Policy.

## 2. Vault cryptography

### 2.1 Parameters

| Item | Value |
| --- | --- |
| Cipher | AES-GCM (Web Crypto AES-256) |
| Key size | 256 bits |
| IV size | 12 random bytes per encryption |
| KDF | PBKDF2 with HMAC-SHA256 |
| KDF iterations | 150,000 |
| KDF salt | 16 random bytes per PIN, per file, or per recovery payload |
| RNG | `crypto.getRandomValues` (browser / Android WebView secure RNG) |

### 2.2 PIN handling

- **Setup:** the user picks a 4-digit PIN. The app generates a random salt, derives the key, hashes it, and stores `pbkdf2$<salt hex>$<hash hex>` in `localStorage` under `gallry_vault_pin_hash`.
- **Unlock:** the app derives with the stored salt and compares in constant time (timing-safe loop). A correct PIN sets the raw PIN in memory (React ref) and unlocks the vault.
- **Legacy upgrade:** older builds stored a plain SHA-256 hex. `verifyPin` accepts it and the app replaces it with a PBKDF2 hash on the next correct unlock.
- **PIN change:** every vault file is decrypted with the old PIN and re-encrypted with the new PIN, then saved. If saving fails, the old state stays. The recovery payload is re-encrypted too.
- **Memory:** the raw PIN exists only in memory and is cleared on lock or app exit.

### 2.3 File encryption

- Each vault entry stores ciphertext, IV, salt, MIME type, and metadata (id, file name, album, timestamp), plus the original item size.
- The file bytes are encrypted with AES-GCM using the key derived from the current PIN.
- Entries are saved in IndexedDB `gallry_secure_vault` as base64.
- On view, the app decrypts to bytes, builds an object URL, and shows it. The URL is revoked after use or on lock. A broken preview bug was fixed by decrypting the new item before revoking the old URL.
- A vaulted item is removed from the normal gallery list. It can be shared from the viewer or unvaulted back to the device (Android).

### 2.4 Recovery

- The answer is trimmed and lowercased, then used with PBKDF2 and a random salt to derive a key.
- The raw PIN is encrypted with that key (AES-GCM) and saved in IndexedDB `gallry_recovery_payload`.
- A correct answer decrypts the PIN into memory and unlocks the session without showing the PIN.
- A wrong answer counts toward the same 5-try lockout as a wrong PIN.

### 2.5 Lockout

- Failed attempts are counted in `gallry_vault_fails`.
- After 5 failures, `gallry_vault_lock_until` is set to now + 30 seconds and the count resets.
- Failures and lock end are persisted in localStorage. Reopening the app does not reset the lock.
- Both PIN entry and recovery unlock are disabled during the lock. The UI shows the remaining seconds.

### 2.6 Auto-lock

The vault locks when any of these happen:

- 3 minutes pass without pointer, key, or touch activity.
- The page becomes hidden (`visibilitychange`).
- The Capacitor app state becomes inactive (`appStateChange`).

Locking clears the key and PIN from memory, revokes the vault preview URL, closes the vault viewer, and clears the secure-screen flag.

### 2.7 Screenshot blocking

- `GallryMedia.setSecureScreen({ enabled: true })` adds `WindowManager.LayoutParams.FLAG_SECURE` to the Android window.
- When set, Android blocks screenshots and hides the content in the recent-apps preview.
- The flag is cleared when the vault closes.
- The flag is set only for the vault and vault item views, so normal gallery screenshots still work.

### 2.8 Hidden entry point

- The vault has no visible button. The user must press and hold the Gallry logo for one second.
- The first-run tour explains this.
- This hides the vault from casual use. It is not a security boundary by itself; the PIN and encryption are.

### 2.9 Encrypted backup

- Export writes a JSON file with base64 fields: vault entries, PIN hash, recovery question, recovery payload, export time, and a `type` marker.
- No plain PIN and no plain files are in the backup.
- Import checks the marker, rebuilds byte buffers, replaces vault data, and locks the vault.
- Keep backups private. Anyone with the backup and the PIN can decrypt it; without the PIN, PBKDF2 slows guessing but a 4-digit PIN can be brute forced offline.

## 3. Android hardening

`android/app/src/main/AndroidManifest.xml` and Gradle:

- **No `INTERNET` permission.** The app cannot open a network connection.
- **No other dangerous permissions** except media read permissions.
- `android:allowBackup="false"` so Android cloud backup does not copy app data.
- `android:usesCleartextTraffic="false"`.
- Only the launcher activity is exported. Providers (FileProvider, AndroidX startup) are not exported.
- Release build: R8 minify and resource shrinking on.
- ProGuard keeps only Capacitor, Gallry plugins, and TensorFlow Lite classes.
- Signing key and `keystore.properties` are ignored by git. The keystore is local; keep a backup.
- Debug builds use the debug key and are not for distribution.

## 4. Web hardening

- `index.html` sets a Content Security Policy:
  - `default-src 'self'`
  - `script-src 'self' 'unsafe-inline'`
  - `style-src 'self' 'unsafe-inline'`
  - `img-src 'self' data: blob: content:`
  - `media-src 'self' blob: data: content:`
  - `connect-src 'self'`
  - `font-src 'self' data:`
  - `object-src 'none'`
  - `base-uri 'self'`
  - `form-action 'self'`
- `'unsafe-inline'` for scripts is needed by the dev server and Vite's module preload. A future hardening step can remove it for production with hashes.
- The service worker caches only same-origin assets. No remote origins are cached.
- The web build has no telemetry, no analytics, and no remote API calls.

## 5. Data at rest and in transit

- No data is transmitted. There is no server.
- Non-vault data (favorites, trash, stats, AI tags, chat, ML dataset) is stored unencrypted in IndexedDB and localStorage. It stays inside the app's private storage area on Android.
- Vault data is always encrypted at rest.
- Deleting all data in Settings clears local data and reloads the app. System backups of unencrypted app data are disabled on Android.

## 6. Native plugin boundary

- Web content calls native code only through the two registered Capacitor plugins:
  - `GallryMedia`: `loadMedia`, `deleteMedia`, `shareMedia`, `setSecureScreen`.
  - `GallryAI`: `classify`.
- File paths passed to `GallryAI.classify` come from MediaStore rows loaded by the same app. The plugin decodes the file locally and returns labels only.
- Deleting uses the Android system trash dialog on Android 11+, so the user confirms in system UI.
- Sharing uses a content URI with a read grant, not a public file path.

## 7. What is not protected

- The vault PIN is 4 digits (10,000 combinations). PBKDF2 at 150,000 iterations slows guessing, and the 5-try lockout stops on-device guessing. An attacker with a copy of the vault data can guess offline. A 6-digit PIN or passphrase would be stronger.
- The recovery question is low entropy. Prefer the encrypted vault backup for real recovery.
- Non-vault gallery files stay where the system keeps them. Gallry does not encrypt them.
- Rooted devices or a compromised OS can read app memory and files. No app can fully prevent that.
- The web build cannot delete files from disk, and its CSP still allows inline scripts.
- `npm run lint` reports 4 hook dependency warnings in vault lock helpers. They do not change the security behavior, but review them before large refactors.

## 8. Reporting a problem

This is a private project. Report security issues to the repository owner directly. Do not open a public issue with exploit details.
