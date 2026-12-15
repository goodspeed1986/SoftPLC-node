#!/usr/bin/env sh
set -eu
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
export SOFTPLC_APP_ROOT="$ROOT"
NODE_BIN="${SOFTPLC_NODE_BINARY:-$ROOT/runtime/node}"
if [ ! -x "$NODE_BIN" ]; then NODE_BIN="${SOFTPLC_NODE_BINARY:-node}"; fi
exec "$NODE_BIN" "$ROOT/launcher.js" "$@"
