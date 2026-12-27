#!/usr/bin/env bash
# Run the Neovim plugin tests: scripts/test.sh [unit|shell|all] [--fetch-deps]
# Needs nvim on PATH and mini.nvim at the pinned commit (D6, D3.10). No network at test
# time: pass --fetch-deps (CI does) to clone it once into .deps/.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
suite="all"
fetch=0
nvim_bin="nvim"
while [ "$#" -gt 0 ]; do
  arg="$1"; shift
  case "$arg" in
    unit | shell | all) suite="$arg" ;;
    --fetch-deps) fetch=1 ;;
    --nvim) nvim_bin="${1:?--nvim needs a path}"; shift ;;
    *) echo "usage: $0 [unit|shell|all] [--fetch-deps] [--nvim PATH]" >&2; exit 2 ;;
  esac
done

MINI_SHA="017e1379c5a2670f4556de5354c2b8598976cb5e"
export MINI_PATH="${MINI_PATH:-$here/.deps/mini.nvim}"

if [ ! -f "$MINI_PATH/lua/mini/test.lua" ]; then
  if [ "$fetch" -ne 1 ]; then
    echo "mini.nvim not found at $MINI_PATH; re-run with --fetch-deps" >&2
    exit 2
  fi
  mkdir -p "$MINI_PATH"
  git -C "$MINI_PATH" init -q
  git -C "$MINI_PATH" fetch -q --depth 1 https://github.com/echasnovski/mini.nvim "$MINI_SHA"
  git -C "$MINI_PATH" checkout -q FETCH_HEAD
fi
head="$(git -C "$MINI_PATH" rev-parse HEAD 2>/dev/null || true)"
if [ "$head" != "$MINI_SHA" ]; then
  echo "mini.nvim at $MINI_PATH is $head, expected $MINI_SHA" >&2
  exit 2
fi

cd "$here"
suites=()
case "$suite" in
  all) suites=(unit shell) ;;
  *) suites=("$suite") ;;
esac

status=0
for s in "${suites[@]}"; do
  echo "== $s =="
  LAZYHUB_TEST_SUITE="$s" "$nvim_bin" --headless --noplugin -u tests/minimal_init.lua \
    -c "lua MiniTest.run({ collect = { find_files = function() return vim.fn.globpath(vim.fn.getcwd() .. '/tests/' .. vim.env.LAZYHUB_TEST_SUITE, 'test_*.lua', true, true) end } })" || status=1
done
exit "$status"
