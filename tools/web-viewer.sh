#!/bin/sh
# Builds the web viewer and opens it on this computer (macOS, Linux).
# Run from anywhere. Stop with Ctrl+C. Needs Node.js 22 or later.
# Options go to tools/serve-web-viewer.mjs (e.g. --port 8080).
set -e
cd "$(dirname "$0")/.."
command -v node >/dev/null || { echo 'Node.js が見つかりません。https://nodejs.org/ から入れてください'; exit 1; }
if [ ! -d node_modules ]; then
  echo '依存パッケージを入れています（初回のみ）...'
  npm ci
fi
echo 'ビルドしています...'
npx tsc --build
node tools/build-web-viewer.mjs
exec node tools/serve-web-viewer.mjs --open "$@"
