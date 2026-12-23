#!/bin/zsh
# Runs every check there is and saves what each one printed to out/checks. Slow ones go through the shared queue.
cd "${0:A:h}/.." ; mkdir -p out/checks; H=../../plans/tools/heavy; fail=0
one() { local n=$1; shift; if "$@" > out/checks/$n.txt 2>&1; then echo "pass  $n"; else echo "FAIL  $n  (out/checks/$n.txt)"; fail=1; fi }
for f in checks/c*.{ts,mjs,py}(N); do n=${${f:t}%.*}; case $f in
  *c08*) one $n $H --kind bench --mem 6 --max-min 20 -- node $f ${SOAK:-15};; *.ts) one $n $H --kind gpu --mem 4 --max-min 20 -- npx tsx $f;;
  *.mjs) one $n $H --kind gpu --mem 4 --max-min 20 -- node $f;; *.py) one $n $H --kind gpu --mem 6 --max-min 20 -- .venv/bin/python $f;; esac; done
one controls node tools/check_controls.mjs 'http://localhost:5130/?gbuf=sample'
for n in 01 02 03 04 05 06 07 08 09 10 11 12 13; do ls checks/c$n* > /dev/null 2>&1 || { echo "FAIL  c$n has no check yet"; fail=1; }; done
exit $fail
