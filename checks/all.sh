#!/bin/zsh
# Runs every check there is and saves what each one printed to out/checks. All go through the shared queue, one person at a time, so that no job holds the chip long.
# all.sh [part of a name]   runs only the checks whose name holds it. SOAK=15 is the length of the speed run in minutes; SOAK=0 leaves it out and counts it as failed.
cd "${0:A:h}/.." ; mkdir -p out/checks/all; H=../../plans/tools/heavy; fail=0; P=.venv/bin/python; T=(npx tsx)
one() { local n=$1; shift; [[ $n == *$only* ]] || return; if "$@" > out/checks/all/$n.txt 2>&1; then echo "pass  $n"; else echo "FAIL  $n  (out/checks/all/$n.txt)"; fail=1; fi }
gpu=($H --kind gpu --mem 6 --max-min 20 --); quick=($H --kind quick --mem 4 --max-min 5 --); only=${1:-}
echo "$(git rev-parse --short HEAD) $(date)"
for s in data/truth/*/lamp_23.exr(N:h:t); do [[ $s == room* ]] || { one c01_c02_$s $gpu $P checks/c01_c02_truth.py $s; one c01_c02_measured_$s $gpu $P checks/c01_c02_truth.py $s --measured; }; done
for d in data/gbuf/*/video.json(N:h); do one c03_${d:t} $gpu $T checks/c03_flicker.ts $d; done
for d in data/gbuf/*/meta.json(N:h); do n=${d:t}; [[ $n == (synth|sample|fovtest*|truth*) ]] && continue; one c04_behind_$n $gpu $T checks/c04_behind.ts $d; one c10_$n $gpu $T checks/c10_detail.ts $d; done
for n in bald redhair; do one c04_lamps_$n $gpu $T checks/c04_lamps.ts data/gbuf/$n; done
one c05 $quick $T checks/c05-room.ts; one c06 $quick $T checks/c06-bounce.ts; one c07 $quick $T checks/c07-throw.ts; one c07_slow $quick $T checks/c07_slow_hands.ts
if (( ${SOAK:-15} )); then one c08 $H --kind bench --mem 6 --max-min 20 -- node checks/c08_speed.mjs ${SOAK:-15}; elif [[ c08 == *$only* ]]; then echo "FAIL  c08 not run"; fail=1; fi
one c09 node checks/c09_blind.mjs; one c13 node checks/c13_crops.mjs
one c11_grain $gpu $P checks/c11_grain.py; for n in curve react wall; do one c11_$n $quick $T checks/c11_$n.ts; done
for d in data/olat/ict/{tim,eric,jessica,paul} data/olat/polar/{033,040}_01_C12; do one c12_${d:t} $gpu $P -I checks/c12_real.py run $d; done
one controls $quick node tools/check_controls.mjs 'http://localhost:5130/?gbuf=sample'
exit $fail
