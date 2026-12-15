On-device model assets:

- `mobilenetv4_int8.tflite` - MobileNetV4 Conv Small, ImageNet-1k, int8 (4.1 MB)
- `imagenet_labels.json` - 1000 ImageNet class labels

Source: https://huggingface.co/anan19990108/mobilenetv4-conv-small-int8-onnx-tflite-qnn
Original weights: https://huggingface.co/timm/mobilenetv4_conv_small.e2400_r224_in1k
License: Apache-2.0

Input: int8 RGB [1, 224, 224, 3], pixel minus 128, short side resized to 224 then center crop.
Output: int8 [1, 1000], probability = (value + 128) / 256.
