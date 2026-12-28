# Work protocols

`AGENTS.md` classifies the item and sends you to one protocol here. Follow every step of that
protocol. The hard invariants, the gate and "Ask, don't guess" are in `AGENTS.md`.

## Protocol A — Bug fix

1. **Repro-first** (`ARCHITECT_DECISIONS.md` §9 rule 9). Write a failing test that
   reproduces the exact symptom *before* touching implementation code. If you
   cannot reproduce it, the deliverable is a precise repro question, not a
   speculative fix — stop and report (see "Ask, don't guess" in `AGENTS.md`).
2. **Root-cause it.** Find the exact line/pattern responsible. Patch the cause,
   not the symptom.
3. **Fix minimally.** Touch only files required to fix this bug.
4. **Sibling-surface sweep** (§11 rule 11). This class of bug (missing handler,
   missing import, missing sanitize call, etc.) historically recurs across the
   PRs / Issues / Branches / Actions / Notifications panes. Check all five for
   the same defect and fix every instance in this PR.
5. Run the **known bug classes checklist** (`docs/agents/REVIEW_CHECKLIST.md`) before opening the PR.
6. Add a bug-log file **`docs/bugs/<issue-number>.md`** (Symptom / Root cause /
   Fix / Regression test; format in `docs/bugs/README.md`). One file per bug,
   named by its issue (or PR, if there is no issue) number, so parallel PRs
   never edit the same lines. Do not edit `docs/ARCHITECTURE.md` §21; it is the
   frozen log up to B-91.
7. Gate (see `AGENTS.md`), then PR.

## Protocol B — UI / Design

1. **Mockup-first** (§8 rule 8). No UI change ships without a committed ASCII
   mockup in `docs/mockups/` that it implements. If none exists for this screen,
   produce 2–3 variants. In an interactive session, let the maintainer pick; in
   an unattended/scheduled run, pick the variant that best satisfies
   `docs/DESIGN_REVAMP.md` and `docs/DESIGN_REFERENCES.md`, commit it, and record
   the rationale in the PR body.
2. Read `docs/DESIGN_REVAMP.md` (token system, layout contract) and
   `docs/DESIGN_REFERENCES.md` (consistency rules) before writing JSX.
3. Consume color/spacing exclusively via `useTheme()` tokens — never hardcode a
   literal (Hard invariants in `AGENTS.md`).
4. Implement against the chosen mockup.
5. Verify by running the built binary against the real flow:
   `npm run build && node dist/lazyhub.js`.
6. Gate, then PR — state which mockup variant was implemented and why.

## Protocol C — Feature (default)

1. Read the full issue/roadmap text and `docs/ARCHITECT_DECISIONS.md` before
   writing code — that pair is meant to be the complete spec for a cold session.
2. **Verify current state before assuming.** Don't trust "the spec says X" —
   read the file. If spec and code disagree, code is ground truth; flag the
   discrepancy in the PR body.
3. Implement, touching only the files the item needs. No drive-by refactors,
   reformatting, version bumps, or renames of adjacent symbols.
4. Respect every chokepoint in Hard Invariants (executor, AI, subprocess).
5. **No mock implementations.** Ship the real thing, with tests, or open a
   follow-up issue explaining what's deliberately deferred — don't claim done
   with a hardcoded return value or placeholder UI text.
6. **Verified-by-running** (§10 rule 10): state the exact manual steps run
   against `node dist/lazyhub.js`, or name the flow/PTY test that covers the
   change.
7. **Don't duplicate** (§1 rule 1): if the file/function/config key/route already
   exists in some form, modify it in place.
8. Gate, then PR.

## Protocol D — Performance

1. **Baseline first.** Capture current numbers before changing anything — use
   `LAZYHUB_PERF=1` + `lazyhub perf report` for keypress/`runGh()` latency, or an
   explicit before/after script for paths that instrumentation doesn't cover yet
   (e.g. subprocess call counts, GraphQL round-trips).
2. Make the change.
3. Re-measure the same metric the same way. The PR body must show real
   before/after numbers, not a description of expected improvement.
4. Confirm no invariant was bypassed for speed (e.g. calling `gh` directly
   instead of through `runGh()` "just this once"). Don't.
5. Gate, then PR.

## Scope discipline (full text: `docs/ARCHITECT_DECISIONS.md` "Spec discipline for fresh sessions")

Condensed — see that doc for full rationale and examples:

1. Don't duplicate — if it exists in some form, edit it in place.
2. Verify current state before assuming — code is ground truth over spec.
3. Idempotency — a second run of the same spec on your result should be a no-op.
4. Explicit negative constraints win — "do X" also implies "don't do Y" for
   anything the spec didn't ask for. Stay in scope.
5. Ask, don't guess (see below).
6. No optimistic claims — a warning you didn't read means it isn't done.
7. No mock implementations.
8. Mockup-first for UI.
9. Repro-first for bugs.
10. Verified-by-running.
11. Sibling-surface sweep.
