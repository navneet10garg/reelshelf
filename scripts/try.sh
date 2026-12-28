#!/bin/sh
# Two fixed addresses for trying ReelShelf without touching your real library (port 4747).
#   sh scripts/try.sh first    http://127.0.0.1:4861  a brand-new install: empty library, wiped on every start
#   sh scripts/try.sh active   http://127.0.0.1:4862  an active user: keeps its library in .try/active between runs
#   sh scripts/try.sh demo     http://127.0.0.1:4863  the example library: made-up notes, read-only, rebuilt on every start
#   sh scripts/try.sh stop     stops all three
# Optional: SEED=/path/to/a/data/dir sh scripts/try.sh active  copies that library in first (only if .try/active is empty).
set -e
cd "$(dirname "$0")/.."
ROOT=$(pwd)
mkdir -p .try
run() { # name port
  if [ -f ".try/$1.pid" ] && kill -0 "$(cat ".try/$1.pid")" 2>/dev/null; then kill "$(cat ".try/$1.pid")"; sleep 1; fi
  DEMO="${DEMO:-}" DATA_DIR="$ROOT/.try/$1" PORT="$2" HOST=127.0.0.1 nohup node --env-file-if-exists=.env server/index.mjs > ".try/$1.log" 2>&1 &
  echo $! > ".try/$1.pid"
  echo "ReelShelf ($1) at http://127.0.0.1:$2  (log: .try/$1.log)"
}
case "$1" in
  first) rm -rf .try/first; mkdir -p .try/first; run first 4861 ;;
  active)
    mkdir -p .try/active
    if [ -n "$SEED" ] && [ -z "$(ls -A .try/active)" ]; then cp -R "$SEED"/. .try/active/; echo "Copied library from $SEED"; fi
    run active 4862 ;;
  demo) rm -rf .try/demo; mkdir -p .try/demo; DATA_DIR="$ROOT/.try/demo" node scripts/seed-demo.mjs; DEMO=1 run demo 4863 ;;
  stop) for n in first active demo; do [ -f ".try/$n.pid" ] && kill "$(cat ".try/$n.pid")" 2>/dev/null && echo "Stopped $n"; rm -f ".try/$n.pid"; done; true ;;
  *) echo "Usage: sh scripts/try.sh first|active|demo|stop"; exit 1 ;;
esac
