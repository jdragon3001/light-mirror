#!/bin/zsh
# Renders our side of a blind round: many people, lamps and places, one still each, into out/blind_src/<name>.   tools/blind_set.sh <name> [first] [last]
cd "${0:A:h}/.."; o=out/blind_src/$1; mkdir -p $o; i=0
while read -r g look at room start; do i=$((i+1)); [ $i -ge ${2:-1} ] && [ $i -le ${3:-99} ] || continue; f=$o/$(printf %02d $i)
  npx tsx tools/film.ts data/gbuf/$g $f.mp4 --path still --look $look --at $at --room $room --start ${start:-0} --frames 1 > /dev/null < /dev/null && ffmpeg -nostdin -v error -y -i $f.mp4 -frames:v 1 $f.png && rm $f.mp4; echo "$i $g $look"; done <<'L'
bald bulb 0.19,0.04,0.16 0.25
bald candle 0.12,-0.12,0.22 0.15
bald bulb -0.26,0.12,0.02 0.3
bald bulb 0.24,0.06,-0.2 0.2
bald bulb -0.9,0.2,0.1 0.35
redhair bulb 0.21,0.1,0.1 0.25
redhair candle -0.16,-0.1,0.2 0.2
redhair bulb -0.24,0.08,-0.15 0.25
redhair neon 0.9,0,0.2 0.35
glasses bulb 0.24,0.08,0.12 0.12
glasses candle -0.15,-0.1,0.18 0.08
glasses bulb -0.25,0.1,-0.2 0.12
e84e bulb 0.22,0.06,0.12 0.3 5
e84e candle -0.14,-0.1,0.2 0.2 20
e84e bulb -0.24,0.1,-0.15 0.3 50
e84e bulb 0.16,-0.12,0.24 0.25 57
e84e sunset 0,0,0 0.35 14
redhair sunset 0,0,0 0.35
bald studio 0,0,0 0.4
glasses sunset 0,0,0 0.15
L
echo finished
