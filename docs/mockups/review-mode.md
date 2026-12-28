# Review mode · file explorer and viewed progress

Proposal for #769 P1b and P1 (#766), awaiting maintainer approval. A reviewer can
open a file, keep their place in the tree and resume at the next unread file after
reopening the PR. P1b delivers the split and navigation first. P1 adds the V column,
progress, viewed actions and comparison below. The frames show both phases together.

## A · Keep file names readable at 80 columns (recommended)

Use a single divider. The active side has a labelled status line and a cursor
(`>` in column one). Indent children two cells. Compact chains of single folders.
The tree starts at 26 columns at 80 and 42 at 120. The remaining space after the
divider belongs to the diff, including both halves of `w` split view.

### 80x24 · evidence diff, tree focused, test folder folded

```text
 PR #42  Files changed  read-only             8/12 viewed       file 5 of 12
 Evidence  1 failed check  |  2 open threads  |  inspected 91ab0c4
 [Files]  Threads    < >  | src/features/prs/retry.js   +3 -1
 Path                V G  | @@ -8,6 +8,8 @@
   v src/features/prs/    |  8  8   function retry(job) {
     cache.js        + M  |  9  9     const id = job.id
     fetch.js        + M  | 10  - -   return run(id)
     index.js        + M  |  - 10 +   const limit = 3
     legacy.js       + D  |  - 11 +   const task = run(id)
 >   retry.js        ! M  |  - 12 +   return backoff(task, limit)
     state.js        . M  | 11 13   }
     types.js        . A  | 12 14
   > test/  (3)           | 13 15   export { retry }
   LICENSE           + R  |
   README.md         . M  | 2 open threads on line 12
                          |   @sam  Is limit the retry count?
                          |   @lee  What if the task has settled?
                          |
                          |
                          |
                          |
                          |
 Tree  retry.js   M +3 -1   changed since viewed   2 threads   follow off
 8/12 viewed   Enter open   Tab diff   g v viewed   u next unviewed   ? help
```

### 120x40 · PR diff, tree focused, follow on

```text
 PR #42  Diff   acme/jobs  main <- retry-limit                  Full PR      8/12 viewed      file 5 of 12      91ab0c4
 Tree   < [Files] Threads >   Follow on      src/features/prs/retry.js                                            +3 -1
 Path                V G   Adds Dels  T   | Old New   @@ -8,6 +8,8 @@
   v src/features/prs/                    |   8   8   function retry(job) {
     cache.js        + M    +15   -2  0   |   9   9     const id = job.id
     fetch.js        + M     +1   -4  0   |  10   - -   return run(id)
     index.js        + M     +3   -1  0   |   -  10 +   const limit = 3
     legacy.js       + D     +0  -18  0   |   -  11 +   const task = run(id)
 >   retry.js        ! M     +3   -1  2   |   -  12 +   return backoff(task, limit)
     state.js        . M    +10   -3  0   |           | @sam  Is limit the retry count or the total attempts?
     types.js        . A    +12   -0  0   |           | @lee  What if the task has settled before backoff runs?
   v test/                                |  11  13   }
     cache.test.js   + M     +8   -1  0   |  12  14
     fetch.test.js   + M     +6   -2  0   |  13  15   export { retry }
     retry.test.js   + A    +25   -0  0   |
   LICENSE           + R     +0   -0  0   | src/features/prs/state.js                                      +10 -3
   README.md         . M     +1   -1  0   | Old New   @@ -1,8 +1,15 @@
                                          |   1   1   import { clock } from "./clock.js"
                                          |   2   2
                                          |   3   - - const jobs = []
                                          |   4   - - export const add = job => jobs.push(job)
                                          |   5   - - export const size = () => jobs.length
                                          |   -   3 + const jobs = new Map()
                                          |   -   4 +
                                          |   -   5 + export function add(job) {
                                          |   -   6 +   jobs.set(job.id, job)
                                          |   -   7 + }
                                          |   -   8 +
                                          |   -   9 + export function size() {
                                          |   -  10 +   return jobs.size
                                          |   -  11 + }
                                          |   -  12 +
                                          |   6  13   export function now() {
                                          |   7  14     return clock.now()
                                          |   8  15   }
                                          |
                                          |
                                          |
 Tree   src/features/prs/retry.js   changed since viewed   2 open threads                 12 files   0 hidden
 8/12 viewed    Enter open    Tab diff    g v viewed    u next unviewed    H hide viewed + generated    ? help
```

## B · Keep counts on every row

Same frames and commands, with the following replacement tree rows. This gives
reviewers a way to scan sizes at 80 columns, at the cost of shorter names and a
narrower patch. At 120 columns it leaves room for the later draft and check counts.

```text
 80x24, 34 columns                 | 120x40, 48 columns
 Path          V G   Adds Dels  T  | Path                      V G   Adds Dels  T
   v src/.../  (7)                 |   v src/features/prs/
 >   retry.js  ! M     +3   -1  2  | >   retry.js              ! M     +3   -1  2
     state.js  . M    +10   -3  0  |     state.js              . M    +10   -3  0
```

In A, when counts no longer fit, move them to the selected row's status line
as at 80 columns. In B, keep counts until the path would have fewer than eight
cells, then use A's compact layout. In both, fit by display cells with a gap
between fields. Ellipsize long names in the middle. The status line shows the
selected path and exact counts, with the full path available in the file picker.
Clamp the saved width to leave at least 40 diff cells and 20 tree cells. Below
61 columns show only the focused side. Restore the split and preferred width
when space returns. Keep focus and scroll anchors across resize.

## Reading the tree

- **V** is personal progress. `✓` viewed, `↻` changed since viewed, `·` unviewed,
  `?` unknown. ASCII uses `+`, `!`, `.`, `?`. **G** is the PR change type,
  `A` added, `M` modified, `D` deleted, `R` renamed. Show the old and new paths
  for a selected rename. Use file metadata for status and `+12 −3` counts,
  including unloaded patches. Unknown counts show `?`.
- **T** counts distinct unresolved thread IDs per file, including outdated
  threads. A reply does not increment it. When available, append **D** for
  local drafts (P2) and **C** for annotations (#770 C1). A row with two
  threads, one draft and three annotations reads
  `retry.js  ↻ M  +3 −1  T2 D1 C3`. Omit unavailable phase columns and tabs.
- Use `useTheme()` for the active border, selected row, muted inactive side and
  diff colors. Keep the letters and signs in monochrome. Respect `[ui].icons`
  (`auto`, `unicode`, `ascii`). Auto falls back to ASCII on linux/dumb terminals.
  Nerd Font glyphs can decorate folders where configured. Today's schema has
  no separate Nerd Font mode. Use `sanitizePath` for paths, `sanitizeCode` for
  patch text, `sanitize` for comments and `sanitizeLog` for annotations before fitting.

### Sources · one cursor and scroll position per source

```text
 < [Files] Threads Drafts Checks >     Files     > retry.js    ↻ M  +3 −1  T2 D1 C3
 < Files [Threads] Drafts Checks >     retry.js  > 12  @sam   Is limit the retry count?
 < Files Threads [Drafts] Checks >     retry.js  > 12  nit    Name the limit
 < Files Threads Drafts [Checks] >     retry.js  > 11  lint   Unused variable
```

Files starts in path order. Threads groups open threads by path, one row per
thread. Drafts groups local drafts by file. Checks lists annotated files with
counts and line targets. Enter jumps to the target in place. Show a file note
for an outdated or off-patch line. On an empty source say e.g. `No open threads`.
At narrow widths show the active source between arrows. Preserve the evidence
strip above the split with warnings first when launched from evidence.

## Key ownership and conflict check

Checked against `src/config/defaultConfig.toml` at `76ea8f7`. The implementation
will declare these bindings there for dispatch, hints, help and palette. Tree
and patch are mutually exclusive focus targets within the diff view. A dialog,
overlay or focused TextInput owns its keys first. Opening the tree currently
claims a dialog and Enter closes it (`diff/state.js`). P1b replaces that behavior.

| Focus | Key | Action and ownership |
|---|---|---|
| Either | `T` | Toggle explorer. Open focused at the current file, close to the patch. Reuse `diff.tree`. |
| Split open | `Ctrl+w h`, `Ctrl+w l`, `Tab` | Focus left, right, or swap. Consume Tab before global pane cycling. A composer keeps its own Tab. |
| Split open | `Ctrl+w <`, `Ctrl+w >` | Shrink or grow the tree by two cells. Remember the preferred width on reopen. Plain `w` still toggles the diff layout. |
| Tree | `<`, `>` | Previous or next available source, wrapping. Resize always takes the window prefix. |
| Tree | `j` / Down, `k` / Up, `gg`, `G` | Next, previous, first and last tree row. Empty lists keep a safe cursor. |
| Tree | `l`, Enter | Expand a folder or open a file or source target. Keep tree focus, folds and scroll. |
| Tree | `h`, Space, `z`, `Z` | Close expanded folder or move to parent, toggle folder, collapse all, expand all. Space belongs to the tree here. Use `:` for the palette. |
| Tree | `P` | Toggle preview follow, initially off. Follow previews a file on cursor movement and never marks it viewed. |
| Tree | `/`, `Ctrl+x` | Fuzzy path filter, clear filter. Enter applies and Esc cancels editing. Patch `/` searches code and patch `Ctrl+x` deletes a comment. |
| Tree | `H` | Toggle hiding generated files, plus viewed files from P1. Keep the union count visible, e.g. `9 hidden`. |
| Tree | `[g`, `]g` | Previous or next changed file in the tree, skipping folder rows. In P1 target changed-since-viewed or unviewed files. Open folded ancestors. |
| Either | `t`, `r`, `?`, `:` | Existing fuzzy file jump, refresh, contextual help and palette. A jump reveals the file and focuses the patch. |
| Either, P1 | `g v` | Toggle viewed on the focused file. The tree uses its selected path even with follow off. Disable on folders. |
| Either, P1 | `u` | Open next unviewed file, including dismissed files, wrapping once. Keep current focus. |
| Either, P1 | `S` | Switch between Full PR and Since my last review. Queue `S` still opens story. |
| Either | Esc, `q` | Dismiss the top layer first. Esc cancels a prefix or clears the active search before leaving. From the tree return focus to the patch. From the patch return to the caller with its row restored. |

**Why `g v`?** `x` already requests changes in the PR list, detail **and diff**
(`pr.request-changes`). A private mark should never have that meaning on the
other side of a split. Keep `r` for refresh, `v` for comments and reserve `V`
for range selection. `g v` is free alongside `g l` and the global go-to keys.
`u` belongs to Notifications only outside this view.

Scope bracket prefixes to tree focus so bare `[` and `]` in the patch still
jump immediately. Reserve patch `[e` and `]e` for C1 to reconcile separately.
Keep `{` / `}` for threads and `n` / `N` for matches. The prefix matcher in
`src/ui/actions.js` currently recognizes single-character prefixes. P1b needs
registry support for the modified `Ctrl+w` prefix, with cancellation on Esc,
timeout or focus change. A continuation must never fire a second action.

## P1 · progress and recovery

- Read GitHub's `viewerViewedState` on reopen. Count only `VIEWED`. Treat
  `DISMISSED` as needing another look. Keep the same PR-wide `8/12 viewed`
  in header and footer through filtering, folding and source changes. Show
  `3 of 12 files since review` separately. The palette action `Hide viewed files`
  filters viewed files alone. Count each file hidden by that action, `H` or the
  path filter just once, even when multiple filters match.
- `g v` uses `markFileAsViewed` or `unmarkFileAsViewed` for the raw PR path via
  the typed executor. Show the optimistic mark and progress with `saving`,
  guard repeat presses and restore the prior mark, count and selection on
  failure. Show `Could not mark retry.js viewed. g v retry`. With
  `[review].advance_on_viewed = true` advance after a successful mark only
  (default false). Delay hiding a pending row until success.
- The #769 exception in the evidence diff is **private viewed state only**.
  Show `read-only` and label the action `Mark viewed (private)` in help. Keep
  comments, reviews, merge, AI and other writes blocked by action ID, including
  remaps and the palette. Progress grants no authorization or new IPC/MCP access.
- `S` compares the queue evidence's `mine_commit` with the current head.
  Use the full commit ID from the latest approval or changes request. If the
  queue record is missing or partial, read the review baseline for this PR.
  Label the range `Since my last review  6c308d1..91ab0c4`. Scope paths, hunks
  and navigation to that comparison. Preserve untouched marks. Flag changed
  paths with `↻` until viewed again, respecting marks already made on this head.
  On return restore the full diff position. With no prior review explain why
  Full PR is shown. At the same SHA show `No changes since your review`.
  On a failed read keep Full PR with `Comparison unavailable · r retry`.
  If the reviewed commit is lost to a confirmed force-push, show
  `Reviewed commit unavailable after force-push. Showing full PR.`
- Navigation respects the current path filter and hidden set. If exhausted,
  show `No unviewed matches` and only the recovery hints for active filters.
  Use `H show hidden` for the combined filter, `: Show viewed files` for the
  viewed-only filter and `Ctrl+x clear filter` for a path query. Offer these
  actions even on an empty tree. Show `All 12 files viewed` only when the
  complete PR confirms it.

## Acceptance checks for the implementation lanes

1. **P1b** · Open a 3,000-file fixture at both sizes, fold, filter, switch
   sources, preview, resize and jump. Window every list and patch. Verify
   registry remaps, one owner per key and a measured navigation budget.
2. **P1** · Mark, reopen and compare with GitHub, then unmark, dismiss, wrap,
   simulate a failed save and a missing reviewed commit. Repeat from evidence.
   Check progress and selection after every transition.
3. **Both** · Show cached rows or a skeleton in the first frame. Page files,
   threads and viewed state by cursor. Show `100 of 3000 · loading more` and
   `8 viewed · 100 checked` while partial. Load more before declaring completion.
   On failure show `incomplete · r retry`. For a GitHub cap show the count
   and a link to the remaining files on GitHub. Never infer zero from a partial
   read. Add paging audit entries and perf budgets with the interactions.
