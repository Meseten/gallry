# Gallry v2 - On-device AI model

Gallry v2 tags photos on the phone with a bundled TensorFlow Lite model. There is no download, no server, and no network. The Android app has no `INTERNET` permission.

## 1. Model facts

| Item | Value |
| --- | --- |
| Architecture | MobileNetV4 Conv Small |
| Dataset | ImageNet-1k (1000 classes) |
| Quantization | int8 |
| File | `android/app/src/main/assets/mobilenetv4_int8.tflite` |
| Size | about 4.1 MB |
| Labels | `android/app/src/main/assets/imagenet_labels.json` (1000 names) |
| Runtime | TensorFlow Lite 2.16.1 (Java) |
| Threads | up to 4 CPU threads |

Source:

- Model file: https://huggingface.co/anan19990108/mobilenetv4-conv-small-int8-onnx-tflite-qnn
- Original weights: https://huggingface.co/timm/mobilenetv4_conv_small.e2400_r224_in1k
- License: Apache-2.0

## 2. Tensor interface

| Tensor | Shape | Type | Meaning |
| --- | --- | --- | --- |
| Input | `[1, 224, 224, 3]` | int8 | RGB pixels, each minus 128 |
| Output | `[1, 1000]` | int8 | class scores |

Output decoding:

```
probability[i] = (output[i] + 128) / 256.0
```

The int8 range -128..127 maps to about 0..0.996.

## 3. Preprocessing

Implemented in `GallryAI.classifyImage(Bitmap)`:

1. Read image bounds first (`inJustDecodeBounds = true`).
2. Compute `inSampleSize` so the decoded short side is at least about 448 px. This saves memory on large photos.
3. Decode the bitmap with `BitmapFactory`.
4. Resize so the short side is 224 px, keeping the aspect ratio, with bilinear filtering.
5. Center crop to 224 x 224.
6. Allocate the input `ByteBuffer` (direct, native order).
7. For each pixel (row by row), read R, G, B and put `(byte)(channel - 128)` in RGB order.
8. Put the buffer at input index 0.

Why center crop: the model was trained on square center crops. Resizing without cropping would squash faces and objects.

## 4. Inference and filtering

In `GallryAI`:

1. Load `mobilenetv4_int8.tflite` from assets into a direct `ByteBuffer` once, lazily, with a lock.
2. Read `imagenet_labels.json` from assets once.
3. Create the `Interpreter` with `Interpreter.Options().setNumThreads(4)`.
4. Run inference and read the output int8 array.
5. Compute probabilities and keep a list of `(label, prob)`.
6. Sort descending.
7. Keep up to 3 labels with `prob >= 0.12`.
8. Return `{ labels: string[] }`.

In JavaScript (`src/lib/GallryAI.ts`):

- Calls the plugin with `{ path }`.
- Drops labels below 0.15 probability.
- Returns `[]` on errors, web, or when the model is not available.

## 5. App orchestration

- Runs only when the platform is Android and the setting `gallry_ai_tagging` is on (default on).
- Images that already have tags in IndexedDB `gallry_ai_tags` are skipped.
- Work is done in batches of 8 images, then a 250 ms pause.
- At most 400 images are tagged per session.
- Results are saved to `gallry_ai_tags` as `{ [itemId]: string[] }`.
- The Settings page shows on/off and how many items are tagged.

## 6. Where tags appear

- **Swipe card:** tag chips on the current card.
- **Details:** tags shown with the file details.
- **Smart Views:** one view per top tag with at least 2 files.
- **Ragie:** each tag and its split words are search tokens, so "find pizza photos" or "dogs" can match.
- **Smart Views** updates when the tag count changes.

## 7. Limits

- ImageNet-1k covers common objects, animals, food, some scenes, and many man-made items. It does not describe personal photos well (for example "my brother" or "receipt from Tuesday").
- Labels are English nouns.
- The model is trained for classification, not detection. A small object in a big scene may not be tagged.
- Tags are a hint. Ragie still matches folder names, dates, colors, sizes, and duplicate flags without AI tags.
- Inference runs on the CPU. It takes tens of milliseconds per image on a modern phone; batching and pauses keep the UI smooth.
- On the web build, AI tags are off because there is no native runtime. The rest of the app works.

## 8. Replacing the model

1. Put a new int8 TFLite model and label JSON in `android/app/src/main/assets/` with the same file names, or update the names in `GallryAI.java`.
2. Match the input shape and preprocessing in `classifyImage` to the new model.
3. Match the output decoding and percentile thresholds to the new model's quantization.
4. Update `docs/AI_MODEL.md` and `android/app/src/main/assets/README.md`.
5. Rebuild the web app, sync Android, and rebuild the release APK. Check the APK size.
