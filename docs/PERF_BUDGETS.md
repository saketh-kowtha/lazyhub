# Performance and completeness budgets (#510)

`npm run build && npm run test:perf` (CI job `Performance budget`) drives the built TUI in a PTY
against a generated fake `gh` (`test/support/gh-shim/perf.mjs`) with a fixed 300 ms delay per call.
The data is produced from the row index, so it is deterministic and nothing large is committed.

Update a number here and in `BUDGETS` (`test/perf/run.js`) in the same commit, on purpose. Never
loosen a budget to make a run pass; if a run is slow, find out why.

## Fixture

| Data | Size |
|---|---|
| Open PRs | 5,000 (search reaches the newest 1,000, like GitHub) |
| Closed/merged PRs | 80,000 (served by the same search; text search not driven yet) |
| Open issues | 2,000 (same 1,000 cap) |
| PR conversation | 400 comments, 150 review threads, one thread with 120 replies |
| Diff | 3,000 files, 100,000 changed lines, one 40,000-line file, one file whose patch GitHub omits |

Not in the fixture yet: 250 check runs on one PR, 600 notifications (see "Left").

## Budgets and baseline

Baseline: macOS, Node 22, five runs (slowest shown). Budgets leave about 2.5x headroom so a loaded
shared runner does not flake; a real regression (an extra round trip, a lost page, a whole-diff
download) costs far more than that or fails an exact assertion.

| Metric | Budget | Baseline |
|---|---|---|
| Cold PR list or issue list, key to first rows | 1,200 ms (1 round trip + 900) | ~410 ms |
| Key to first frame (skeleton) | 400 ms | ~1 ms |
| Each further list page, G to the footer count growing | 1,800 ms | ~490 ms |
| `d` on a PR to the first diff file | 1,800 ms (2 round trips + 1,200) | ~0 ms prefetched, ~380 ms cold |
| Conversation first comments | 1,200 ms | ~415 ms |
| Peak RSS across the whole run | 512 MB (`LAZYHUB_PERF_RSS_MB`) | 150 to 225 MB |

Exact assertions (no tolerance):

- PR list: 10 pages of 100, cursors `0,100..900`, each fetched once, in order; footer ends
  `1000 of 5000 (GitHub search returns at most 1000...)`; the 1,000th PR reaches the screen.
- Issue list: 20 pages of 50 with the same cap notice.
- Diff: no `pr diff` call (patches load per file); a file with an omitted patch shows the "too large"
  notice; no file-list page is fetched twice.
- Conversation: every comment page (`cAfter` up to 350) and thread page (`tAfter` up to 100) is
  requested, none twice; the 70 missing replies of the 120-reply thread are fetched exactly once.

The memory container job (150 MB on a 1,200-PR / 1,000-file fixture, `test/pty/memory.js`) is
unchanged and still required. Since #177 the same run first opens the review queue and, at scale,
pages it to the end: 1,000 open PRs (500 review requests, 500 authored) across 500 repositories,
17 cursor pages per search. The script fails if the queue's last page was never read.

## TUI vitals (#597, #620)

`npm run build && npm run vitals` (same CI job, step `TUI vitals`) drives an 80x24 PTY against the same
fake `gh`. Every gated row fails the run; `EXPECT_FAIL` in `test/perf/vitals.js` is empty.

| Metric | Target | Baseline (macOS, one run) |
|---|---|---|
| FMF-cold / FMF-warm | <= 1,200 ms / <= 100 ms | 442 ms / 35 ms |
| KTF-nav p95 / KTF-open | <= 100 ms / <= 200 ms | 9 ms / 7 ms |
| FLASH, CLEAR, WARM-GH (reopen, help, palette, back, re-entry) | 0 | 0 |
| IDLE-WAKEUPS (60 s, covered issue detail; idle issue detail) | 0, plus <= 6 shared-clock ticks | 0 (+0 clock) |
| IDLE-RESUME (gh calls on the first key after an idle minute) | >= 1 | 2 |
| FRAME-BYTES, IDLE-CPU | reported only | 1.5x grid; 0.1 % of a core |

## Proving the gate

With PR list paging stopped after page two (`loadMore` in `src/features/prs/list.jsx` returning unless
`endCursor === '100'`), `npm run test:perf` fails: the list stays at 200 items and the cap notice
never appears.

## Left (Part of #510)

250 check runs, 600 notifications, search over the 80,000 closed PRs, keypress-to-frame p95, warm
navigation at 0 gh calls, exact `getGhCallHistory()` counts per action, `it.fails` pins for gaps that
#480-#482 close, and making the job a required check after a stable week.

## Compile cache (#617), reported only

Node >= 22.1 keeps compiled code for each chunk on disk (`src/cli/compile-cache.js`; opt out with
`LAZYHUB_NO_COMPILE_CACHE=1`). These are local numbers only, not a budget. macOS, Node 22.20, at
low load, 20 runs per mode, alternating modes, with the cache warmed first:

| Metric | Opt-out (no cache) | Warm cache |
|---|---|---|
| Fresh process imports the TUI app chunk (median) | 88.9 ms | 65.8 ms |
| Spawn to first frame in an 80x24 PTY (median) | 459 ms | 439 ms |
| FMF-cold, `g p` to the first PR rows (median, `npm run vitals` metric) | 434 ms | 439 ms |

FMF-cold does not move: by the time the key is pressed every chunk is already compiled, and the
number is the 300 ms fake `gh` round trip. The saving shows at process start.

## Worker offload for highlighting (#625), no-go

Spike result: no worker pool. highlight.js runs per visible row, lazily, in render with a 5,000-entry
cache, so the longest main-thread block on a 40,000-line file or a large diff is one screenful
(about 2 ms median, 7 ms worst of 9 runs, for 60 rows), far below the 50 ms nav budget. Nothing in
the app highlights a whole file in one call. Numbers and the rejected-risk notes are in
`docs/bugs/625.md`. No budget changes; nothing to gate.

## Line-diff frame writer (#619), no-go

A writer that sends only the changed lines of a frame was built and measured, then not shipped: it
did not reach the go bar (FRAME-BYTES median down at least 50 % on j/k navigation, KTF p95 within
noise, equivalence test green). Method: the `test/perf/vitals.js` navigation run (80x24 PTY, fake gh,
30 `j` presses on the PR list, FRAME-BYTES = median bytes of the first frame after each key), run
alternately with the writer on and with `LAZYHUB_FRAME_DIFF=0`, median of the per-run values.
macOS, Node 22.20. FRAME-BYTES and KTF are both reported per run, so the run-to-run spread is shown.

| Variant | Runs | FRAME-BYTES median, off to on | KTF-nav p95 median (min to max), off / on |
|---|---|---|---|
| Designed (diff only when at most half the lines changed) | 7 | 2,961 B to 2,952 B (1.54x grid both, -0.3 %) | 22.2 ms (18.6 to 30.9) / 23.6 ms (20.9 to 33.1), loaded machine |
| Same, no half-lines cap (diff whenever fewer bytes) | 5 | 2,961 B to 1,711 B (1.54x to 0.89x grid, -42 %) | 7.4 ms (6.4 to 24.3) / 8.1 ms (7.5 to 8.5), quiet machine |

Why: the 11 `j` presses that only move the cursor inside the visible rows shrink from about 2,960 B to
470 B (-84 %), but the other 19 scroll the list. A scroll changes every list row, and each row is also
a line of the sidebar and detail panes, so about 15 of 23 lines change and a whole-line differ (no
column math, by design) has nothing to skip. The median across the 30 presses is a scroll frame.
Per run the FRAME-BYTES values did not vary (the fixture is deterministic): 7 of 7 and 5 of 5 equal.
The KTF cost of the writer is about 0.7 ms at p95 on a quiet machine, inside the spread of the
loaded one. Details, the Ink assumptions that were checked, and where the code is kept are in
`docs/bugs/619.md`. No budget changes; FRAME-BYTES stays reported only.
