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

## Per-action and per-minute vitals (#624), reported only

`npm run vitals` prints these next to IDLE-CPU and IDLE-WAKEUPS. They never fail the run, and they stay
reported until a baseline is recorded. The pure calculators are in `src/perf/vitals-metrics.js`.

| Metric | Unit | How measured | Functional unit (SCI, ISO/IEC 21031) |
|---|---|---|---|
| CPU-MS/action | CPU ms per key press | Process CPU (user + system, the same sampler as IDLE-CPU) over the 30 `j` presses of KTF-nav, divided by 30 | per action |
| BYTES/action | bytes written to the terminal per key press | PTY output bytes over the same 30 presses (the FRAME-BYTES counter), divided by 30 | per action |
| WAKEUPS/min:covered, WAKEUPS/min:idle | timer wakeups per minute | Recorder `wake` clusters in each 60 s idle window (shared clock included), scaled to one minute | per idle minute |

The per-key CPU includes the 60 ms settle after each key, so it is the cost of one key press cycle, not
only the time the app spends rendering. Counters are cumulative; a value that drops is read as a restart.
No energy, carbon or grid-intensity figures are computed or recorded: these are the functional-unit
counters only.

Noise between two runs on the same machine (macOS, one session each, other lanes idle):

| Metric | Run 1 | Run 2 | Difference |
|---|---|---|---|
| CPU-MS/action | 10.7 ms | 10.3 ms | 0.4 ms (about 4 %) |
| BYTES/action | 2959 | 2959 | 0 |
| WAKEUPS/min (covered, idle) | 0, 0 | 0, 0 | 0 |

Treat a change under about 0.5 ms per action, or a few percent, as noise. Two runs are too few to set a
budget; a later lane that wants to gate one of these must record more runs first.

## V8 startup snapshot and Node SEA (#623), no-go

Spike result: no snapshot and no SEA. Reported only; no budget changes, nothing to gate, no production code.
macOS arm64, Node 22.20.0, other lanes running, median of 9 runs per mode, all modes round-robin in one
session. FMF-cold is the `npm run vitals` definition (`g p` to the first PR rows); FOCUS is spawn to the Focus
screen (where startup work shows). Details, breakage list and Node 20 results: `docs/bugs/623.md`.

| Mode (ms, median) | FOCUS | FMF-cold |
|---|---|---|
| Main, compile cache off | 568 | 415 |
| Main, compile cache on (#668, shipped) | 536 | 412 |
| `perf/621` re-exec (default) / `LAZYHUB_HEAP_CAP=0` | 602 / 529 | 401 / 416 |
| `node --snapshot-blob` (Ink + React + yoga bundle) | 474 | 427 |
| SEA plain / + code cache / + snapshot | 554 / 496 / 480 | 396 / 409 / 407 |
| SEA + snapshot + baked `--max-old-space-size=256` | 477 | 427 |

- `npm run vitals` on this tree, same session: FMF-cold 403 ms (one run, `[good]`), in line with the 412 ms median above.
- FMF-cold is flat everywhere (396-428 ms, noise about 20 ms): it starts after the modules are loaded. Go
  needed a measurable FMF-cold gain on Node 22, so this is a no-go.
- The snapshot saves about 60 ms (12%) of spawn-to-first-frame, but a snapshot started from the npm bin needs a
  re-exec (66-73 ms in the `perf/621` re-exec) and blobs are tied to one exact Node build. SEA with a baked
  `execArgv` heap flag removes the #621 re-exec (limit 304 MB, same as the re-exec) but ships 108-121 MB
  executables per platform instead of a 3.7 MB npm package.
- Node 20: `--build-snapshot` and `useSnapshot` SEA are fatal on 20.9 (engines is `>=20.0.0`).
- Blockers patched in the prototype: top-level await (Ink devtools, yoga-wasm), `WebAssembly` undefined while
  building, `new Intl.Segmenter()` in string-width, `console.Console` undefined after deserialization.
- The lazy-load test (`src/cli/lazy-load.test.js`) cannot observe a snapshot; it would need a new form.

Reproduce: the commands at the end of `docs/bugs/623.md` (`scripts/spike-startup-bench.mjs`,
`scripts/spike-snapshot-build.mjs`, `scripts/spike-sea-build.mjs`).
