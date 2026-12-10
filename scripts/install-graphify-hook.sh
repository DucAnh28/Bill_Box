#!/bin/sh
# Installs graphify's git hooks (auto-rebuild of graphify-out/ after commits, checkouts, merges).
# Hooks live in .git/hooks and are NOT committed, so run this once on EACH machine
# that should keep the graph fresh (HomeServer; the Windows laptop uses scripts/install-graphify-hook.ps1).
set -eu
cd "$(dirname "$0")/.."

PY=""
for c in python3 python; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c "import graphify" >/dev/null 2>&1; then PY="$c"; break; fi
done
if [ -z "$PY" ]; then
  echo "graphify not found. Install it first:  python3 -m pip install --user graphifyy   (Python 3.11.5 - 3.14)" >&2
  exit 1
fi

"$PY" -m graphify hook install
"$PY" -m graphify hook status
