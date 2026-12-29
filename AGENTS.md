# AGENTS.md

Entry point for every AI session and human contributor. It holds what applies to every change: how
to pick a protocol, the hard invariants, and the gate. Steps and checklists live in `docs/agents/`.

## Read first

1. This file.
2. `docs/ARCHITECT_DECISIONS.md`: locked decisions. It wins over an issue body unless the issue says
   "overrides ARCHITECT_DECISIONS §X".
3. `docs/THREAT_MODEL.md`, for gateway, agent, policy, approval, audit, MCP, credential, IPC or release work.
4. The issue or roadmap item in full, and any doc it cites.

To find code, look in `docs/FILE_MAP.md` before searching. For how the parts fit together, read
`docs/ARCHITECTURE.md` sections 1 to 6. For shipped versus planned restructuring (D13 to D16), read
"Structure decisions" in `docs/ARCHITECT_DECISIONS.md`. All other docs: `docs/agents/DOC_MAP.md`.

## Pick a protocol, then read it in `docs/agents/PROTOCOLS.md`

| Signal in title, body or labels | Protocol |
|---|---|
| bug, crash, regression, broken, "doesn't work", a symptom with no new capability | **A: Bug fix.** Failing test first; log it in `docs/bugs/<issue>.md` |
| design, mockup, visual, theme, polish, UI, layout, screen redesign | **B: UI / Design.** Committed mockup first |
| latency, perf, cache, N+1, daemon, warm path, instrumentation | **D: Performance.** Baseline first; real before/after numbers in the PR |
| everything else | **C: Feature** (default) |

If an item fits two, follow the stricter one and say so in the PR body. Before every PR, go through
`docs/agents/REVIEW_CHECKLIST.md`: each line is a bug class that has shipped here.

## Hard invariants (non-negotiable, do not violate for any issue)

1. **Repository operations use the typed executor.** Every ordinary GitHub call
   routes through `runGh()` in `src/executor/core.js`; public imports go through
   the `src/executor.js` barrel. The only raw-HTTPS exception is the minimal
   credential helper, limited to allowlisted GitHub App authentication, token,
   and check endpoints. It must use an explicitly configured proxy and must
   ignore inherited proxy environment variables. No Octokit or generic HTTP
   GitHub client is allowed.
2. **`src/ai/providers/anthropic-api.js` is the only file that makes Anthropic
   HTTP calls.** Every AI call, any provider, goes through `src/ai/index.js`.
3. **Subprocess discipline:** `execa`/`execFile` only, args always as arrays.
   Never shell strings or shell interpolation. Prompts go via stdin, never argv.
4. **Curated env for AI subprocesses:** PATH/HOME/USER only. Never leak
   `ANTHROPIC_API_KEY` or `GH_TOKEN` to unrelated CLIs. The `gh` executor
   deliberately inherits the user's `gh` environment (`GH_HOST`, `GH_TOKEN`,
   `GH_CONFIG_DIR`): do not strip it.
5. **Every AI call goes through `logAiUsage()`** for cost tracking and audit.
6. **No telemetry, ever:** no analytics, no crash reporting, nothing about the user or their
   usage is sent anywhere. One exception: at most once a day lazyhub reads GitHub's public
   latest-release info for lazyhub through the user's own github.com `gh` login (nothing is read without one) to say an update is out
   (#892); it is off in CI, non-TTY, JSON/MCP/daemon modes and with `[updates].check = false`
   or `LAZYHUB_NO_UPDATE_CHECK=1`. `lazyhub update`, run by the user, reads it on demand. This is a hard line: do not propose adding anything else.
7. **`useTheme()` hook, never `import { t }`** static constant, in components.
8. **FuzzySearch always gets objects, never strings.**
9. **GraphQL integer variables use `-F`; string variables use `-f`.**
10. **A component that opens a dialog or overlay claims its scope** with
    `useKeyScope('dialog'|'overlay'|'input', open)` (focus stack, `src/focus`); there is no
    `notifyDialog`. Text entry uses the shared `TextInput`, which claims `input` while focused.
11. **`ErrorBoundary` wraps every view branch** in `app.jsx`.
12. **Shared text cleanup** (`sanitize`, `sanitizeBlock`, `sanitizeRaw`, `sanitizeLog`,
    `sanitizeCode`, `sanitizePath`): every string sourced from GitHub goes through the
    matching helper before it is rendered. The executor returns raw data; cleanup happens in
    display-only view-model parsers or at render, and `inkSafe()` (width only) runs last.
13. **Pinned versions — do not bump without an issue explicitly authorizing it:**
    React `^18` (Ink 4 is incompatible with React 19), ESLint `^8` (9+ needs flat
    config migration, out of scope), Vitest `^4.1.12` (`@vitest/coverage-v8` must
    track the same major/minor line). Vitest 4 was authorized via #388 on 2026-12-26 to
    close the tinypool, vitest and @vitest/mocker advisories; Vitest 5 needs Node 22, so it
    waits until the Node 20 floor is dropped.
14. **Config is TOML only** (`~/.config/lazyhub/lazyhub.toml`). Never document or
    introduce JSON config as current behavior.
15. **Default shell assumption:** app starts on `focus`; active panes are
    `focus, prs, issues, branches, actions, notifications` unless a spec
    explicitly overrides them. `[app].default_pane = "queue"` is an opt-in
    that starts plain `lazyhub` on the review queue (#177); the default stays
    `focus`.
16. **Default agent capability is read-only.** Unknown clients and fresh config
    never receive write, approval, review, merge, or comment authority.
17. **No ungoverned write fallback.** Gateway, policy, request-store, audit, or
    identity failure blocks writes. Never fall back to direct `gh` for a write.
18. **Gateway threat accounting.** Every PR touching gateway, agent, policy,
    approval, audit, MCP, credential, IPC, or release code names the applicable
    T-items from `docs/THREAT_MODEL.md`, the mitigation, and residual risk.
19. **Fast and complete (D16).** lazyhub must feel instant and never silently hide
    data, also on repositories with thousands of open PRs, 400-comment threads and
    100k-line diffs. Window every list, diff, log and thread; fetch page by page
    with cursor pages and slim rows; never block on the network for something
    predictable (skeleton within one frame, seed from cache); and **never silently
    truncate** - a list is complete, paged with a visible "more", or capped by GitHub
    with a notice and a path to the rest. A new fixed-size `gh` call (`first:`,
    `--limit`, `per_page`) must be added to `src/paging-audit.test.js` with the
    reason it is complete. A change that regresses a measured budget is not merged.

## Ask, don't guess — the "ask one crisp question" clause

If you hit a genuine ambiguity mid-implementation — spec and code disagree in a
way that changes the approach, a precondition doesn't hold, or an "if X already
exists" branch isn't covered by the spec — stop. Do not pick the path that looks
easier and hope.

- **Interactive session:** ask the user one crisp question.
- **Unattended/scheduled run:** do not open a PR. Produce a report that states
  exactly what's blocking and stop, so the next run or the user can resolve it.

A guess that wastes 100 lines is more expensive than a question that delays an
hour.

## The gate

From the repo root, all four must pass clean before any PR:

```
npm run lint && npm test && npm run build && npm run typecheck
```

If something fails, fix it and rerun — never report success without a clean gate
run you actually saw pass. `npm run typecheck` (tsc --noEmit, #197) runs in CI's
Check job, so it is part of the gate.

## Docs to update alongside the change

- **Bug fix (Protocol A):** add `docs/bugs/<issue-number>.md` in the same PR.
- **Any item:** if `docs/ROADMAP.md` is now stale (item done, blocker resolved,
  reordered), update it in the same PR. ROADMAP drifts faster than
  ARCHITECT_DECISIONS — keep it honest.
- **Do not edit `docs/FILE_MAP.md` in a PR**, even when you add, remove or
  rename files. It is generated: the scheduled docs-sync job runs
  `npm run docs:refresh` on `main`. Editing it in parallel PRs only makes
  them conflict.
- **Shared, append-only files are a conflict magnet.** Prefer a new file in a
  directory (as `docs/bugs/` does) over appending to a shared list.

## Roles (when orchestrating with subagents)

- **Architect** (Claude Opus, or another tool at high effort): specs, decisions, root-cause and scope
  calls. Does not write implementation code.
- **Engineer** (Claude Sonnet, or medium effort): implementation, refactors, tests, complex logic.
  Reviews all junior output.
- **Junior** (Claude Haiku, or low effort): boilerplate and well-scoped components under the
  engineer's spec and review.
