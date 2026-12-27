#!/usr/bin/env bash
# Distro smoke (#716, D6): boot a pinned starter config of a Neovim distribution, add the plugin from the
# checked-out workspace through the documented lazy.nvim spec (lazyextras/lazyhub.lua, with `dir=` pointing
# at the workspace), `Lazy! sync`, then `:checkhealth lazyhub` and fail on any ERROR line.
#   bash tests/e2e/distro_smoke.sh lazyvim|astronvim [--nvim PATH]
# Everything lives in a throwaway HOME / XDG tree; the starter is cloned shallow at a pinned commit and
# removed afterwards. No secrets are used; the network is needed for the starter and its plugins.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
workspace="$(cd "$here/../.." && pwd)"

distro="${1:-}"
[ "$#" -gt 0 ] && shift
nvim_bin="$(command -v nvim || echo nvim)"
while [ "$#" -gt 0 ]; do
  arg="$1"; shift
  case "$arg" in
    --nvim) nvim_bin="${1:?--nvim needs a path}"; shift ;;
    *) echo "usage: $0 lazyvim|astronvim [--nvim PATH]" >&2; exit 2 ;;
  esac
done

# Starters pinned by commit SHA (bump deliberately; the weekly run shows when a pin has gone stale).
case "$distro" in
  lazyvim)
    repo_url="https://github.com/LazyVim/starter"
    sha="803bc181d7c0d6d5eeba9274d9be49b287294d99"
    ;;
  astronvim)
    repo_url="https://github.com/AstroNvim/template"
    sha="84b6c9957f7aa36611b963f017bc082a6d60e64f"
    ;;
  *) echo "usage: $0 lazyvim|astronvim [--nvim PATH]" >&2; exit 2 ;;
esac

tmp="$(mktemp -d "${TMPDIR:-/tmp}/lhsmoke.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/home" "$tmp/config" "$tmp/data" "$tmp/state" "$tmp/cache" "$tmp/bin"

# Pinned starter, shallow, no git history kept.
cfg="$tmp/config/nvim"
mkdir -p "$cfg"
git -C "$cfg" init -q
git -C "$cfg" fetch -q --depth 1 "$repo_url" "$sha"
git -C "$cfg" checkout -q FETCH_HEAD
head="$(git -C "$cfg" rev-parse HEAD)"
[ "$head" = "$sha" ] || { echo "starter is at $head, expected $sha" >&2; exit 1; }
rm -rf "$cfg/.git"

# The documented spec (lazyextras/lazyhub.lua) with the plugin source swapped for the workspace checkout.
mkdir -p "$cfg/lua/plugins"
cat > "$cfg/lua/plugins/lazyhub-smoke.lua" <<LUA
local workspace = "$workspace"
local specs = dofile(workspace .. "/integrations/nvim/lazyextras/lazyhub.lua")
local main = specs[1]
main.version = nil
main.dir = workspace
main.name = "lazyhub"
return specs
LUA

# A stand-in binary: the health check wants one on PATH; nothing here may run the real app.
printf '#!/bin/sh\necho "lazyhub 0.0.0-smoke"\n' > "$tmp/bin/lazyhub"
chmod 755 "$tmp/bin/lazyhub"

unset GH_HOST GH_TOKEN GH_ENTERPRISE_TOKEN LAZYHUB_SOCKET
export HOME="$tmp/home" XDG_CONFIG_HOME="$tmp/config" XDG_DATA_HOME="$tmp/data"
export XDG_STATE_HOME="$tmp/state" XDG_CACHE_HOME="$tmp/cache" XDG_RUNTIME_DIR="$tmp/home"
export PATH="$tmp/bin:$PATH"
export SMOKE_OUT="$tmp/health.txt"

echo "== $distro @ $sha: Lazy! sync =="
sync_status=0
"$nvim_bin" --headless "+Lazy! sync" +qa 2>&1 || sync_status=$?
echo "sync exit status: $sync_status"

echo "== $distro: :checkhealth lazyhub =="
health_status=0
"$nvim_bin" --headless "+luafile $here/tests/e2e/health_dump.lua" 2>&1 || health_status=$?
[ -f "$SMOKE_OUT" ] || { echo "no health report was written" >&2; exit 1; }
cat -v "$SMOKE_OUT"

fail=0
if grep -q "ERROR" "$SMOKE_OUT"; then
  echo "FAIL: :checkhealth lazyhub reported ERROR lines" >&2
  fail=1
fi
if [ "$health_status" -ne 0 ]; then
  echo "FAIL: the health run exited with $health_status" >&2
  fail=1
fi
if [ "$sync_status" -ne 0 ]; then
  echo "FAIL: Lazy! sync exited with $sync_status" >&2
  fail=1
fi
exit "$fail"
