#!/bin/zsh
# The quick check, about two minutes: no window, no webcam, no microphone. Needs Node; Google Chrome and ffmpeg for the last two parts.
# ./test.sh throws   runs only the parts whose name holds that word.
# PORT=5380 ./test.sh   uses another port than 5139 for its own server.
cd "${0:A:h}"; export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH" PORT=${PORT:-5139}; bad=(); only=${1:-}; T=(npx tsx)
[ -d node_modules/tsx -a -d app/node_modules/vite ] || { echo "Run npm run setup first."; exit 1; }
run() { local n=$1 t=$SECONDS o; [[ $n == *$only* ]] || return 0; shift; if o=$("$@" 2>&1); then echo "pass  $n  $((SECONDS - t)) s"; else echo "$o" | cut -c1-600 | tail -40; echo "FAIL  $n"; bad+=$n; fi }
types() { (cd app && npx tsc --noEmit); }
run "the types agree" types
run "balls bounce as they should" $T checks/c06-bounce.ts
run "throws are caught by made-up hands" $T checks/c07-throw.ts
run "slow hands do not lose a ball" $T checks/c07_slow_hands.ts
run "the camera reacts to a new lamp" $T checks/c11_react.ts
run "a burnt-out wall stays smooth" $T checks/c11_wall.ts
P1="every control on the sample page"; P2="the live mirror on a made-up webcam"
if [[ $P1 == *$only* || $P2 == *$only* ]]; then
  if [ ! -d "/Applications/Google Chrome.app" -a ! -d "$HOME/Applications/Google Chrome.app" ]; then echo "skip  the pages: need Google Chrome"
  else
    (cd app && npx vite build --logLevel error --outDir ../out/test-dist --emptyOutDir) || exit 1
    DIST=$PWD/out/test-dist node server.mjs >/dev/null & S=$!; trap "kill $S 2>/dev/null" EXIT INT TERM; for i in {1..50}; do curl -s -o /dev/null http://localhost:$PORT/ && break; sleep .1; done
    run $P1 node tools/check_controls.mjs "http://localhost:$PORT/?gbuf=sample" controls
    if ! command -v ffmpeg >/dev/null; then echo "skip  $P2: needs ffmpeg (brew install ffmpeg)"
    elif ! tools/get-models.sh --check; then echo "skip  $P2: run tools/get-models.sh first"
    else run $P2 node tools/check_live.mjs "http://localhost:$PORT/"; fi
  fi
fi
[ ${#bad} -eq 0 ] && echo "nothing failed" || { echo "failed: ${(j:, :)bad}"; exit 1; }
