#!/bin/zsh
# Measures more still people into data/gbuf/p<number>: numbers count the sorted pictures in data/stock/room.   tools/more_people.sh 2 12 15
cd "${0:A:h}/.."; F=(data/stock/room/*.png); for n in $@; do [ -f data/gbuf/p$n/meta.json ] || .venv/bin/python tools/gbuffer.py $F[$n] data/gbuf/p$n < /dev/null || echo "failed $n"; done; echo finished
