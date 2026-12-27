# Review journey: the selected direction, end to end (#201)

Issue #201 asks for one coherent direction for queue -> evidence/diff -> return, including the first-run
transition and the labelled way into management, before the review screens were built. The per-screen
variants were committed earlier (#335) and the screens have since shipped (26.7.0, 2026-12-26). This
document ties them together. It records what the maintainer selected, shows the shipped frames in that
direction, maps each frame to the acceptance criteria of #177, #127 and #175 and to the #295 flow tests,
and records the maintainer's decisions of 2026-12-27 (section 11). It adds no new screen; the one change it
asked for, the first-run transition T2, is a footer hint on Focus.

Frames marked **shipped** are captured from `dist/lazyhub.js` (26.7.0 tree) on the review fixture
(`test/support/gh-shim/alpha.mjs`), with fictional data and `NO_COLOR`. Rows that are blank in the
terminal are elided as `⋮` in 120-column frames. Frames marked **variant** are proposals that are not built.

## 1. What was selected, and by whom

| Decision | Selected | By | Where |
|---|---|---|---|
| Queue layout | Variant B: status groups (chips at 80 columns, sidebar list), scope as a separate axis | Maintainer, 2026-10-22 (#201 comment) | `review-queue-account-wide.md` |
| PR detail layout | Variant A: GitHub-named sections with the next-step bar on top | Maintainer, 2026-10-22 | `pr-detail-github-layout.md` |
| Keys | Pane jumps on `g` chords; `1`-`4` switch sections inside detail views; digits still jump panes from list views | Maintainer, 2026-10-22 | `keymap-canonical.md` |
| Queue writes | The queue stays read-only; approve happens from PR detail (Enter, `a`, confirm) | Maintainer, 2026-10-22 | #201 comment, #177 |
| Day-one messages and empty states | Accepted as proposed | Maintainer, 2026-10-22 | `day-one-errors.md` |
| Evidence view layout | Revision-first rows, then GitHub-named sections, as shipped (section 4) | Maintainer confirmed, 2026-12-27 (built in #588, #661, #686 as an extension of PR detail variant A) | `review-evidence.md` |
| Read-only diff | The ordinary diff with every write, comment and AI key refused, titled `Files changed`, one evidence line under the header, as shipped (section 5) | Maintainer confirmed, 2026-12-27 (built in #661, #686) | `review-evidence.md` |
| Way into management | `[Enter] manage` in the evidence footer opens the management PR detail (section 6); replaces the `g m` proposed in `pr-detail-github-layout.md` | Maintainer confirmed, 2026-12-27 | this document, section 6 |
| First run to the queue | T2: the Focus footer names the queue (`g q queue`); Focus stays the landing screen | Maintainer, 2026-12-27 | this document, section 2 |
| Management PR detail redesign | Variant A for `detail.jsx` is **not Alpha scope**; tracked in #688 | Maintainer, 2026-12-27 | #688 |
| Queue ranking, find, row keys | Start here (section headings); find box on the notes line; badges plus `sig` words | Unattended runs (#657, #687, #690) | `review-queue-start-here.md`, `review-queue-find-and-states.md`, `review-queue-row-keys-and-signals.md` |
| Queue as start view | Opt-in `[app] default_pane = "queue"`; Focus stays the default | Maintainer, 2026-12-26 (#687 follow-up) | `review-queue-row-keys-and-signals.md`, AGENTS.md invariant 15 |

The queue ranking, find and row-key rows were chosen in unattended runs extending queue variant B and have
not been confirmed as decisions of their own; they were never on the #201 confirmation list. Every other row
above is a maintainer decision.

## 2. First run to the queue

### Shipped: first run, then Focus with the queue named in the footer (T2, 80x24)

The first interactive run (no `lazyhub.toml` yet) shows the picker. Inside a clone, the launch directory's
repository is first and selected, so one Enter opens it and writes the config.

```
╭──────────────────────────────────────────────────────────────────────────────╮
│ lazyhub · first run                                   watch-only · read-only │
│ lazyhub will only READ through your existing gh login. It installs nothing,  │
│ creates no checks, changes no rulesets and writes nothing to GitHub.         │
│ Pick a repository to open:                                                   │
│ ▶ acme/platform  (current directory)                                         │
│ Tip: run `lazyhub watch-only` any time for the review-coverage report.       │
│ / search · type owner/name to look up any repository                         │
│ 1-1 of 1                                                                     │
╰──────────────────────────────────────────────────────────────────────────────╯
────────────────────────────────────────────────────────────────────────────────
 / search │ j/k move │ Ente…
```

Enter lands on Focus. The footer names the queue (`g q queue`, transition T2), so the way to it is on the
screen every first run lands on; `g` alone still opens the which-key popup that lists `q  queue`, and `?`
lists it under global keys.

```
╭───────────────────────╭──────────────────────────────────────────────────────╮
│ ⌂ lazyhub             │ ▣  Focus                                             │
│ acme/platform         │ Focus  3 panes                                       │
│ ────────────────────  │ ╭──────────────────────────────────────────────────╮ │
│ ▎▣ Focus            1 │ │ Review requested                             prs │ │
│  ⎇ Pull Requests    2 │ │ ▸ #186   PTY harness fixture PR             6mo  │ │
│  ⚑ Issues           3 │ │                                                  │ │
│  ⌥ Branches         4 │ ╰──────────────────────────────────────────────────╯ │
│  ↯ Actions          5 │ ╭──────────────────────────────────────────────────╮ │
│  ✦ Notifications    6 │ │ My open PRs                                  prs │ │
│                       │ │   #186   PTY harness fixture PR             6mo  │ │
│                       │ │                                                  │ │
│                       │ ╰──────────────────────────────────────────────────╯ │
│                       │ ╭──────────────────────────────────────────────────╮ │
│                       │ │ Assigned issues                           issues │ │
│                       │ │   #195   Debug state fixture issue          6mo  │ │
│                       │ │                                                  │ │
│ ────────────────────  │ ╰──────────────────────────────────────────────────╯ │
│ ? help · , settings   │                                                      │
╰───────────────────────╰──────────────────────────────────────────────────────╯
 ✦  focus  ·  acme/platform
────────────────────────────────────────────────────────────────────────────────
 j/k nav  ┊  Enter open │ g q queue  ┊  ] section │ Tab pane           │ ? help
```

At 100 columns and wider both hints show: `Enter open │ o browser │ g q queue`. As the terminal narrows,
`, settings` and `r refresh` go first, then `o browser`, then `g q queue`, and only then the navigation
hints. The key and label come from the action registry (`go.queue`), so a rebind shows the bound key and
an unbound action shows no hint. The hint is on the Focus footer at every launch, so returning users see it
too; no key, start view or config write changes (`[app] default_pane` keeps its meaning, invariant 15).
Code: `FOOTER_EXTRA` and `FOOTER_SHED` in `src/ui/actions.js`, the `shed` rank in
`src/components/FooterKeys.jsx`. Tests: `src/ui/focus-footer.test.jsx` (the exact 80-column line above),
`src/review-queue.e2e.test.jsx` (the named chord opens the queue), and the `first launch 100x30` and
`narrow 80x24` flows in `test/pty/alpha-journey.js`.

Scope after a first run: a repository picked in the first-run flow does not narrow the queue (#643), so
the first `g q` is account-wide. From the next launch inside the clone, the queue starts on that repository.

### First-run transition variants (maintainer chose T2 on 2026-12-27)

The #201 reconciliation asks for an explicit first-run to queue transition. Before T2 the path relied on
`g q` being found in help or the which-key popup. The three directions, kept for the record:

**Variant T1 (shipped in 26.7.0, superseded).** Keep Focus as the landing screen; the queue stays behind `g q`.
Cheapest, and consistent with invariant 15 (Focus is the default). Risk: a first-time user may never
find the queue.

**Variant T2: name the queue in the Focus footer (selected, built).** Same landing screen; the footer
gains one hint, dropped at narrow widths right after `o browser`:

```
 j/k nav  ┊  Enter open │ g q queue  ┊  ] section │ Tab pane           │ ? help
```

**Variant T3: offer the start view at the end of the first run (not chosen).** One extra line in the picker, with
the default unchanged. Choosing `q` writes `[app] default_pane = "queue"`; Enter keeps Focus.

```
│ Pick a repository to open:                                                   │
│ ▶ acme/platform  (current directory)                                         │
│ Start on: Focus (Enter) · review queue (q)                                   │
```

Why T2 (the recommendation the maintainer took): it needs no new config write in the first run (the first run promises to write only
the picked repository), it keeps the default shell, and it makes the queue visible on the screen every
first run lands on. T3 is the better fit if the pilot (#286) shows users who never leave Focus.

## 3. Queue (shipped)

Variant B chrome. At 80 columns the status groups are chips; the strip under the list explains the
cursor row (`rank`, `sig`, `why`). Read-only is on the scope line at every width.

```
╭──────────────────────╮ Review queue  account @octocat · …  ⟳ updated just now
│ ⌂ lazyhub            │ scope: account · read-only
│ acme/platform        │ [◆ Start 3+]  ◔ Review 2+   ✗ CI 1+   ▲ Changes 0+   …
│ ──────────────────── │   NEEDS YOU 2
│ ▎▣ Focus           1 │ ▶ platform#412 Retry in we… XS +1 review requested … …
│  ⎇ Pull Requests   2 │   ledger#88    New form lib XS via team @acme/co… 7w
│  ⚑ Issues          3 │   STALE 1  no update in more than 14d
│  ⌥ Branches        4 │   platform#409 Shard the w… XS +1 1 of 2 checks fai… …
│  ↯ Actions         5 │
│  ✦ Notifications   6 │
│                      │
│                      │
│                      │
│                      │
│                      │ ⚠ not all loaded: review requests (3 in all) · + load…
│                      │ ──────────────────────────────────────────────────────
│                      │ rank 1 of 3: Needs you > review of you > clear > 48…
│ ──────────────────── │ sig  size XS (+3/-1 in 2 files) · blocking @alice: Gi…
│ ? help · , settings  │ why  review requested of you · 1 unresolved thread ·
╰──────────────────────╯ head 0000412 · CI 2/2 passed · mergeable
 ◔  Review queue
────────────────────────────────────────────────────────────────────────────────
 j/k nav │ Enter open │ o browser │ ] group │ s scope │ / search       │ ? help
```

At 120 columns, launched inside the clone (return launch):

```
╭──────────────────────╮ Review queue  repo acme/platform · github.com                               ⟳ updated just now
│ ⌂ lazyhub            │ scope: repo acme/platform (from this directory) · read-only · s: account
│ acme/platform        │ [◆ Start 2+]  ◔ Review 1+   ✗ CI 1+   ▲ Changes 0+   … Waiting 0+   ✓ Ready 0+   ? Unknown 0+…
│ ──────────────────── │   NEEDS YOU 1
│ ▎▣ Focus           1 │ ▶ platform#412 Retry in webhook sender                XS blk   review requested of you +1 6w
│  ⎇ Pull Requests   2 │   STALE 1  no update in more than 14d
│  ⚑ Issues          3 │   platform#409 Shard the worker queue                 XS ✗CI   1 of 2 checks failing      7w
│  ⌥ Branches        4 │
⋮
│                      │ ⚠ not all loaded: review requests (2 in all) · + loads more
│                      │ ──────────────────────────────────────────────────────────────────────────────────────────────
│                      │ rank 1 of 2: Needs you > review requested of you (@alice is waiting) > clear > 48d old > XS
│ ──────────────────── │ sig  size XS (+3/-1 in 2 files) · blocking @alice: GitHub lists you as a requested reviewer
│ ? help · , settings  │ why  review requested of you · 1 unresolved thread · head 0000412 · CI 2/2 passed · mergeable
╰──────────────────────╯ · seen just now
 ◔  Review queue
────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
 j/k nav │ Enter open │ o browser │ ] group │ s scope │ / search │ + more │ r refresh │ q / Esc back │ S story │ ? help
```

At 80 columns the header's scope text is cut with an ellipsis and keeps a two-column gap before the
freshness cell, which stays whole (fixed in #201; before, both were cut and ran together as
`githu⟳ updated just …`). Bug log: `docs/bugs/201-queue-header-overlap.md`.

## 4. Evidence (shipped)

Opened with Enter on a queue row (or `e` in PR detail). Revision first in the header, then Attention,
then GitHub's four sections, the author's own words last and flagged unverified, then anything not read.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Evidence  acme/platform#412  inspected 0000412               OPEN  read-only │
└──────────────────────────────────────────────────────────────────────────────┘
 Attention
 > ◐ review_requested   from review_requests
   ◐ unresolved_threads from unresolved_threads
 1 Conversation
     decision           REVIEW_REQUIRED
   ✓ approvals          0 approvals, 0 requesting changes
     you                none
     requested of you   direct
   ◐ threads            1 unresolved of 1
   ✓ mergeable          MERGEABLE
     draft              false
 2 Commits
     head               0000412 on main


 why: GitHub lists you, or a team you may be in, as a requested reviewer. A
 team request cannot be matched to you exactly.
 source github.graphql.pullRequest:pullRequest.reviewRequests, read 2026-12-27…
 Observation only. It does not approve, merge or authorize anything. No AI was…
 [1-4] section  [r] refresh  [d] diff  [Enter] manage  Esc back to queue
```

At 120 columns, for a PR with a failing required check:

```
┌──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Evidence  acme/platform#409  inspected 0000409                                                       OPEN  read-only │
└──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
 Attention
 > ✗ ci_failing         from checks
 1 Conversation
     decision           REVIEW_REQUIRED
   ✓ approvals          0 approvals, 0 requesting changes
     you                none
     requested of you   none
   ✓ threads            0 unresolved of 0
   ✓ mergeable          MERGEABLE
     draft              false
 2 Commits
     head               0000409 on main
   ✓ inspected          same head as when you opened this
     read               0s ago
 3 Checks
   ✗ rollup             FAILURE: 1 passed, 1 failed, 0 pending of 2
   ✗ required           1 required: 0 passing, 1 failing, 0 pending. A required check that has not reported is not vis…
 4 Files changed
     changed            2 files  +16 -2
⋮
 why: At least one check on the head commit failed. It does not say why; the checks and their logs do.

 source github.graphql.pullRequest:pullRequest.commits.last.statusCheckRollup, read 2026-12-27T03:25:00.120Z
 Observation only. It does not approve, merge or authorize anything. No AI was used.
 [j/k] scroll  [1-4] section  [r] refresh  [d] diff  [Enter] manage  Esc back to queue
```

Stale, refresh-failed, head-moved and base-retargeted banners are drawn in `review-evidence.md`.

## 5. The read-only diff (shipped)

`d` in the evidence view. The ordinary diff layout, titled with GitHub's tab name, with one evidence line
under the header (warnings first, so a narrow terminal cuts facts, never a warning). Merge, approve,
request changes, comment, edit, delete, AI review and the conversation view are refused, and neither the
footer nor `?` offers them. Esc returns to the same evidence row and inspected head.

```
 PR #412 Files changed  read-only               file 1 of 2               1 / 4
 evidence  ✓ checks 2 passed · review REVIEW_REQUIRED · ◐ 1 unresolved · read …
▶━━ src/retry.js +12 / -2
    No textual changes (binary file, mode change or rename).
 ━━ docs/retry.md +4 / -0
    No textual changes (binary file, mode change or rename).















────────────────────────────────────────────────────────────────────────────────
 j/k nav │ ] next file │ } next thread │ t find file │ w split         │ ? help
```

```
 PR #409 Files changed  read-only                                   file 1 of 2                                   1 / 4
 evidence  ✗ checks 1 failed of 2 · ✗ required 1 failing · review REVIEW_REQUIRED · read 2s ago
▶━━ src/retry.js +12 / -2
    No textual changes (binary file, mode change or rename).
 ━━ docs/retry.md +4 / -0
    No textual changes (binary file, mode change or rename).
⋮
────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
 j/k nav │ ] next file │ } next thread │ t find file │ w split │ / search │ q / Esc back                       │ ? help
```

(The fixture's patches are empty, hence "No textual changes"; with real patches the rows are the usual
hunks.) A diff of another head than the inspected one starts the evidence line with
`✗ this diff is 3fa91c2, you inspected 91ab0c4` (`review-evidence.md`).

## 6. Leaving the review context, and coming back

The review context is the queue, the evidence view, the read-only diff and the row views (story, why-red,
collisions). No mutation is shown or reachable by any shortcut inside it, including keys a user binds to
approve or merge under `[actions.*]`; the actions are refused by id, not by key
(`REVIEW_READ_ONLY_BLOCKED`, `src/ui/actions.js`).

The one way out is labelled: `[Enter] manage` in the evidence footer opens the management PR detail, the
existing screen whose write keys (`a approve`, `m merge`, …) each confirm first.

```
 ● #186 PTY harness fixture PR
 octocat · feature/pty → main · +1 -0 1 files · 6 months ago
────────────────────────────────────────────────────────────────────────────────
 ╭──────╮
 │ test │
 ╰──────╯
 Checks  ✓ 1
  ✓
 Merge  ✓ Ready to merge
 Description
 Fixture body
⋮
 ✦  focus  ·  acme/platform                                              [VIEW]
────────────────────────────────────────────────────────────────────────────────
 j/k nav │ d diff │ c checks │ a approve │ m merge │ v comments        │ ? help
```

(Fixture note: the generic fixture answers every PR detail read with its #186, so the number differs from
the queue row; with real data it is the same PR.) Esc from that detail returns to the queue on the row
the review started from. The maintainer confirmed this exit and its label on 2026-12-27. The management
detail is today's `detail.jsx`. Its variant A redesign (GitHub-named sections and a next-step bar for the
management screen) is **not Alpha scope**; it is tracked in #688.

### Navigation contract between the screens (shipped)

| Step | What is handed over | What is restored on return | Code |
|---|---|---|---|
| Queue -> evidence (Enter) | the row's evidence record (`identity`, `context.base`, attention reasons), `_fromQueue` | queue layer stays mounted: group, cursor row (by PR identity), scope, find filter; no new queue read | `goToQueueItem` in `src/app.jsx`, `src/features/queue/view.jsx` |
| Queue -> story / why-red / collisions (`S` `f` `K`) | the same record with `_queueEntry` | as above | `goToQueueItem(evidence, target)` |
| Evidence -> diff (`d`) | the reading (`detail`, inspected head); the diff opens read-only | evidence stays mounted: selected row and inspected head; re-read on return only if it went stale | `src/app-views.jsx` (`readOnlyDiff`), `src/features/prs/EvidenceView.jsx` |
| Evidence -> management detail (Enter) | the selected PR | Esc returns to the queue row | `goToEvidenceDetail`, `goBack` in `src/app.jsx` |
| Esc from evidence | | the queue as above | `returnFromEvidence` |

Review progress is transient: nothing is persisted per PR and no baseline survives the session (durable
baselines wait on #294, parked in the demand-gated tracker #558).

## 7. States

| State | Queue | Evidence | Read-only diff |
|---|---|---|---|
| Loading | `Loading the review queue…` in the first frame, header `loading` | `reading…`, rows kept on a refresh | the diff's own skeleton |
| Empty | `Nothing needs your attention here.` plus what the scope covers and `s`/`r` | n/a | n/a |
| Failed first read | cause plus `Fix:` command (not signed in, SSO, scope, GHES host, rate limit with reset time); header `not read` | `✗ Refresh failed: <cause> Showing the reading from 3m ago.` | evidence line names `unknown` facts |
| Partial | `⚠ partial: N parts of the read failed (<reason>) · r retries`; counts with `+` are lower bounds | per-fact `unknown (<reason>)` plus a `Not read` section | `◐ unknown: …` first on the evidence line |
| Disconnected | `⊘ offline · cached 14m ago` with rows kept | stale banner after one minute | stale warning on the evidence line |
| Stale | `◐ stale · updated 3m ago` | `◐ Read 3m ago, older than a minute: r reads it again` | `◐ read 3m ago, stale` |

No status is colour-only: each has a glyph and words, and `LANG=C` swaps the glyphs for ASCII
(`src/theme/terminal.js`).

## 8. Labels that keep four things apart

| Concept | Words on screen | Never written as |
|---|---|---|
| Observed data (what GitHub returned) | fact rows with `from <source>` and `read Ns ago`; `unknown (<reason>)` | a verdict ("safe", "ok to merge") |
| Inspection progress (what you looked at) | `inspected <sha>`, `same head as when you opened this`, `head moved since you opened this` | "reviewed" |
| GitHub review | `decision REVIEW_REQUIRED/APPROVED/CHANGES_REQUESTED`, `approvals`, `requested of you` | lazyhub approval |
| Authorization | `Observation only. It does not approve, merge or authorize anything.` on the evidence view; no control exists | anything implying review progress grants authority |

## 9. Future optional approval boundary

Optional approval (Slice 2, `docs/design/optional-approval.md`) is a separate, unbuilt stage. When it
exists, its decision screen belongs on the management side of the boundary in section 6, reached through
the same labelled transition, never inside the review context. The review context keeps showing facts
only; inspection progress, a passing check or a GitHub approval never becomes a lazyhub approval by
itself, and a cached evidence record is never used to authorize anything (D1, `docs/CONTRACT.md`
"Approval handoff"). No frame of the Beta platform (runs, agents, policies) is drawn here.

## 10. Frames mapped to acceptance criteria and flow tests

| Frame | #177 / #127 / #175 criterion | #295 flow (`test/pty/alpha-journey.js`) |
|---|---|---|
| First run, Focus, `g q` (T2) | #177: queue reachable from Focus without a new top-level category; #201: explicit first-run transition | `first launch 100x30` (picker -> Focus footer names `g q queue` -> `g q`); `narrow 80x24` (the hint at 80 columns) |
| Queue, repo scope | #177 A1: launched in a repo it starts filtered, account one key away | `narrow 80x24`, `ascii 120x30` (scope repo, `s` to account); `outside a checkout` |
| Queue rows, strip | #177 2-3: each row explained; needs review vs waiting; no score | all journey flows (row reason, `why`, `rank`, `sig`) |
| Queue states | #177 6, A5, A6: empty/failed/partial/rate-limited/offline with next action | `empty queue`, `auth failure`, `rate limit`, `SSO not authorized`, `GHES not signed in`; partial in `view.test.jsx` |
| Queue find | #177 queue search | journey step 4c |
| Evidence | #175 provenance, unknown is explicit, untrusted prose separated; #127 inspected revision, GitHub-named sections | journey steps 3 and 4 (`inspected`, `1`-`4`, `r`, `Not read`, `why:`) |
| Read-only diff | #127 evidence near the diff, warnings not hidden; no approve/deny controls | journey step 4b; `read-only boundary` (keys in the diff, evidence strip) |
| Return | #177 4 / #127: return with cursor and filter preserved | journey (row and group kept, no new queue read; find filter kept in `review-queue.e2e.test.jsx`) |
| Read-only boundary | #201 reconciliation / #127: no mutation reachable, aliases included | `read-only boundary` (default keys and `[actions.*]` aliases in queue, evidence, diff) |
| Labelled transition | #201 reconciliation: explicit transition into legacy management | `read-only boundary` (Enter `manage` -> PR detail, Esc -> queue row) |
| Start view | #177 row 1: queue as the start screen (opt-in) | `start on the queue` |
| 80/120 columns, ASCII, hostile text | #177/#127 readable at 80/120; display safety | `narrow 80x24`, `ascii 120x30`, `display safety` |

## 11. Maintainer decisions of 2026-12-27, and what is still open

Decided (recorded in section 1):

1. **First-run transition: T2.** Built: the Focus footer names `g q queue` (section 2).
2. **Evidence view, read-only diff and `[Enter] manage`: confirmed as shipped** (sections 4, 5 and 6). The
   `g m` key proposed in `pr-detail-github-layout.md` is superseded by Enter `manage`.
3. **Management PR detail redesign (variant A for `detail.jsx`): not Alpha scope**, tracked in #688. The
   questions in `pr-detail-github-layout.md` that only concern that screen move there with it.
4. **Polish:** the 80-column queue header no longer runs the scope text into the freshness cell
   (section 3, `docs/bugs/201-queue-header-overlap.md`).

Open questions in the earlier mockups, as answered by these decisions or by shipped behaviour, are marked
in place in `review-queue-account-wide.md` and `pr-detail-github-layout.md`. Still with the maintainer:

- Queue default query (`review-queue-account-wide.md` question 3): shipped as review requested of you plus
  PRs you opened, not the wider "involves me". Confirm, or ask for the wider query.
- Queue group order (question 5): shipped with Needs my review above CI failing (`GROUPS` in
  `src/features/queue/model.js`; the Start here ranking puts PRs that need you first). Confirm, or reorder.
