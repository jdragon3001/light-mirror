#!/bin/zsh
# Double-click to open the Light mirror.
# PORT=5380 NO_OPEN=1 ./start.command   another port, and no browser window
cd "${0:A:h}"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH" PORT=${PORT:-5130}; U=http://localhost:$PORT
command -v node >/dev/null || { echo "Node is missing. Install it from nodejs.org, then double-click again."; read -k1; exit 1; }
[ -d node_modules/tsx ] || { echo "First start: fetching parts"; npm ci --no-audit --no-fund || exit 1; }
[ -d app/node_modules/vite ] || (cd app && npm ci --no-audit --no-fund) || exit 1
tools/get-models.sh --check || tools/get-models.sh || echo "Some models are missing. The sample still works; the camera will not."
[ app/dist/index.html -nt app/src/main.ts ] && [ -z "$(find engine app/src app/index.html -newer app/dist/index.html -type f | head -1)" ] || (cd app && npx vite build --logLevel error) || { echo "The app could not be built."; read -k1; exit 1; }
open_it() { [ -n "$NO_OPEN" ] || open -a "Google Chrome" $U; }
# A server from before the last update does not know the new parts, so it is replaced and not reused.
old=$(lsof -tnP -iTCP:$PORT -sTCP:LISTEN 2>/dev/null | head -1)
if [ -n "$old" ] && lsof -a -p "$old" -d cwd -Fn | grep -qE "^n$PWD(/|\$)"; then
  began=$(mktemp); touch -t "$(LC_ALL=C date -j -f "%a %b %d %T %Y" "$(LC_ALL=C ps -o lstart= -p "$old" | xargs)" +%Y%m%d%H%M.%S)" "$began"
  if [ -n "$(find server.mjs -type f -not -name '*.pyc' -newer "$began" | head -1)" ]; then echo "Starting the new version."; kill "$old"; for i in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$old" 2>/dev/null || break; sleep .5; done; kill -9 "$old" 2>/dev/null; fi
  rm -f "$began"
fi
curl -s -o /dev/null $U && { open_it; exit 0; }
(sleep 1; open_it) &
exec node server.mjs
