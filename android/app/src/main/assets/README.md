# On-device model assets

These files are bundled in the APK. Gallry v2 uses them fully offline. The Android app has no INTERNET permission.

## Files

| File | Contents |
| --- | --- |
| `mobilenetv4_int8.tflite` | MobileNetV4 Conv Small, ImageNet-1k, int8 quantized TensorFlow Lite model (about 4.1 MB) |
| `imagenet_labels.json` | Array of 1000 ImageNet class names, index = class id |

## Source and license

- Model file: https://huggingface.co/anan19990108/mobilenetv4-conv-small-int8-onnx-tflite-qnn
- Original weights: https://huggingface.co/timm/mobilenetv4_conv_small.e2400_r224_in1k
- License: Apache-2.0

## Tensor interface

| Tensor | Shape | Type |
| --- | --- | --- |
| Input | `[1, 224, 224, 3]` | int8 |
| Output | `[1, 1000]` | int8 |

## Preprocessing (`GallryAI.java`)

1. Read bitmap bounds and pick `inSampleSize` so the short side is about 448 px or more.
2. Decode the bitmap.
3. Resize so the short side is 224 px (bilinear), keeping the aspect ratio.
4. Center crop to 224 x 224.
5. For every pixel, write `R - 128`, `G - 128`, `B - 128` as signed bytes in RGB order.

## Output decoding

```
probability[i] = (output[i] + 128) / 256.0
```

- Sort scores high to low.
- Native keeps the top 3 labels with probability >= 0.12.
- JavaScript keeps only labels with probability >= 0.15.

See `docs/AI_MODEL.md` for the full flow and limits.
