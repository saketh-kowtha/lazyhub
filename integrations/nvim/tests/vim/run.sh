#!/usr/bin/env bash
# Vim shim tests (#716 D5). Runs each tests/vim/test_*.vim under `vim -Nu NONE -es`, with
# stub lazyhub, gh and git first on PATH. Everything lives in a temp dir, and HOME and XDG
# point there too, so the real config and state are never touched. Exits nonzero on failure.
# Usage: bash integrations/nvim/tests/vim/run.sh
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
plug="$(cd "$here/../.." && pwd)"

if ! command -v vim >/dev/null 2>&1; then
  echo 'run.sh: vim is required' >&2
  exit 1
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/home"

# Stub lazyhub. It prints a canned --json envelope full of hostile text (ESC, CSI, OSC 52,
# BEL, CR, LF) and records its argv, so a test can check the argv list it received.
cat > "$tmp/bin/lazyhub" <<'EOF'
#!/bin/sh
printf '%s\n' "$*" >> "$LH_STUB_LOG"
case "$1" in
  why-red)
    printf '%s' '{"schema_version":1,"tool":"why_ci_red","data":{"checks":[{"name":"\u001b[31mbuild\u0007\n","failing_step":"test\u001b]52;c;AAAA\u0007","likely_changed_lines":{"items":[{"path":"src/a.js","line":3,"code":"x\u001b[0m\r"}]}}]}}'
    ;;
  evidence)
    printf '%s' '{"schema_version":1,"tool":"pr_evidence","data":{"record":{"attention":[{"code":"stale\u001b[2J","fact":"approval\n","source":"gh","detail":"old\u0007"}]}}}'
    ;;
  *)
    printf '%s' '{"schema_version":1,"tool":"x","error":{"code":"bad_params","message":"bad\u001b[1m input"}}'
    exit 2
    ;;
esac
EOF

# Stub git: answers only the branch lookup the shim makes.
cat > "$tmp/bin/git" <<'EOF'
#!/bin/sh
case "$*" in
  "rev-parse --abbrev-ref HEAD") echo feat/716-stub ;;
  "rev-parse --abbrev-ref feat/716-stub@{push}") echo fork/feat/716-stub ;;
  "remote -v") printf 'origin\thttps://github.com/cli/cli.git (push)\nfork\tgit@github.com:alice/cli.git (push)\n' ;;
  *) exit 1 ;;
esac
EOF

# Stub gh: answers only the PR-for-branch lookup (#757). Default: a stranger's fork PR with the same
# branch name comes first, then the own-repository PR 7. LH_PR_CASE=fork: only fork PRs, one of them
# the contributor's own (alice, whose fork the branch pushes to). LH_PR_CASE=stranger: only a stranger's.
cat > "$tmp/bin/gh" <<'EOF'
#!/bin/sh
case "$*" in
  "pr list --head "*)
    case "${LH_PR_CASE:-}" in
      fork) echo '[{"number":99,"isCrossRepository":true,"headRepositoryOwner":{"login":"stranger"}},{"number":77,"isCrossRepository":true,"headRepositoryOwner":{"login":"Alice"}}]' ;;
      stranger) echo '[{"number":99,"isCrossRepository":true,"headRepositoryOwner":{"login":"stranger"}}]' ;;
      *) echo '[{"number":99,"isCrossRepository":true,"headRepositoryOwner":{"login":"stranger"}},{"number":7,"isCrossRepository":false,"headRepositoryOwner":{"login":"cli"}}]' ;;
    esac ;;
  *) exit 1 ;;
esac
EOF

chmod +x "$tmp/bin/lazyhub" "$tmp/bin/git" "$tmp/bin/gh"

export LH_BIN="$tmp/bin/lazyhub" LH_STUB_LOG="$tmp/stub.log" LH_PLUG_DIR="$plug"
: > "$LH_STUB_LOG"
export HOME="$tmp/home" XDG_CONFIG_HOME="$tmp/home/.config" XDG_STATE_HOME="$tmp/home/.state"
export PATH="$tmp/bin:$PATH"

fail=0
for t in "$here"/test_*.vim; do
  name="$(basename "$t")"
  # stdin stays open (yes exits on SIGPIPE when vim quits) so job callbacks can run under -es.
  if vim -Nu NONE -i NONE -es -S "$t" < <(yes); then
    echo "ok    $name"
  else
    echo "FAIL  $name" >&2
    fail=1
  fi
done

# Guard under Neovim: the shim must stop before it sets its flag or defines commands.
if command -v nvim >/dev/null 2>&1; then
  out="$tmp/nvim-guard.txt"
  if LH_PLUG_FILE="$plug/plugin/lazyhub.vim" LH_OUT="$out" \
     nvim --headless -u NONE -i NONE -S "$here/nvim_guard.vim" </dev/null >/dev/null 2>&1 \
     && [ "$(cat "$out")" = "0 0" ]; then
    echo "ok    nvim_guard.vim"
  else
    echo "FAIL  nvim_guard.vim" >&2
    fail=1
  fi
else
  echo "skip  nvim_guard.vim (nvim not on PATH)"
fi

exit "$fail"
