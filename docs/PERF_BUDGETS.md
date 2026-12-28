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
| Peak RSS across the whole run | 186 MB (`LAZYHUB_PERF_RSS_MB`, #621) | 157 to 161 MB (was 200 to 239 MB uncapped) |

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

## Memory budget (#621)

Target machine: **4 GB RAM, 2 cores** (a small laptop or a 2-vCPU CI runner), Node 22.15+ on POSIX for
the capped path. Every number in this file is meant for that class of machine; a faster box passes
easily, so a failure is real.

- **Gate:** peak RSS of the TUI process across the whole `npm run test:perf` run (5,000 PRs, 2,000
  issues, 3,000-file diff, 400-comment conversation) is at most 186 MB, which is
  ceil(1.15 x 161.3 MB), the worst of 6 capped runs on macOS. Uncapped the same run peaked at 200 to
  239 MB (11 runs, bimodal: 160 or 225 depending on when V8 collects), so the old gate of 512 MB hid it.
  The 150 MB container gate in `test/pty/memory.js` is unchanged.
- **V8 old-space cap:** `bin/lazyhub.js` re-executes itself in place with `--max-old-space-size=256`
  (`process.execve`, `src/memory/heap-cap.js`) before anything loads. `LAZYHUB_HEAP_CAP=<MB>` changes it,
  `LAZYHUB_HEAP_CAP=0` turns it off; `LAZYHUB_HEAP_CAPPED=1` is the loop guard. Skipped on Node without
  `process.execve`, on Windows, for one-shot subcommands, and when the user passed `--max-old-space-size`.
  The reported V8 limit is the cap plus about 48 MB of young generation (256 gives 304).
  Cost: one extra runtime start at launch, about +41 ms on macOS (81 vs 40 ms to `--print-heap-limit`,
  median of 25). It is before the first frame, not in FMF-cold (`g p` to rows), which did not move.
- **Why 256:** the standard and huge fixtures peak at 50 to 75 MB of used heap, so 2 x peak is below the
  256 MB floor of the design clamp. The cap is a backstop, not the budget.
- **Degrade, never truncate (D16):** the heap is read only where work already happens (cache insert, page
  fetch). At 70 % of V8's limit the syntax cache empties; at 85 % list paging stops and the footer says
  `Stopped at N of M (memory limit)`. Rows already shown are kept. `test/perf/run.js` fails if that
  message appears on the standard fixture.
- **Re-measure after #625 lands:** highlight workers count toward RSS (design doc section 0); the gate
  must be re-measured with the pool active at peak. The gate above does not depend on the pool.

Left: the header cell `memory: caches trimmed` and a `load anyway` key for the stopped list (see
`docs/bugs/621.md`); the Linux baseline for the gate is the first CI run on ubuntu-latest.
