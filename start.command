#!/bin/zsh
# Double-click to open the Light mirror.
cd "${0:A:h}"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
[ -d node_modules ] || npm install --silent
[ -d app/node_modules ] || (cd app && npm install --silent)
[ app/dist/index.html -nt app/src/main.ts ] && [ -z "$(find engine app/src app/index.html -newer app/dist/index.html -type f | head -1)" ] || (cd app && npx vite build --logLevel warn) || { echo "The app could not be built."; read -k1; exit 1; }
# A server from before the last update does not know the new parts, so it is replaced and not reused.
old=$(lsof -tnP -iTCP:5130 -sTCP:LISTEN 2>/dev/null | head -1)
if [ -n "$old" ] && lsof -a -p "$old" -d cwd -Fn | grep -qE "^n$PWD(/|\$)"; then
  began=$(mktemp); touch -t "$(LC_ALL=C date -j -f "%a %b %d %T %Y" "$(LC_ALL=C ps -o lstart= -p "$old" | xargs)" +%Y%m%d%H%M.%S)" "$began"
  if [ -n "$(find server.mjs -type f -not -name '*.pyc' -newer "$began" | head -1)" ]; then echo "Starting the new version."; kill "$old"; for i in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$old" 2>/dev/null || break; sleep .5; done; kill -9 "$old" 2>/dev/null; fi
  rm -f "$began"
fi
curl -s -o /dev/null http://localhost:5130 && { open -a "Google Chrome" http://localhost:5130; exit 0; }
(sleep 1; open -a "Google Chrome" http://localhost:5130) &
exec node server.mjs
