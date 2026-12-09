#!/usr/bin/env bash
# Mini-Lab: one command to install and run.
#   ./run.sh          install dependencies (first time only) and start the app at http://localhost:5173
#   ./run.sh test     run the automated test suite (no API key, no network needed after install)
#   ./run.sh escape   reproduce the check-escape measurement (Table 2 of the report)
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install Node.js 20 or newer from https://nodejs.org, then run ./run.sh again."
  exit 1
fi
major=$(node -p 'process.versions.node.split(".")[0]')
if [ "$major" -lt 20 ]; then
  echo "Node.js $(node -v) is too old. Install Node.js 20 or newer from https://nodejs.org, then run ./run.sh again."
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "Installing dependencies (first run only, about a minute)..."
  npm ci --no-audit --no-fund
fi

case "${1:-app}" in
  test)
    npm test
    ;;
  escape)
    npm run escape-rate
    ;;
  app)
    if [ ! -f .env ] || ! grep -q '_API_KEY=.\+' .env; then
      echo
      echo "No API key found: the default incline problem works fully (steps, sliders, Play)."
      echo "Generating NEW problems needs a key: copy .env.example to .env and fill in DEEPSEEK_API_KEY."
      echo
    fi
    echo "Starting Mini-Lab at http://localhost:5173  (press Ctrl+C to stop)"
    npx vite --port 5173 --open
    ;;
  *)
    echo "usage: ./run.sh [app|test|escape]"
    exit 2
    ;;
esac
