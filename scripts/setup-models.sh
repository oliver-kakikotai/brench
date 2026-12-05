#!/bin/sh
# 准备闪光灯人像模式用到的模型和运行库（体积大，不放进 Git）。
# 用法：npm install 之后运行一次 npm run setup:models
set -e
cd "$(dirname "$0")/.."
mkdir -p public/mediapipe/wasm public/ort public/models/depth-anything-v2-small/onnx
cp node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.* public/mediapipe/wasm/
cp node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm \
   node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm \
   node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm public/ort/
G=https://storage.googleapis.com/mediapipe-models
[ -f public/models/selfie_segmenter.tflite ] || curl -fL -o public/models/selfie_segmenter.tflite $G/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite
[ -f public/models/efficientdet_lite0.tflite ] || curl -fL -o public/models/efficientdet_lite0.tflite $G/object_detector/efficientdet_lite0/int8/latest/efficientdet_lite0.tflite
H=https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main
D=public/models/depth-anything-v2-small
for f in config.json preprocessor_config.json onnx/model_quantized.onnx; do [ -f $D/$f ] || curl -fL -o $D/$f $H/$f; done
echo "models ready"
