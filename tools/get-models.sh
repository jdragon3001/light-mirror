#!/bin/sh
# Fetches the models from their makers. Nothing here is stored in git.
#   tools/get-models.sh          the live mirror: 28 MB, Google MediaPipe, Apache 2.0
#   tools/get-models.sh film     also what Film needs: 1.5 GB of models and a Python folder of about 2 GB
#   tools/get-models.sh --check  says nothing and fails when a live model is missing
cd "$(dirname "$0")/.." || exit 1
G=https://storage.googleapis.com/mediapipe-models; bad=0
get() { # file, smallest right size, address
  [ -f "$1" ] && [ "$(wc -c < "$1")" -ge "$2" ] && return
  [ "$check" ] && { bad=1; return; }
  mkdir -p "$(dirname "$1")"; echo "Fetching $(basename "$1")"
  curl -fsSL --retry 3 -o "$1.part" "$3" && [ "$(wc -c < "$1.part")" -ge "$2" ] && mv "$1.part" "$1" || { rm -f "$1.part"; echo "Could not fetch $3"; bad=1; }
}
[ "$1" = --check ] && check=1
get data/models/lite/face_landmarker.task 3000000 $G/face_landmarker/face_landmarker/float16/latest/face_landmarker.task
get data/models/lite/selfie_multiclass_256x256.tflite 16000000 $G/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite
get data/hand_landmarker.task 7000000 $G/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task
if [ "$1" = film ]; then
  for c in uv ffmpeg; do command -v $c >/dev/null || { echo "Film needs $c: brew install $c"; exit 1; }; done
  echo "MoGe-2 (Microsoft) measures the room. Its weights are CC BY-NC-SA 4.0: not for commercial use."
  get data/models/lite/moge2s_fp16.onnx 70000000 https://huggingface.co/1kaiser/solv3r-moge-depthpro2-webgpu/resolve/main/onnx/moge2_vits_fp16.onnx
  echo "DAViD (Microsoft) measures the person. MIT licence, 1.4 GB."
  get data/models/david/multi-task-model-vitl16_384.onnx 1380000000 https://facesyntheticspubwedata.z6.web.core.windows.net/iccv-2025/models/multi-task-model-vitl16_384.onnx
  [ -x .venv/bin/python ] || uv venv -q --python 3.12 .venv || bad=1
  uv pip install -q -p .venv/bin/python -r tools/film-requirements.txt || bad=1
fi
exit $bad
