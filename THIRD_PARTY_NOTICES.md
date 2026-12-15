# Third-party notices

Gallry v2 is licensed under the Apache License 2.0 (see `LICENSE`). It bundles or depends on the following third-party works. Each work stays under its own license. The license texts are in the packages and linked projects.

## Bundled model files (inside the APK)

| Work | Version | License | Source |
| --- | --- | --- | --- |
| MobileNetV4 Conv Small ImageNet-1k int8 TFLite model | `mobilenetv4_int8.tflite` | Apache-2.0 | https://huggingface.co/anan19990108/mobilenetv4-conv-small-int8-onnx-tflite-qnn |
| MobileNetV4 Conv Small original weights | `mobilenetv4_conv_small.e2400_r224_in1k` | Apache-2.0 | https://huggingface.co/timm/mobilenetv4_conv_small.e2400_r224_in1k |
| ImageNet-1k class labels | `imagenet_labels.json` | Apache-2.0 (model card) | Same model repository |

## Android runtime libraries

| Work | Version | License |
| --- | --- | --- |
| TensorFlow Lite (`org.tensorflow:tensorflow-lite`) | 2.16.1 | Apache-2.0 |
| AndroidX libraries and Android Gradle plugin dependencies | as resolved by Gradle | Apache-2.0 |
| Capacitor Android (`@capacitor/android`) | 8.5.0 | MIT |

## JavaScript runtime dependencies

| Package | Version | License |
| --- | --- | --- |
| `@capacitor/app` | 8.1.1 | MIT |
| `@capacitor/core` | 8.5.0 | MIT |
| `@capacitor/haptics` | 8.0.2 | MIT |
| `clsx` | 2.1.1 | MIT |
| `driver.js` | 1.8.0 | MIT |
| `framer-motion` | 13.1.1 | MIT |
| `localforage` | 1.10.0 | Apache-2.0 |
| `lucide-react` | 1.37.0 | ISC |
| `react` | 19.2.8 | MIT |
| `react-dom` | 19.2.8 | MIT |
| `tailwind-merge` | 3.6.0 | MIT |
| `tailwindcss-animate` | 1.0.7 | MIT |

## Build and test tools (not bundled in the APK)

| Package | Version | License |
| --- | --- | --- |
| `@capacitor/cli` | 8.7.1 | MIT |
| `@eslint/js` | 10.0.1 | MIT |
| `@types/node` | 24.13.3 | MIT |
| `@types/react` | 19.2.18 | MIT |
| `@types/react-dom` | 19.2.5 | MIT |
| `@vitejs/plugin-react` | 6.1.1 | MIT |
| `autoprefixer` | 10.5.4 | MIT |
| `eslint` | 10.9.1 | MIT |
| `eslint-plugin-react-hooks` | 7.1.1 | MIT |
| `eslint-plugin-react-refresh` | 0.5.5 | MIT |
| `globals` | 17.11.0 | MIT |
| `postcss` | 8.5.26 | MIT |
| `tailwindcss` | 3.4.19 | MIT |
| `typescript` | 6.0.3 | Apache-2.0 |
| `typescript-eslint` | 8.68.0 | MIT |
| `vite` | 8.2.2 | MIT |
| `vitest` | 5.1.2 | MIT |

Notes:

- Versions are the ones installed at release time. Run `npm ls` and check `node_modules/<name>/package.json` for the exact license text of each package.
- This file does not change any third-party license. It only lists the works for attribution.
- The local `knowledge.md` agent instruction file is not part of the repository or the app.
