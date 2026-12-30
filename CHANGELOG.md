# Changelog

## Unreleased

## v27.0.5

# lazyhub v27.0.5

A polish release for 27.0.4. It fixes the layout and UX problems found in hands-on use, makes AI review follow the provider you choose, and brings a settings page that reflects your whole `lazyhub.toml`.

### Fixed

- **Screens stay inside the terminal.** Several problems are fixed:
  - `w` (merge blockers) no longer overflows the PR detail screen.
  - The diff header stays on one row.
  - Messages such as a failed `g v` get their own line under the header.
  - The diff uses the full height, so there are no more blank rows at the bottom, and jumps keep the last page full.

  A new frame-integrity check runs on every PR to keep it that way (#906, #907, #910).
- **Help and the command palette show every key.** Help scrolls, with the current view's keys first. The palette lists every action, including `g v`, `c`, `g c`, `g d` and `w` (#905).
- **File tree:**
  - It opens by default on terminals 100 columns or wider (`[diff] explorer = "auto" | "open" | "closed"`).
  - The focused pane is marked `[Diff]` or `[Files]`, so focus is visible without colour.
  - The footer shows tree keys while the tree has focus (#901, #910).
- **Draft composer:** Enter adds a new line, long lines wrap with a visible cursor, and Esc asks before discarding typed text (#907, #910).
- **Merge readiness:** it is shown once, in the PR header. "GitHub is still computing" is shown as neutral, not Blocked (#906, #912).
- **Update notice:** a one-line toast that stays inside the frame: "lazyhub X is out · run lazyhub update" (#904, #912).
- **Smaller fixes:**
  - The first-run footer is no longer cut off.
  - Ctrl+W only acts where a file tree is open.
  - Resizing only the terminal width no longer leaves a blank screen (#871) (#904, #912).

### AI review

- **Your provider choice is respected.** `[ai.review] provider = "claude-code" | "codex" | "gemini-cli" | "anthropic-api" | …` picks the reviewer, and so does `LAZYHUB_AI_PROVIDER`.
- **No silent fallback.** If the chosen provider isn't ready, review stops with the reason and the next step, and offers a one-key "use X once" (#902, #911).
- **Saved settings are used:** an API key saved in your config, and `timeout_ms` (#902).
- **While it runs:** review shows "Reviewing with <provider> · 12s · Esc cancel", and Esc stops it, including CLI processes. When a diff is too large to review in full, it says how much was reviewed (#911).

### Settings

- **The settings page lists every key in `lazyhub.toml`.** Each row shows its value, its default and where the value came from (default, file, env or remote). Search with `/`; jump between groups with `n` and `p` (#903).
- **Inline editing:**
  - Edit in place with validation, and reset a key with `r`.
  - Your comments and key order are kept.
  - A save that would change anything other than the edited key is refused (#908).
- **What stays read-only:**
  - API keys show only "set" or "not set" and are edited in your environment or the file.
  - Governance settings (agent, daemon, IPC, scopes), the editor command and AI base URLs can't be changed from the page (#908).
- **`e` opens `lazyhub.toml` in `$VISUAL` or `$EDITOR`** at the selected key. lazyhub reloads after you save and lists any problems with line numbers (#909).

### CI

- PRs now run a lean set of checks: one build, sharded tests, PTY and budgets, and a single CI gate. That takes about 3 minutes instead of about 13. The full suite runs on main and on release tags. Workflows are hardened with pinned actions, least-privilege permissions and timeouts (#896–#899).

**Full Changelog:** [`v27.0.4...v27.0.5`](https://github.com/saketh-kowtha/lazyhub/compare/v27.0.4...v27.0.5)

---

## v27.0.4

# lazyhub v27.0.4

Review mode starts here: a file explorer beside the diff, GitHub's Viewed marks, and local draft comments. Agents get three new read-only tools, a stable JSON contract, a skill and a Claude Code plugin. lazyhub now says when a new version is out.

### Review mode

- **File explorer:** `T` opens a persistent file tree beside the diff, with folding, compacted folders and windowed rows. Tab or `Ctrl+W h/l` switches sides, and `Ctrl+W <`/`>` resizes it (#788, #789, #790).
- **Viewed:** `g v` marks the file under the cursor viewed on GitHub. The tree shows a V column and the header shows `N/M viewed`. Marks come with the diff's own file list, so they cost no extra requests. A failure reverts only that file (#794, #795).
- **Local drafts:** `c` on a diff line saves a draft comment locally; nothing is sent. `g c` still posts at once. Drafts show under their line and as `D<n>` in the tree. `g d` lists them to jump, edit or delete, and drafts whose line changed stay listed as outdated (#799, #800, #801).
- **Submit, groundwork:** one review with every inline comment can now be sent in a single request; the submit picker that uses it comes next (#803).
- **CI annotations** are marked in the diff and `]e`/`[e` jump between them (#770).
- **Review size:** the queue and PR header estimate review time, excluding generated files and lockfiles (#770).
- **Merge readiness:** the PR header says "Ready to merge" or "Blocked by …". `w` expands the full list of blockers (#834, #838).

### For agents

- **New tools:** `merge-readiness`, `file-history` and `merged`, as CLI commands with `--json` and as MCP tools (#834–#837).
- **JSON contract:** every `--json` document carries `schema_version`, and every JSON error carries a stable `error.class`. Existing codes and exit codes are unchanged (#825).
- **Smaller output:** `--fields a,b.c` and `--compact` (MCP: `fields`, `compact`) return less data. The default output is unchanged (#826).
- **No silent truncation:** a cut list is reported in `truncation` with a ready-to-run `next` command, or says how to narrow it when GitHub caps it (#827).
- **`lazyhub help agents`** prints when to use each command instead of `gh`. Each review command's `--help` ends with a worked example (#828).
- **`lazyhub skill install`** writes a SKILL.md for Claude Code, Codex or agy, and `--print --agents-md` prints a block for your repo's AGENTS.md. Nothing is written without the command or overwritten without `--force` (#829, #830).
- **Claude Code plugin:** `/plugin marketplace add saketh-kowtha/lazyhub` adds the MCP server and `/lazyhub:review-queue`, `why-red`, `claims` and `fix-ci` (#604).
- **MCP registry metadata:** `server.json` (#832).

### Updates

- lazyhub checks once a day, through your own `gh` login, whether a newer release is out, and shows one quiet line with the right upgrade command for how you installed it. `lazyhub update` runs it after you confirm. It sends nothing about you or your usage. It is off in CI, in piped and JSON/MCP modes, and with `[updates] check = false` or `LAZYHUB_NO_UPDATE_CHECK=1` (#892).

### Fixed

- A bare `owner/name` argument is treated as `--repo` (#855).
- Digits switch panes from the review queue (#767).

### Look and docs

- **New logo:** two commits joined by a sagging branch line. The terminal header now reads `o‿o lazyhub`, or `o_o lazyhub` in ASCII mode.
- **lazyhub.dev:**
  - `/` focuses search.
  - Accessibility fixes to WCAG 2.2 AA.
  - A sitemap, structured data, a Markdown copy of every page, `/llms.txt` and `/llms-full.txt`.
  - New "For agents" and "lazyhub vs other tools" pages.
  - Self-hosted Martian Mono and Figtree (#778, #831, #833, #889).

**Full Changelog:** [`v27.0.3...v27.0.4`](https://github.com/saketh-kowtha/lazyhub/compare/v27.0.3...v27.0.4)

---

## v27.0.3

# lazyhub v27.0.3

Fixes from user reports and an independent QA pass, and a new website at [lazyhub.dev](https://lazyhub.dev).

### Fixed

- **Command palette:** every action now works on the highlighted row (open PR or issue, open diff, copy URL), Show Help and Refresh run, Cycle PR Scope changes the scope, and Go to PR / Go to Issue accept a number after Tab. Actions that cannot work in the current view are hidden (#709).
- **Custom tabs:** `search`, `is_draft`, `has_changes_requested`, `merged_after` and `merged_before` on `[[tabs]]` panes now filter the results; filters a pane cannot use, non-table panes and unknown tab keys are reported instead of silently dropped (#749, #759).
- **`g h` and the other go-to keys** leave the review queue (#750).
- **`lazyhub doctor`** checks and names the host lazyhub actually uses (GH_HOST, the saved Enterprise host, or github.com) and fails with the `gh auth login --hostname` fix when that login is missing (#751).
- **Columns** keep a gap at any width of number: 5+ digit PR and issue numbers and large CI counts no longer run into the next cell (#752).
- **Neovim / Vim:** `:LazyHubPR`, the statusline and the editor's branch lookup only use a PR from this repository or from the fork the branch pushes to, never a stranger's fork with the same branch name (#757).
- **Review commands:** a PR number that does not exist is reported as a missing PR, not as an inaccessible repository with an auth fix (#758).
- **Help overlay** closes with `q` as well as Esc (#760).
- **Themes:** an unknown `[theme].name` now warns and lists the built-in themes instead of silently falling back (#753).

### Docs

- New website at [lazyhub.dev](https://lazyhub.dev) with install, quickstart, views, review journey, keybindings, configuration, editors, AI and MCP, CLI, security, performance and troubleshooting pages; every claim checked against the code (#761). The npm homepage points there.
- `lazyhub --help` no longer calls an item opened by reference read-only, and says plain `doctor` does not include coverage (`--coverage` does).
- Theme names, the default theme (`lazyhub-dark`) and `q` from the review queue are documented as they behave (#753).

**Full Changelog:** [`v27.0.2...v27.0.3`](https://github.com/saketh-kowtha/lazyhub/compare/v27.0.2...v27.0.3)

---

## v27.0.2

# lazyhub v27.0.2

Fixes the Neovim commands against the real app, and lighter memory and fewer gh calls.

### Fixed

- **Neovim / Vim:** the app now tells the editor its repository and open PR and accepts "open this PR" requests (#742). Before, `:LazyHubDiag`, `:LazyHubComment`, `:LazyHubDiff`, `:LazyHubEvidence` and the pickers reported "no PR" or asked for a PR number.
- **`:LazyHubBlame`** finds merged PRs (squash merges included) through GitHub's commit-to-PR lookup, runs in the file's repository, and works from a terminal, file tree or dashboard window by using the previous file window. The Vim shim's blame gets the same lookup.
- **`:checkhealth lazyhub`** works before the plugin loads: the lazy.nvim snippets put `integrations/nvim` on the runtime path in `init` (#734). Existing configs: move the `rtp:append` line from `config` into `init`.
- A single very long line (minified files, data blobs) no longer stalls the diff: lines over 4,096 characters render without syntax colour (a 500 KB line went from 528 ms to 0.1 ms) (#625).

### New

- **`:LazyHub [path] [line]`:** no argument opens the current file's repository; `:LazyHub .` or a directory opens that repository; `:LazyHub file` opens the PR that last changed the file; `:LazyHub file 42` (or `file:42`) the PR that last changed that line.
- **`:LazyHubDiag [pr]`:** a PR number, else the PR open in lazyhub, else the current branch's PR.

### Changed

- **Memory:** on Node 22.15+ (macOS, Linux) lazyhub caps its heap at 256 MB by restarting itself once at launch; peak memory in the perf run dropped from 200-239 MB to about 160 MB. Under memory pressure caches are trimmed first, then list paging stops with "Stopped at N of M (memory limit)". `LAZYHUB_HEAP_CAP=0` turns the cap off, `LAZYHUB_HEAP_CAP=<MB>` changes it (#621).
- **Fewer gh processes:** the Focus tab starts with 4 gh calls (was 5) and an issue opens with 1 (was 2) (#622).

### Internal

- Reported-only vitals for CPU ms, bytes and wakeups per action (#624).
- Measured no-go records for a line-diff frame writer (#619), a highlighting worker pool (#625) and a V8 startup snapshot / single executable (#623), in docs/PERF_BUDGETS.md.
- Perf RSS gate lowered from 512 MB to 186 MB.
- AGENTS.md is a short map loaded by every CLI.

**Full Changelog:** [`v27.0.1...v27.0.2`](https://github.com/saketh-kowtha/lazyhub/compare/v27.0.1...v27.0.2)

---

## v27.0.1

# lazyhub v27.0.1

The Neovim and Vim integration (#716): review, triage and fix PRs without leaving the editor.

### New

- **Install that works:** the lazy.nvim / LazyVim spec loads the plugin from `integrations/nvim` (no `subdir`). Snippets for lazy.nvim, LazyVim, AstroNvim, NvChad, kickstart, packer, vim-plug, mini.deps and native packages in `docs/nvim/INSTALL.md`, plus `:help lazyhub`. Neovim 0.10 or newer.
- **`:checkhealth lazyhub`:** binary, Neovim version, `gh` sign-in, socket, protocol and backends. It never prints the token.
- **Pickers** on snacks, telescope, fzf-lua or `vim.ui.select`: `:LazyHubPRs`, `:LazyHubQueue`, `:LazyHubIssues`, `:LazyHubChecks`, `:LazyHubNotifs`, `:LazyHubReviewers`, `:LazyHubRuns`, and `:LazyHubQf` for checks, why-red and claims in the quickfix list.
- **Review from the buffer:** `:LazyHubDiff` (native diff, or diffview.nvim), `:LazyHubComment` on a line or range with suggestion blocks, a local draft (`:LazyHubDraft`) sent as one review with `:LazyHubSubmit approve|request|comment`, plus `:LazyHubEvidence`, `:LazyHubCollisions`, `:LazyHubStory` and live updates.
- **Native look:** uses your terminal (Snacks, toggleterm or a float), notifications, input and which-key; colours link to your colorscheme; statusline components for lualine, heirline, mini and NvChad. `picker` and `terminal` options in `setup()`.
- **Inside Neovim's terminal**, opening a file from lazyhub opens it in that Neovim.
- **Vim 8.2 / 9:** `:LazyHub`, `:LazyHubPR`, `:LazyHubBlame` and `:LazyHubQf`.

### Security

- Editor writes stay off unless `[ipc] allow_writes = true`; `[ipc] write_methods` narrows them, and writes are limited to 30 a minute. Merge, close and push are never available to the editor.
- Every IPC request is validated against a declared schema with size limits; a review draft is refused if the PR head moved since it was started.
- GitHub text is cleaned of escape and control characters before it reaches any buffer, diagnostic, picker or statusline.

### Fixed

- `[ipc] allow_writes = true` in `lazyhub.toml` now reaches the IPC server; before, replying to and resolving threads from the editor could never be enabled.

### Internal

- IPC protocol 1.3 with a contract file checked by both the Node and the Lua tests.
- Lua unit, shell and headless end-to-end tests, and a weekly LazyVim / AstroNvim install check in CI.
- Two load-sensitive UI tests now wait for the settled frame instead of a fixed delay.

**Full Changelog:** [`v27.0.0...v27.0.1`](https://github.com/saketh-kowtha/lazyhub/compare/v27.0.0...v27.0.1)

---

## v27.0.0

# lazyhub v27.0.0

Key decisions, a first-run hint for the review queue, and a cleaner data layer under the lists and detail views.

### New

- **Review queue hint:** the Focus footer now shows `g q queue`, so a first run can find the queue. At narrow widths it is dropped after settings, refresh and `o browser`.

### Changed keys (#485, decided 2026-12-27)

- **Conflict view:** abort the merge is now `X` (was `A`).
- **Settings:** `s` no longer saves the AI provider form; `Ctrl+G` saves.
- **Issue list:** cycle the sort order with `S` (was `s`).
- **`Ctrl+A`:** inside a focused text box it moves to the start of the line; everywhere else it still opens the AI assistant, as does `Space a`.
- **Diff `A`** stays AI review (assignees `A` is on the list and detail screens only).
- **`g m`** (manage) will not be added: `Enter` (`[Enter] manage` in the evidence view) is the way into management.
- **Focused text boxes own their keys:** in the search, find and base-branch boxes, `Enter` and `Esc` go to the box, and the screen underneath does not act on them.

A `lazyhub.toml` that still holds an old default key (for example a copy written by an older release) moves to the new key automatically; a key you chose yourself is kept.

### Fixed

- The review queue header no longer runs the scope text into the freshness cell; the status bar keeps a gap before its right zone.

### Performance

- PR and issue-detail writes are declared with the data they change, so a write refreshes only those reads and the PR lists instead of refetching by hand.
- The diff fetches the first file first; review comments, repository info and later file-list pages wait for it.
- The PR list and the issue list page through the shared query layer; later pages are cached per query.

### Internal

- PR list rows use the shared width contract.
- Pane, dialog and picker primitives across the Actions, Branches, Notifications, PR list and Issues list screens; key-ownership tables over every registry scope.
- Terminal (PTY) test fixes for key-path and multi-mark races on slow runners.
- Review Alpha journey gate and review-journey design docs.
- Patched dev dependencies `ws` and `semver` within their ranges.

**Full Changelog:** [`v26.7.0...v27.0.0`](https://github.com/saketh-kowtha/lazyhub/compare/v26.7.0...v27.0.0)

---

## v26.7.0

# lazyhub v26.7.0

Finishes the read-only review journey and adds agent-facing review tools.

### New

- **Review queue**: `/` finds within the queue; a "Start here" group ranks what needs you; row badges for size, CI, conflicts, collisions and bots; new signals for a PR that changed since your review and for a review that is blocking someone. From a row, `S` opens Review Story, `f` why CI is red and `K` collisions, and Esc returns to the same row, group and filter.
- **Queue as start view**: set `[app] default_pane = "queue"` to open the review queue when `lazyhub` starts (Focus stays the default).
- **Review evidence**: GitHub-named sections (Conversation, Commits, Checks, Files changed) with `1`-`4` to jump; freshness that ticks and warns when stale; a plain explanation for every fact; a warning when the base branch changes; the read-only diff shows the evidence beside it.
- **Agent review tools**: read-only `queue`, `evidence`, `why-red`, `claims`, `collisions` and `story` commands over MCP (`lazyhub --mcp`) and as `--json` CLI commands, which say when GitHub answered only part of a read.
- **Multi-mark**: `v` marks PR and issue rows, and `y` copies every marked link. The issue list remembers its filter per repository.
- **Claims check**: an optional AI pass, and hardening against hostile descriptions.

### Fixed

- Partial GitHub answers no longer fail the queue, evidence or `lazyhub watch-only`; what could not be read is shown as unknown, never as "none".
- Large `lazyhub --mcp` and `--json` replies are no longer cut off on macOS.
- `lazyhub doctor --ai` prints the AI provider report; a bare `--repo` is an error instead of being ignored.
- List cursors stay on the first row when moving through an empty list.

### Performance

- Zero work while idle, synchronized output per frame and the Node compile cache at startup.
- Fewer `gh` processes on the PR list and detail, with gh concurrency derived from the CPU count.

**Full Changelog:** [`v26.6.3...v26.7.0`](https://github.com/saketh-kowtha/lazyhub/compare/v26.6.3...v26.7.0)

---

## v26.6.3

# lazyhub v26.6.3

A large feature, correctness and performance release.

### New

- **Review queue**: an explainable attention queue of the pull requests that need you, with the reason each one is listed.
- **Review evidence**: a read-only evidence view for a PR, reachable from the queue with a way back to where you were.
- **Why is CI red**: jump from a failing check to the changed line and a short excerpt of the failed job log.
- **Collision radar**: finds open PRs that overlap and suggests a merge order.
- **Claims check**: verifies the claims in a PR description against its diff.
- **Review story**: a guided walkthrough of a PR diff.
- **AI on your existing subscriptions**: use the AI features through a CLI you are already signed in to, with an opt-in login mode.
- **HTML in Markdown**: PR, issue and comment bodies render a strict allowlist of HTML.
- **Fewer key presses**: row actions, remembered choices, and Enter opens the PR detail by default (smart Enter is opt-in).
- **Keyboard**: a registry-driven keymap, `g`-prefix navigation and a which-key popup.
- **Optional-approval groundwork**, `lazyhub feedback` with redacted diagnostics, `lazyhub <PR or issue reference>`, `doctor --help`, and ASCII / `NO_COLOR` terminal fallbacks.
- **Terminal-native theme** with a contrast floor and a single theme system.

### Onboarding and compatibility

- First run opens the Focus dashboard with a zero-configuration watch-only mode, a searchable repository picker that remembers your choice, and clearer day-one error messages and empty states.
- Onboarding journeys cover install, GitHub sign-in, launch path, repository detection, resume, and terminal environment checks.
- GitHub Enterprise Server: host resolved from your `gh` logins, a commit-level check rollup and a schema fallback for servers that lack newer fields.

### Fixed

- Many fixes across the PRs, Issues, Branches, Actions, Notifications and Focus panes: pagination and load-more, cursor clamping when lists shrink, visible fetch and update failures, pickers that add and remove only what you changed, merge and review flows, and stale state after checkout or writes.
- Diff view shows the diff first, with a cached first frame.
- Configuration: defaults are no longer frozen into your `lazyhub.toml`, saving a setting only writes that setting, and a broken file never crashes the app.
- Layout: responsive widths, resize handling, single-width icons, and a clear too-small message.
- The `lazyhub --mcp` preflight and a cold-cache `--format json` status now print valid output.

### Performance

- A derived render mode with structural sharing, batched notifications and row-level re-render isolation, so lists and details redraw only what changed.
- Overlays as layers, a keep-alive navigation stack, declared mutations with targeted invalidation and optimistic patches, and SHA-keyed immutable caching for diffs and logs.
- Lazy updates and a TUI vitals recorder with budgets checked in CI; a bounded gh concurrency and capped caches; code-splitting so CLI commands skip the TUI stack.
- The npm package is now self-contained, with no runtime dependencies.

### Security

- Hardening of how GitHub-provided text and links are handled; details will follow in advisories.

### Release

- Published to npm through GitHub OIDC trusted publishing with provenance, and the Homebrew tap is updated and checked as part of promotion.

**Full Changelog:** [`v26.6.2...v26.6.3`](https://github.com/saketh-kowtha/lazyhub/compare/v26.6.2...v26.6.3)

---

## v26.6.2

# lazyhub v26.6.2

## What's Changed

This patch release contains no user-facing changes.

---

*No commits or pull requests were included in this release.*

**Full Changelog:** `v26.6.1...v26.6.2`

---

## v26.6.1

# lazyhub v26.6.1

This is a patch release with no user-facing changes.

---

**Full Changelog:** [`v26.6.0...v26.6.1`](https://github.com/saketh-kowtha/lazyhub/compare/v26.6.0...v26.6.1)

---

## v26.6.0

# lazyhub v26.6.0

> **lazygit-style GitHub TUI** — minor release

---

## ✨ What's New

### 🧠 Neovim Integration (Phases 1 & 2)

lazyhub now ships a first-class Neovim integration — no separate plugin required.

**Phase 1** (`#95`) lays the foundation:
- **Ambient PR status** — see the PR state for the current branch directly in your editor without leaving it
- **Smart `:LazyHubPR` command** — opens the relevant PR context based on your cursor position and current branch
- **LazyExtras support** — opt-in via `lazyhub.nvim` in your LazyExtras config, just like any other extra

**Phase 2** (`#96`) goes deeper into the review workflow:
- **Inline review comments rendered in the buffer** — read review feedback right where the code lives
- **Reply and resolve threads without leaving Neovim** — full round-trip review actions from the editor

---

### 🤖 Pluggable AI Providers (`#94`)

Swap in your preferred AI backend — lazyhub no longer assumes a single provider:

| Provider | Notes |
|---|---|
| **Claude Code** | Anthropic's agentic CLI |
| **Codex** | OpenAI's CLI |
| **Gemini CLI** | Google's CLI |

Configure your provider once and all AI-assisted features (PR summaries, review suggestions, etc.) route through it automatically.

---

### 🐛 Bug Fixes

#### Self-Hosted GitHub Enterprise (`#97`)
A long-standing issue where GHES instances were silently broken due to a hardcoded `github.com` base URL has been fixed. If you're on GitHub Enterprise Server, PR interactions should now work correctly. Accompanying tests have been corrected as well.

#### UI Bugs & Enhancements (`#93`)
A batch of smaller UI polish fixes — layout inconsistencies, edge-case rendering bugs, and UX improvements across various panels.

---

## 📦 Installation / Upgrade

```sh
# Homebrew
brew upgrade lazyhub

# Go
go install github.com/saketh-kowtha/lazyhub@v26.6.0

# From source
git checkout v26.6.0 && make install
```

---

## 🔗 Full Changelog

`v26.5.0...v26.6.0` — [compare on GitHub](https://github.com/saketh-kowtha/lazyhub/compare/v26.5.0...v26.6.0)

| Commit | PR | Description |
|---|---|---|
| `dd2a18b` | #96 | feat(nvim): Phase 2 — inline review comments + reply/resolve from buffer |
| `97c8d5e` | #97 | fix(ghes): self-hosted PRs broken — hardcoded github.com + wrong tests |
| `5fe8e82` | #95 | feat(nvim): Phase 1 — ambient PR status, smart :LazyHubPR, LazyExtras |
| `6e28bfc` | #94 | feat(ai): pluggable AI providers — Claude Code / Codex / Gemini CLI |
| `668bca1` | #93 | UI bugs & Enhancements |

---

## v26.5.4

# lazyhub v26.5.4

## What's Changed

### 🐛 Bug Fixes

- Fixed bugs (#91) (97d624e)

---

**Full Changelog**: https://github.com/saketh-kowtha/lazyhub/compare/v26.5.3...v26.5.4

---

> **Note:** This is a patch release. No breaking changes or new features are included.

---

## v26.5.3

# lazyhub v26.5.3

## What's Changed

### 🐛 Bug Fixes & Tests

- Fixed a failing test to improve reliability of the test suite (#89) (`40b8ec2`)

---

## Notes

This is a **patch release** with no user-facing functional changes. The fix addresses an internal test issue, helping maintain codebase stability and CI health.

**Full Changelog:** https://github.com/saketh-kowtha/lazyhub/compare/v26.5.2...v26.5.3

---

## v26.5.2

# lazyhub v26.5.2

## What's Changed

### 🐛 Bug Fixes

- Various bug fixes to improve stability and reliability (#87) (`0bc6cfa`)

---

**Full Changelog:** [`v26.5.1...v26.5.2`](https://github.com/saketh-kowtha/lazyhub/compare/v26.5.1...v26.5.2)

---

> **Note:** This is a patch release. No new features or breaking changes are included.

---

## v26.5.1

# lazyhub v26.5.1

> Patch release — bug fixes and AI code review improvements

---

## 🐛 Bug Fixes

- **General bug fixes** to improve overall stability and reliability ([#85](../../pull/85), `847b169`)
- **Improved AI code review accuracy** — the AI-assisted review feature now produces more precise and relevant feedback ([#84](../../pull/84), `37ded14`)

---

## 📦 Installation / Upgrade

```bash
# Homebrew
brew upgrade lazyhub

# Go
go install github.com/saketh-kowtha/lazyhub@v26.5.1
```

---

## 🔗 Full Changelog

[v26.5.0...v26.5.1](../../compare/v26.5.0...v26.5.1)

---

*No breaking changes. Safe to upgrade from any v26.5.x release.*

---

## v26.5.0

# lazyhub v26.5.0 Release Notes

## What's New

### 🔌 Deep IDE Integration
lazyhub now speaks directly to your editor. A new **IPC layer**, **MCP server**, **NeoVim plugin**, and **VSCode extension** let you open PRs, diffs, and issues without leaving your editor — or jump from lazyhub straight into the relevant file at the right line. (#77)

### 🤖 AI Features
New AI-powered capabilities have landed alongside a round of bug fixes. Details will be surfaced in the full changelog as the feature stabilises. (088fbd7)

### ⏳ Skeleton Loaders
All list and detail panes now show **skeleton loaders** while data is fetching, eliminating blank screens and layout shifts during slow network calls. (#75)

---

## Bug Fixes

### 🔀 Admin Force Merge
Two follow-up fixes stabilise the **admin force-merge flow** that was introduced in an earlier release. Edge cases around permissions and state transitions have been resolved. (#81, #82)

### 🛠️ 12 UX Fixes
A focused sweep across the `ghui-roadmap` board closed **issues #43–#57**, addressing a range of interaction bugs including focus traps, keybinding conflicts, scroll position resets, and rendering glitches. (#74)

### 🔧 API Fix — `autoMergeAllowed`
Removed an invalid `autoMergeAllowed` field from the `getRepoInfo` query that was causing GraphQL errors for some repository configurations. (#76)

---

## Other Changes

- Growth engine content is now locked behind a structured HTML layer for accuracy and consistency. (#42)
- General bug fixes across multiple subsystems. (688e0f8)

---

## Upgrade Notes

> **IDE integration** requires installing the companion plugin for your editor separately. See the [IDE Integration docs](#) for setup instructions for NeoVim and VSCode.

No breaking changes. This is a **minor** release — drop it in as a direct replacement for v26.4.x.

---

**Full Changelog:** [`v26.4.0...v26.5.0`](#)

---

## v26.3.4

# Release Notes — lazyhub v26.3.4

## 🔧 Bug Fixes & Infrastructure

This is a patch release focused on stabilizing the automated release pipeline. No user-facing functionality has changed.

### What changed

- **Fixed automated releases** — Resolved an issue where new version tags were not being created automatically on merge. The `tag.yml` workflow was not firing because release commits included a `[skip ci]` flag that unintentionally suppressed it.
- **Cleaned up release workflow** — Removed a broken sync job that was causing noise and potential failures in the CI pipeline.

---

### Why so many patch releases?

You may notice versions `v26.3.2` and `v26.3.3` in the commit history. These were intermediate attempts to fix the release automation — each uncovering the next issue in the chain. `v26.3.4` represents the fully working state of the pipeline going forward.

---

> **No action required.** If you're already on `v26.3.2` or `v26.3.3`, this update brings no functional changes. Upgrading is safe but optional.

---

## v26.3.3

# lazyhub v26.3.3 Release Notes

## 🔧 Bug Fixes & Maintenance

This is a patch release focused on internal stability improvements to the release pipeline.

### What's Changed

- **Fixed broken release workflow** — Removed a faulty sync job from the CI/CD release workflow that was causing issues with automated releases. This is an internal fix and has no impact on lazyhub's functionality, but ensures future releases are delivered more reliably. ([#38](../../pull/38))

---

### Other Changes

- Updated README and documentation via automated marketing sync ([#33](../../pull/33), [#34](../../pull/34))
- Merged miscellaneous fixes to main ([#36](../../pull/36))

---

> **Note:** This release contains no user-facing feature changes or bug fixes to lazyhub itself. If you are currently on v26.3.2, upgrading is optional but recommended to stay in sync with the latest release baseline.

**Full Changelog**: [`v26.3.2...v26.3.3`](../../compare/v26.3.2...v26.3.3)

---

## v26.3.2

# lazyhub v26.3.2

## What's Changed

This is a patch release containing internal maintenance and documentation updates.

### 📝 Documentation
- Automated README and docs updates to keep project documentation in sync with the latest changes (#33, #34)

### 🔧 Bug Fixes
- Merged a set of fixes into main (#36)

---

## Installation

Update via your package manager or grab the latest binary from the [releases page](../../releases).

```sh
# Example: direct binary update
lazyhub update
```

---

**Full Changelog**: [`v26.3.1...v26.3.2`](../../compare/v26.3.1...v26.3.2)

---

## v26.3.1

# Release Notes — lazyhub v26.3.1

> **Patch release** · PR [#31](../../pull/31) — _Release setup pipeline_

---

## What's New

### 🚀 Automated Release Pipeline
lazyhub now has a fully automated release and deployment pipeline. Releases are published automatically to both **npm** and **Homebrew** via tag-based triggers, making it easier to stay up to date through your preferred package manager.

### 🐛 Bug Fixes & Improvements
- **Branch rules** — Fixed a recurring issue with branch rule handling (tracked in [#26](../../issues/26), resolved via [#27](../../pull/27)).
- **General stability** — Multiple rounds of bug fixes improving overall reliability and edge-case handling.
- **UI enhancements** — Various lazyhub interface improvements and polish landed as part of [#21](../../pull/21).

---

## Under the Hood

- Fixed several workflow strategy and configuration bugs that were affecting CI reliability ([#22](../../pull/22), [#23](../../pull/23), [#24](../../pull/24), [#25](../../pull/25)).
- Switched to a **tag-based release strategy** for more predictable versioning and publishing.
- Updated `package.json` and supporting metadata to align with the new pipeline.

---

## Installing / Upgrading

**npm**
```bash
npm install -g lazyhub@26.3.1
```

**Homebrew**
```bash
brew upgrade lazyhub
```

---

**Full changelog:** [`v26.3.0...v26.3.1`](../../compare/v26.3.0...v26.3.1)

---

