#!/bin/zsh
# One picture of many: tools/sheet.sh <out.png> <columns> <pictures...>
o=$1; c=$2; shift 2; d=$(mktemp -d); i=0; for f in $@; do ffmpeg -nostdin -v error -y -i $f -vf scale=480:270:force_original_aspect_ratio=increase,crop=480:270 $d/$(printf %03d $i).png; i=$((i+1)); done
ffmpeg -nostdin -v error -y -i $d/%03d.png -vf tile=${c}x$(( (i+c-1)/c )) -frames:v 1 $o; rm -r $d
