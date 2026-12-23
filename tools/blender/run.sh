#!/bin/sh
# run.sh <subject> <what> [spp] [scale%] [outdir]: one queued, isolated, headless Blender render on the GPU
cd "$(dirname "$0")/../.." || exit 1
BLENDER_USER_RESOURCES="$PWD/out/bl/user" exec ../../plans/tools/heavy --kind gpu --mem 8 -- blender -b --python-exit-code 3 --python tools/blender/render.py -- "$@"
