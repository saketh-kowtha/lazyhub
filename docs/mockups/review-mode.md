# Review mode · file explorer and viewed progress

Explorer design for #769 P1b and P1 (#766), merged in #772. A reviewer can
open a file, keep their place in the tree and resume at the next unread file after
reopening the PR. P1b delivers the split and navigation first. P1 adds the V column,
progress, viewed actions and comparison below. The frames show both phases together.

**Decisions (maintainer, 2026-12-29):** explorer layout **A**; viewed toggle **`g v`**; draft review layout **A** (P2). Layout B sections below are kept for reference only. Build A.

## A · Keep file names readable at 80 columns (chosen)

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

## B · Keep counts on every row (not chosen)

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

## P2 · Draft review and one submit (#798)

Proposed for approval. A reviewer leaves a private note on line 42, checks two
drafts, submits one review and decides whether to keep going. Only the full PR
diff offers these actions. Evidence stays read-only. The existing immediate
comment composer gets its own key, `g c`.

### A · Keep the selected line visible (chosen)

The row starting with `3/8 viewed   2 drafts   c draft` is the patch footer after saving.
The composer replaces it with its own label, editor, save and cancel keys.
Use the split above. Dock one active sheet above the footer. These are the
bottom rows of each screen, in sequence. The patch fills every row between
the header and the sheet. The cursor stays on the draft's line when the sheet
closes. D1 counts the local drafts on that line, independently of CI and threads.

#### 80x24 · 26 tree cells, divider, 53 patch cells

```text
#42  Retry on timeout                  full PR   viewed 3/8   2 local drafts
Files Threads [Drafts]    | src/retry.js                          +3 -1
v src/                 D2 |     41   const next = attempt + 1
  retry.js             D1 |> D1 42 + await retry(next)
  timer.js             D1 |     43   return next
--- Local draft  src/retry.js:42  RIGHT ----------------------------------
question: Should this stop after three attempts?_
Tab label   Shift+Tab previous   Ctrl+E editor   Ctrl+G save   Esc cancel

3/8 viewed   2 drafts   c draft   g c post now   g d drafts   g r review

--- Drafts  1/2  local ---------------------------------------------------
> src/retry.js:42   question: Should this stop after three attempts?
  src/timer.js:17   nit: Use seconds here.
Enter jump   e edit   Ctrl+X delete   r review   Esc back
2 drafts

--- Review #42  head 031bd12  2 inline comments --------------------------
> Comment      Approve      Request changes
Summary   Please check the retry limit.
Up/Down outcome   Tab summary   Ctrl+G submit one review   Esc back

--- Head changed  031bd12 -> 802fe71  nothing sent -----------------------
2 drafts kept. Reload and check the new lines before submitting.
Enter reload   Esc back

--- Review sent  #42  Comment  2 inline comments -------------------------
Next in Requested  4/9   #57  Test the retry limit
Enter open first unviewed file   Esc return
```

#### 120x40 · 42 tree cells, divider, 77 patch cells

```text
sample/tools #42  Retry on timeout                      full PR   head 031bd12   viewed 3/8   2 local drafts
Files  Threads  [Drafts]  Checks          | src/retry.js                                     +3 -1  T2 D1
v src/                                 D2 |     41   const next = attempt + 1
  retry.js                    M  T2    D1 |> D1 42 + await retry(next)
  timer.js                    A        D1 |     43   return next
--- Local draft  src/retry.js:42  RIGHT   head 031bd12 ------------------------------------------------------
question: Should this stop after three attempts?_
Tab label   Shift+Tab previous   Ctrl+E editor   Ctrl+G save locally   Esc cancel

3/8 viewed   2 drafts   c draft   g c post now   g d drafts   g r review   T files   Esc back

--- Drafts  1/2  local to sample/tools #42 ------------------------------------------------------------------
> src/retry.js:42    RIGHT   031bd12   question: Should this stop after three attempts?
  src/timer.js:17    RIGHT   031bd12   nit: Use seconds here.
Enter jump   e edit   Ctrl+X delete   r review   Esc back
2 drafts   src/retry.js:42   question: Should this stop after three attempts?

--- Review sample/tools #42  head 031bd12  2 inline comments ------------------------------------------------
> Comment      Approve      Request changes
Summary   Please check the retry limit.
Up/Down outcome   Tab summary   Ctrl+E editor   Ctrl+G submit one GitHub review   Esc back

--- Head changed  031bd12 -> 802fe71  nothing sent ----------------------------------------------------------
2 drafts kept. Reload and check the new lines before submitting. Your summary is saved in this form.
Enter reload and recheck   Esc return to drafts

--- Review sent  #42  Comment  2 inline comments ------------------------------------------------------------
Next in Requested  4/9   sample/tools #57  Test the retry limit   6 unviewed files
Enter open first unviewed file   Esc return to previous view
```

### B · Full-height drafts list (not chosen)

Keep A's patch, composer, picker and prompts. Replace the docked list with a
full-height overlay. At 80 columns, show the selected body below the list.
At 120, put it beside the list. This fits more drafts but covers the code.

```text
80x24   Drafts  1/2   sample/tools #42
> src/retry.js:42    question: Should this stop after three attempts?
  src/timer.js:17    nit: Use seconds here.
--- Selected draft -------------------------------------------------------
question: Should this stop after three attempts?
Enter jump   e edit   Ctrl+X delete   r review   Esc back

120x40   Drafts  1/2   sample/tools #42                     | Selected draft  src/retry.js:42
> src/retry.js:42    question: Should this stop after ...   | question: Should this stop after three attempts?
  src/timer.js:17    nit: Use seconds here.                 |
Enter jump   e edit   Ctrl+X delete   g r review   Esc back
```

### Key audit against `src/config/defaultConfig.toml`

| Owner | Keys | Effect and existing bindings |
|---|---|---|
| Patch | `c` | Reassign `diff.comment` to a local draft. Keep PR checks and comment replies in their own scopes. |
| Patch | `g c` | Open **Post now**. Only its explicit submit posts one comment immediately. On an existing thread reply to its root, otherwise keep today's Tab comment types. |
| Patch or tree | `g d`, `g r` | Open drafts or review picker. These and `g c` are free beside global go-to, `g l` and planned `g v`. Keep plain `r` refresh. |
| Drafts | `j`/`k`, arrows, Enter, `e`, Ctrl+X, `r` | Move, jump, edit, confirm local deletion or open picker. Keep `g` for `dialog.top`. Local `r` shadows patch refresh. Shadow patch edit/delete only inside this overlay. |
| Draft input | Tab, Shift+Tab | Cycle none, `nit:`, `suggestion:`, `issue:`, `question:`, `praise:`, none, or reverse. Use `[review].comment_labels` when configured. Replace only the selected prefix. The saved first word is what GitHub receives. |
| Review picker | Up/Down, Tab, Shift+Tab | Select one event, switch between event and summary. Start on Comment. Keep `a`, `x` and `m` out of this dialog. |
| Input or dialog | Ctrl+E, Ctrl+G, Esc | Shared editor, submit and cancel actions. Label Ctrl+G by destination in each form. Text input owns printable keys. Dialog Tab never switches panes. |
| Next PR | Enter, Esc | Accept or return to the caller at its saved row. |

Use registry actions throughout, including help, footer and palette. A prefix
consumes its continuation once. A sheet claims dialog scope and its focused
TextInput claims input. All user and GitHub text is sanitized and measured in
cells. Window lists and bodies, show position, and keep the selected path and
action visible. The same controls fit either width.

### States a reviewer can recover from

- Group Drafts by path. Enter reveals the line. Empty reads `No drafts · c on a patch line to start`.
  Delete asks `Delete local draft at src/retry.js:42? y delete · Esc keep`.
  Store by host, repo, PR and head with mode 0600. Keep the editor open on
  save failure. Warn on a damaged file and preserve it for recovery.
- Reload rechecks every draft. For a missing line show
  `src/retry.js:42 gone · Move to summary / Omit · Enter choose · Esc back`.
  Include the original coordinates in a moved item. Show inline, moved and
  omitted totals before submit. No choice posts a review by itself.
- Submit once with the reviewed SHA. Block repeats while pending. If the result
  is unclear show `Submission unconfirmed · check GitHub before retrying`.
  Preserve drafts, choices and summary on failure. Clear the submitted batch
  only on confirmation. Keep edits made since submission.
- Offer the next PR in the same queue scope and order only after confirmed
  success. Open the first unviewed file, or the first file with an all-viewed
  notice if complete. At the end show `Review sent · Queue complete · Esc return`.
