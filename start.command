#!/bin/zsh
# Double-click to open the Light mirror.
cd "${0:A:h}"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
[ -d node_modules ] || npm install --silent
[ -d app/node_modules ] || (cd app && npm install --silent)
[ app/dist/index.html -nt app/src/main.ts ] && [ -z "$(find engine app/src app/index.html -newer app/dist/index.html -type f | head -1)" ] || (cd app && npx vite build --logLevel warn) || { echo "The app could not be built."; read -k1; exit 1; }
curl -s -o /dev/null http://localhost:5130 && { open -a "Google Chrome" http://localhost:5130; exit 0; }
(sleep 1; open -a "Google Chrome" http://localhost:5130) &
exec node server.mjs
