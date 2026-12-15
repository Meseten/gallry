# Gallry v2 - Algorithms

This file explains every algorithm in Gallry v2: the problem it solves, the data it uses, the steps it runs, the thresholds, and its limits. File names point to the source code.

| # | Algorithm | File | Runs in |
| --- | --- | --- | --- |
| 1 | Random forest keep/trash prediction | `src/workers/predictive.worker.ts` | Web Worker |
| 2 | Swipe gesture physics | `src/components/SwipeCard.tsx` | Main thread |
| 3 | Deck window and image downscale | `src/hooks/useSlidingDeck.ts` | Main thread |
| 4 | Thumbnail worker pool | `src/components/MediaThumb.tsx` | Main thread |
| 5 | Duplicate, burst, and color detection | `src/workers/mediaProcessor.worker.ts` | Web Worker |
| 6 | Ragie offline search and intents | `src/lib/ragEngine.ts` | Main thread |
| 7 | Vault cryptography and lockout | `src/lib/cryptoVault.ts` | Main thread |
| 8 | On-device AI image tagging | `android/app/src/main/java/com/gallry/app/GallryAI.java`, `src/lib/GallryAI.ts` | Android native |
| 9 | Native media paging | `GallryMediaPlugin.java` | Android native |
| 10 | Offline web caching | `public/sw.js` | Service worker |

---

## 1. Random forest keep/trash prediction

**Goal:** learn the user's own cleanup habits and show a "Suggested Trash" badge when a photo or video looks like one the user would delete. It is a hint only. It never deletes a file.

### 1.1 Features

Each card becomes a vector of 4 numbers:

| Index | Feature | Type | Unit / range | Why it is used |
| --- | --- | --- | --- | --- |
| 0 | `size` | number | bytes | Large files are deleted more often during cleanup |
| 1 | `timeDeltaToPrevious` | number | milliseconds | Photos taken close together often get the same decision |
| 2 | `hourOfDay` | number | 0 to 23 | Screenshots and late-night shots have patterns |
| 3 | `isVideo` | number | 0 or 1 | Videos are treated differently from photos |

Labels are one of two classes:

- `TRASH`: the user swiped left.
- `KEEP`: the user swiped right (keep), up (favorite), or down (vault).

### 1.2 Decision tree

Each tree is a binary tree of questions of the form `feature[index] < value`.

**Gini impurity** for a group of samples:

```
gini(group) = 1 - sum over classes c of (p_c)^2
```

where `p_c` is the fraction of samples in the group with class `c`.

**Weighted Gini** for a split into `left` and `right`:

```
weighted = gini(left) * |left| / total + gini(right) * |right| / total
```

Lower is better. A split that makes each side pure has a score of 0.

**Training one node (`build(data, depth)`)**

1. Stop and make a leaf if `depth >= 5`, or `data.length <= 2`, or no split tries were possible.
2. Otherwise, try every feature `i` from 0 to 3, and for each feature try every sample value `v` in `data`.
3. Split the data: `left = rows where features[i] < v`, `right = rows where features[i] >= v`.
4. Compute the weighted Gini score for the split.
5. Keep the split with the lowest score.
6. If the best split puts all rows on one side, stop and make a leaf.
7. Otherwise, store the question `(index, val)` and recurse on the left and right groups with `depth + 1`.

**Details from the code**

- The root is built with `depth = 1`, so a path has at most 4 split nodes (depth 1 to 4) and depth 5 is a leaf.
- There is no random feature subset at each node. Every split searches all 4 features.
- There is no feature scaling. Trees only compare values, so scaling is not needed.
- Split candidate values include duplicates. Duplicates just produce the same split again, which is harmless at this data size.

**Leaf label**

```
TRASH if trashCount >= data.length / 2 else KEEP
```

On an exact tie (equal numbers of TRASH and KEEP), the leaf predicts **TRASH**.

**Prediction for one sample**

Walk from the root. At each node go left if `feature[index] < val`, else go right. Stop at a leaf and return its label. An empty tree returns `KEEP`.

### 1.3 Random forest

- Number of trees: **7**.
- Training (`fit(data)`):
  1. Clear the old trees.
  2. For each of 7 trees, create a bootstrap sample of the same size as `data`: pick each entry with `data[floor(random() * data.length)]`, with replacement.
  3. Train one decision tree on that sample.
- Prediction (`predict(features)`):
  1. Ask all 7 trees for a vote (`TRASH` or `KEEP`).
  2. Count the `TRASH` votes.
  3. `prediction = TRASH` only when `trashCount > 7 / 2`, which means 4 or more trees vote TRASH.
  4. `prob = trashCount / 7` (0, 0.143, ..., 1).
  5. With no trained trees, return `KEEP` and `prob = 0`.

### 1.4 Lifecycle and storage

The worker keeps the training set in memory and sends it back to the app after each new sample. The app saves it to IndexedDB under the key `gallry_ml_dataset`.

| Event | Message | What happens |
| --- | --- | --- |
| App start | `INIT` with saved dataset | If the dataset has 5 or more rows, fit the forest |
| Swipe / keep / star / vault | `TRAIN` with vector and label | Add the row; refit every 10 rows (when `length % 10 === 0`); send `SYNC_DATASET` |
| Card shown | `PREDICT` with vector | Run the forest and post `PREDICTION_RESULT` with id, prediction, prob |

A saved dataset with fewer than 5 rows is kept but not trained on until it grows.

### 1.5 How the app uses a prediction

- The app requests a prediction for the current card and the next card when no prediction is stored for that id yet. `predictions` is a React state map from item id to `TRASH` or `KEEP`.
- `SwipeCard` shows the "Suggested Trash" badge only when `prediction === 'TRASH'`. It does not show a badge for `KEEP`.
- Predictions do not change swipe behavior, do not move cards, and do not delete files.
- Predictions are cached for the session only. They are recomputed after an app restart because the forest may have changed.

### 1.6 Pseudocode

```
forest = RandomForest(7)

fit(data):
  trees = []
  repeat 7 times:
    sample = [data[randomInt(0, len(data)-1)] for _ in range(len(data))]
    trees.append(trainTree(sample, depth=1))

trainTree(data, depth):
  if depth >= 5 or len(data) <= 2: return majority(data)
  best = none
  for feature in 0..3:
    for row in data:
      v = row.features[feature]
      left  = [r for r in data if r.features[feature] <  v]
      right = [r for r in data if r.features[feature] >= v]
      score = weightedGini(left, right)
      if best is none or score < best.score: best = (feature, v, left, right)
  if best.left is empty or best.right is empty: return majority(data)
  return Node(best.feature, best.v, trainTree(best.left, depth+1), trainTree(best.right, depth+1))

majority(data):
  return TRASH if count(TRASH) >= len(data) / 2 else KEEP

predict(x):
  votes = [walk(tree, x) for tree in trees]
  trashVotes = count(votes, TRASH)
  return (TRASH if trashVotes > 3.5 else KEEP, trashVotes / 7)

walk(node, x):
  if node is a label: return node
  return walk(node.left if x[node.feature] < node.value else node.right, x)
```

### 1.7 Cost

- Training one split node tries `4 * n` candidate splits. Each split filters `n` rows. One tree costs about `O(4 * n^2 * depth)` in the worst case. With a few hundred samples and 7 trees this takes milliseconds in a worker.
- Prediction is `O(7 * depth)`, effectively constant.
- Training happens in a Web Worker, so it never blocks a swipe animation.

### 1.8 Limits

- With very little data the forest repeats the user's first few decisions. The 5-row minimum avoids random noise.
- Features are simple on purpose. There is no image content in the prediction, only file metadata.
- The tree search checks every unique value, so many identical values waste time. A future version can sort values and test midpoints.
- The forest is not calibrated, so `prob` is a vote share, not a true probability.

---

## 2. Swipe gesture physics

**File:** `src/components/SwipeCard.tsx`

- The card position is two Framer Motion values: `x` and `y`.
- Rotation follows the horizontal offset: `rotate = x` mapped from `[-300, 300]` to `[-12deg, 12deg]`.
- Direction labels fade in: NOPE (left), KEEP (right), STAR (up), VAULT (down).
- A drag commits when the offset passes the distance threshold or the speed passes the velocity threshold.
- On commit, the card animates off-screen with a spring: stiffness 400, damping 30.
- The swipe handler (`onSwipe`) returns a promise. If it resolves `false` (vault locked, PIN cancelled, or action failed), the card springs back to the center with stiffness 320, damping 22. This fixed the bug where a rejected card stayed off-screen.
- Tap haptics run only when the user enabled haptics.

| Sensitivity | Distance | Velocity | Use |
| --- | --- | --- | --- |
| low | 150 px | 1000 px/s | Accidental swipes are unlikely |
| normal (default) | 110 px | 750 px/s | Balanced |
| high | 70 px | 500 px/s | Fast cleanup |

---

## 3. Deck window and image downscale

**File:** `src/hooks/useSlidingDeck.ts`

**Goal:** keep memory low while showing full-screen cards.

- The hook keeps decoded media only for three positions: `currentIndex - 1`, `currentIndex`, and `currentIndex + 1`.
- Images larger than 1080 px on the long side are drawn into an `OffscreenCanvas` with the same aspect ratio.
- The canvas result is encoded as a JPEG blob at quality 0.85 and turned into an object URL.
- Images at or below 1080 px use their direct URL.
- Videos use their direct URL. The card controls playback.
- When the window moves, every `blob:` URL that is no longer in the window is revoked with `URL.revokeObjectURL`.
- On unmount, every remaining card URL is revoked.
- A flag cancels pending async decode work when the current item changes before decoding finishes.

**Why:** a 12 MP photo can use 48 MB as a bitmap. A 1080 px JPEG is a few hundred KB and looks the same on a phone screen.

---

## 4. Thumbnail worker pool

**File:** `src/components/MediaThumb.tsx`

- Grid thumbnails are decoded, drawn into a 256 px `OffscreenCanvas`, and encoded as JPEG at quality 0.78.
- At most 4 thumbnail jobs run at the same time. Extra items wait in a queue.
- Each thumbnail owns its object URL and revokes it on unmount or when the item changes.
- Videos show a video icon and use their own URL.
- Fallback: if decoding or canvas fails, the component shows a placeholder icon.

---

## 5. Duplicate, burst, and color detection

**File:** `src/workers/mediaProcessor.worker.ts`

Runs in a Web Worker. Images are sent in batches of 50.

### 5.1 Dominant color

1. Draw the image into a 1 x 1 canvas with `drawImage`.
2. Read the single pixel with `getImageData`.
3. Get average R, G, B.
4. Compare the RGB to 11 named colors with Euclidean distance:
   `sqrt((r - cr)^2 + (g - cg)^2 + (b - cb)^2)`.
5. Pick the closest name: red, green, blue, yellow, cyan, purple, orange, pink, black, white, gray.
6. Store the color names on the item metadata. Ragie uses them as tokens.

### 5.2 dHash (difference hash)

1. Decode the image with `createImageBitmap`.
2. Draw it into a 9 x 8 canvas.
3. Read pixels. Brightness is `(R + G + B) / 3` (a luma-like average).
4. For each of 8 rows and 8 columns:
   - compare pixel `(x, y)` with pixel `(x + 1, y)`,
   - write `1` if the left pixel is brighter, else `0`.
5. 8 x 8 = 64 bits, stored as a 64-character string of `0` and `1`.
6. A small change in lighting or compression keeps most bits the same. A different photo flips about half the bits.

### 5.3 Bit packing and Hamming distance

For speed, each 64-bit hash is packed into two 32-bit integers: `hi` (first 32 bits) and `lo` (next 32 bits).

```
hamming(a, b) = popcount(a.hi XOR b.hi) + popcount(a.lo XOR b.lo)
```

`popcount` counts set bits in a 32-bit integer using bit tricks (multiply, shift, subtract, then `% 63`). The Hamming distance is the number of different bits, 0 to 64. Lower means more alike.

### 5.4 Duplicate and burst rules

Let `d` = Hamming distance and `dt` = absolute difference of `lastModified` in milliseconds.

| Rule | Result |
| --- | --- |
| `d <= 10` | duplicate |
| `d <= 10` and `dt < 2000` | duplicate and burst |
| `d <= 16` and `dt < 1500` | burst |

- Duplicate is checked first and stops the scan.
- The hash list is kept **across batches**, so copies far apart in the library are still found.
- The list is capped at 4000 hashes to bound run time.
- Time is compared with the other item's timestamp, not the previous card.

**Outputs per image:** `dHash`, dominant color, `isDuplicate`, `isBurst`. Smart Views, swipe cards, and Ragie all read this metadata.

---

## 6. Ragie offline search and intents

**File:** `src/lib/ragEngine.ts`

Ragie is a local search engine. It has no model weights and no network. It indexes media metadata, AI tags, and duplicate flags into a token set per item, then scores each item against the user's query.

### 6.1 Document tokens

For each item, tokens include:

- media type (`image` or `video`)
- album full name and album parts split on spaces, `_`, `-`
- file id parts split on spaces, `_`, `.`, `-`
- month name, short month, 4-digit year, day of week, day number, exact date string like `august 10 2026`
- time of day: morning (5-11), afternoon (12-16), evening (17-20), night (21-4)
- size bucket: `large` above 5 MB, `small` else; `heavy` above 15 MB, `light` else
- dominant colors from the image worker
- AI tag names and their split words
- `duplicate` and `burst` when set

### 6.2 Query tokens and stop words

The input is lowercased and split on spaces, commas, `?`, `.`, and `!`.

Ignored words: `find show me the pictures photos videos of in that are a an files please all look for from with on at by to my and or`, plus follow-up words, action words, and greetings.

Content tokens are the query tokens after removing ignored words. At least `max(1, ceil(contentTokens / 2))` content tokens must match a result. Date tokens (month, short month, 4-digit year) must **all** match.

### 6.3 Temporal ranges

| Phrase | Start | End |
| --- | --- | --- |
| today | local midnight | now |
| yesterday | previous day midnight | previous day 23:59:59.999 |
| this week | now - 7 days | now |
| last week | now - 14 days | now - 7 days |
| this month | first day of this month | now |
| last month | first day of last month | last moment of last month |
| `<n> days ago` | that day midnight | that day 23:59:59.999 |

A match adds 40 points.

### 6.4 Scoring

Each document gets points for every matching part:

| Match | Points | Attribute count |
| --- | --- | --- |
| exact date string in query | 50 | +2 |
| temporal range match | 40 | +1 |
| month match | 30 | +2 |
| color keyword match | 15 | +1 |
| exact token match | 6 | +1 |
| fuzzy token match | 4 | +1 |

- Month matching is strict when a year is in the query: a month counts only when the document has both the month and the year.
- Scoring counts each query token once against a document. A fuzzy check stops at the first matching doc token.
- A result needs `score > 0`, `matchedAttributes > 0`, enough content tokens, and all date tokens.

### 6.5 Fuzzy matching

1. Equal strings match.
2. Words of 3 characters or fewer must match exactly. This blocks noisy guesses.
3. A substring match passes (`screen` matches `screenshot`).
4. Otherwise, compute Levenshtein edit distance (insert, delete, substitute each cost 1):

| Word length | Allowed distance |
| --- | --- |
| <= 3 | 0 (exact only) |
| 4 to 5 | 1 |
| 6 to 8 | 2 |
| 9 or more | 3 |

### 6.6 Intents and order of checks

The engine checks in this order:

1. Empty query or empty library -> returns an empty result with a hint.
2. Greeting or help (`hi`, `hello`, `hey`, `good morning`, `who are you`, `what can you do`, `help`, ...) -> returns the help text.
3. Clear/reset (`clear`, `reset`, `start over`) -> clears conversation memory.
4. Stats words (`stats`, `statistics`, `storage`, `space`, `memory`, `usage`, `analytics`, `how many`) -> returns `STATS_INTENT`.
5. Action words with an existing result set and a follow-up cue (`these`, `them`, `those`, `all`, or 3 tokens or fewer) -> stages the previous results for the action and asks for confirmation.
6. Search. Follow-up words switch the search pool to the previous results. Action words with new search terms run the search and also attach a command.
7. If nothing matches and it was a follow-up, return the previous results and keep the context. Otherwise clear memory.

**Action words**

- Trash: `trash`, `delete`, `remove`, `clean`, `erase`, `destroy`
- Star: `favorite`, `star`, `heart`, `save`, `bookmark`
- Vault: `vault`, `lock`, `hide`, `encrypt`, `secure`

**Follow-up words:** `these`, `those`, `them`, `only`, `filter`, `what about`, `from those`, `and`.

### 6.7 Conversation memory

- The last result set is kept in memory for the session.
- It is cleared on reset, on a new search with 0 results, and on reload.
- The chat text itself (last 100 messages) is saved in IndexedDB under `gallry_chat_history`. It is not sent anywhere.

### 6.8 Example

Query `"large videos from august 2026"`:

- Tokens: `large`, `videos`, `august`, `2026`. Content tokens after removing stop words: `large`, `videos`, `august`, `2026`; required matches = 2. Date tokens: `august`, `2026`.
- A video from August 2026 that is 20 MB scores: month+year 30, `large` 6, `videos` 6, `2026` 6 = 48. It passes the date check and the content check.

Then `"delete these"`:

- Action word `delete`, cue `these`, memory is non-empty -> returns `TRASH_INTENT` for those items. The UI asks the user to confirm.

---

## 7. Vault cryptography and lockout

**File:** `src/lib/cryptoVault.ts`, vault logic in `src/App.tsx`

### 7.1 Key derivation

- Algorithm: PBKDF2 with HMAC-SHA256.
- Iterations: 150,000.
- Salt: 16 random bytes from `crypto.getRandomValues` for each PIN and each encrypted file.
- Output: 256-bit AES-GCM key.

### 7.2 File encryption

- AES-GCM with a random 12-byte IV per file.
- Each entry stores: ciphertext bytes, IV bytes, salt bytes, MIME type, item id, file name, album, timestamp.
- Ciphertext is stored in IndexedDB (`gallry_secure_vault`) as base64 strings. The vault metadata also tracks the total size.
- Decryption happens only when the user opens an item. The result is an in-memory object URL, revoked after use.

### 7.3 PIN hash and verification

- Stored format: `pbkdf2$<salt hex>$<hash hex>` in localStorage key `gallry_vault_pin_hash`.
- Verification derives the key with the stored salt and compares the hex strings in constant time (timing-safe loop over every character).
- Legacy format: old builds stored a plain SHA-256 hex of the PIN. `verifyPin` accepts it and the app upgrades it to PBKDF2 on the next correct unlock.

### 7.4 Recovery question

- The answer is normalized (trimmed, lowercased).
- A key is derived from the answer with PBKDF2, then the raw PIN is encrypted with AES-GCM.
- The encrypted payload lives in IndexedDB (`gallry_recovery_payload`). The question text lives in `gallry_recovery_q`.
- A correct answer decrypts the PIN into memory and unlocks the session. The PIN is not shown to the user.

### 7.5 Lockout state machine

| Event | Effect |
| --- | --- |
| Wrong PIN or answer | Increment `gallry_vault_fails` |
| 5 failures | Set `gallry_vault_lock_until = now + 30 s`, reset fail count |
| During lock | PIN and recovery unlock are disabled until the timer ends |
| App restart | Fail count and lock end time are read from localStorage |
| Correct unlock | Fail count resets to 0, lock end clears |

The state is saved in localStorage on purpose, so closing and reopening the app does not reset the counter.

### 7.6 Auto-lock

- 3 minutes without pointer, key, or touch activity locks the vault.
- `visibilitychange` to hidden (tab or app background) locks the vault.
- Capacitor `appStateChange` to inactive locks the vault.
- Lock clears the session key and the raw PIN from memory, revokes the vault preview URL, and removes the secure-screen flag.
- Changing the PIN or recovery question decrypts each vault file with the old PIN, encrypts again with the new PIN, and keeps the old state if saving fails.

### 7.7 Encrypted backup

Backup JSON fields:

- `type`: marker to reject unrelated JSON files
- vault entries (base64 ciphertext, IV, salt, MIME, metadata)
- `pinHash`, `recoveryQuestion`, `recoveryPayload`
- export time

Import checks the marker, converts base64 back to bytes, saves the data, and locks the screen. There is no plain PIN in the backup.

---

## 8. On-device AI image tagging

**Files:** `GallryAI.java`, `src/lib/GallryAI.ts`

### 8.1 Model

- MobileNetV4 Conv Small, ImageNet-1k, int8 quantized TensorFlow Lite model.
- Size: about 4.1 MB in `android/app/src/main/assets/mobilenetv4_int8.tflite`.
- 1000 class labels in `imagenet_labels.json`.
- Loads once into a direct `ByteBuffer`. `Interpreter` uses up to 4 threads.

### 8.2 Preprocessing (`classifyImage`)

1. Read the image bounds with `BitmapFactory.Options.inJustDecodeBounds`.
2. Pick `inSampleSize` so the decoded short side is at least about 448 px. This avoids decoding a full 12 MP bitmap for no reason.
3. Decode with `BitmapFactory`.
4. Resize so the short side is 224 px, keeping aspect ratio (bilinear filter).
5. Center crop to 224 x 224.
6. For each pixel, take R, G, B, subtract 128, and write as signed bytes in RGB order into the input buffer.

### 8.3 Inference and decoding

- Input tensor: `[1, 224, 224, 3]` int8.
- Output tensor: `[1, 1000]` int8.
- Probability for class `i` is `(output[i] + 128) / 256.0`.
  The int8 range -128 to 127 maps to 0 to about 0.996.
- Sort 1000 class scores descending.
- Keep the top 3 labels with probability above 0.12.
- The JavaScript bridge drops labels below 0.15.
- On any failure (missing model, decode error, bad file), return an empty list and continue.

### 8.4 Orchestration in the app

- Runs only on Android and only when `gallry_ai_tagging` is on.
- Processes a batch of 8 images, then waits 250 ms, so the UI stays responsive.
- Up to 400 images per session.
- Results go to IndexedDB `gallry_ai_tags` as `{ [itemId]: string[] }`.
- Tags appear on the swipe card, in the details panel, as Smart Views (top tags with at least 2 files), and as Ragie tokens.

---

## 9. Native media paging

**File:** `GallryMediaPlugin.java`

- Permissions requested: `READ_MEDIA_IMAGES` and `READ_MEDIA_VIDEO` on Android 13+, storage permissions below that.
- Source: MediaStore `Images` and `Video` collections, combined and sorted by `DATE_MODIFIED DESC, _ID DESC`.
- The `_ID` tiebreaker keeps pages stable when two files share a timestamp.
- Page size: 500 items from JavaScript.
- Android 10 (API 29) and older: SQL `LIMIT <limit> OFFSET <offset>` in the sort order.
- Android 11+ (API 30): Bundle args `QUERY_ARG_LIMIT`, `QUERY_ARG_OFFSET`, `QUERY_ARG_SQL_SELECTION`, `QUERY_ARG_SQL_SORT_ORDER`.
- Columns read: `_ID`, `DISPLAY_NAME`, `RELATIVE_PATH` or `DATA`, `DATE_MODIFIED`, `SIZE`, `MIME_TYPE`, `DURATION` (video), `WIDTH`, `HEIGHT`.
- `loadMedia` returns one page at a time. The hook keeps loading until a page returns fewer than 500 items.
- Trash: for API 30+, `MediaStore.createTrashRequest` opens the Android system dialog; older versions delete directly after a confirmation.
- Share: uses the content URI when it exists, otherwise a FileProvider URI, and adds `ClipData` with read permission.

---

## 10. Offline web caching

**File:** `public/sw.js`

- Cache name: `gallry-cache-v2`.
- Page navigation requests: try the network first, fall back to cache, then to `/index.html`.
- Static assets: cache first, then network; successful responses are cached.
- Old caches are deleted on activate.
- Registered only in production web builds. Android does not use the service worker.
- The web app also sets a Content Security Policy in `index.html` (see `docs/SECURITY.md`).

---

## 11. Complexity summary

| Algorithm | Time per item / batch | Space |
| --- | --- | --- |
| Random forest fit (n samples, 7 trees) | about O(4 * n^2 * depth) | O(7 * n) nodes |
| Random forest predict | O(7 * depth) | O(7 * depth) |
| dHash | O(1) on a 9 x 8 canvas plus decode | 64 bits per item, cap 4000 |
| Duplicate compare | O(k) hash checks per image, k <= 4000 | 2 x 32-bit ints per hash |
| Ragie index | O(n) tokens | one token set per item |
| Ragie query | O(n * tokens) | O(n) results |
| Thumbnail queue | 4 concurrent jobs | 256 px JPEG per thumb |
| Deck window | 3 decoded items | at most 3 object URLs |
| AI tagging | 8 images per batch, 250 ms pause | one 224 x 224 int8 input |
| Media paging | 500 rows per page | one page in memory |
