#!/usr/bin/env bash
# Headless end-to-end run (#716, D6): scripts/test.sh-style entry for tests/e2e/e2e.lua.
#   bash tests/e2e/run.sh [--nvim PATH] [--node PATH]
# A Node stub IPC server (real registry and wire, fake GitHub executor) is started by the Lua
# runner under a throwaway HOME / XDG tree; gh, git and openers are stubbed on PATH, so no real
# config, socket, credential or network is touched. Needs nvim and node (and `npm ci` once).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
nvim_bin="$(command -v nvim || echo nvim)"
node_bin="$(command -v node || true)"
while [ "$#" -gt 0 ]; do
  arg="$1"; shift
  case "$arg" in
    --nvim) nvim_bin="${1:?--nvim needs a path}"; shift ;;
    --node) node_bin="${1:?--node needs a path}"; shift ;;
    *) echo "usage: $0 [--nvim PATH] [--node PATH]" >&2; exit 2 ;;
  esac
done
[ -n "$node_bin" ] || { echo "node not found" >&2; exit 2; }
repo="$(cd "$here/../.." && pwd)"
[ -d "$repo/node_modules" ] || { echo "run npm ci in $repo first" >&2; exit 2; }

# Short root: a unix socket path is limited to ~104 bytes (macOS).
tmp="$(mktemp -d /tmp/lhe2e.XXXXXX)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/home" "$tmp/xdg/config" "$tmp/xdg/data" "$tmp/xdg/state" "$tmp/xdg/cache" "$tmp/r" "$tmp/bin" "$tmp/work"
chmod 700 "$tmp" "$tmp/r"
for name in gh git open xdg-open pbcopy npx lazyhub; do
  printf '#!/bin/sh\nexit 0\n' > "$tmp/bin/$name"
  chmod 755 "$tmp/bin/$name"
done

# Only the throwaway tree is visible: no inherited credentials, hosts or sockets.
unset GH_HOST GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN LAZYHUB_SOCKET
export HOME="$tmp/home" XDG_CONFIG_HOME="$tmp/xdg/config" XDG_DATA_HOME="$tmp/xdg/data"
export XDG_STATE_HOME="$tmp/xdg/state" XDG_CACHE_HOME="$tmp/xdg/cache" XDG_RUNTIME_DIR="$tmp/r"
export PATH="$tmp/bin:$(dirname "$node_bin"):/usr/bin:/bin"
export E2E_TMP="$tmp" E2E_NODE="$node_bin" E2E_STUB="$here/tests/e2e/stub_server.mjs"

mkdir -p "$tmp/work/src"
for i in 1 2 3 4 5 6 7 8 9 10; do echo "line$i"; done > "$tmp/work/src/a.lua"
cd "$tmp/work"
status=0
"$nvim_bin" --headless --clean --cmd "set rtp^=$here" -c "luafile $here/tests/e2e/e2e.lua" || status=$?
exit "$status"
