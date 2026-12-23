#!/bin/sh
# build.sh <subject>...: CPU-only dry build of each subject; checks the script and caches the fitted hair (2 threads, quick queue)
cd "$(dirname "$0")/../.." || exit 1
for s in "$@"; do BLENDER_USER_RESOURCES="$PWD/out/bl/user" ../../plans/tools/heavy --kind quick --mem 4 -- blender -b -t 2 --python-exit-code 3 --python tools/blender/render.py -- "$s" none 1 50 out/bl/tmp/b 2>&1 | grep -E 'rror|File "|BUILD|strands|scale'; done
