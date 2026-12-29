# Performance

lazyhub is meant to respond at once, even on repositories with thousands of PRs, long comment threads and very large diffs. The numbers on this page come from tests in the repository, and the budgets fail the CI job when a change makes them worse.

## What is measured

The tests drive the built terminal app in an 80 by 24 pseudo-terminal, against a fake `gh` that answers after a fixed 300 ms per call. The fixture has 5,000 open PRs, 2,000 open issues, a PR conversation of 400 comments and 150 review threads, and a diff of 3,000 files with 100,000 changed lines. Fixture numbers show what lazyhub does on its own. They are not a promise about your network, and the time a real `gh` call takes is added on top.

Four kinds of thing are gated:

- **Time to content** for lists, diffs and conversations.
- **Time from a key press to the next frame**, which is what you feel while you move around.
- **Peak memory** over a whole run.
- **How many `gh` processes each journey starts**, counted exactly.

## Budgets

Baselines were recorded on macOS with Node 22, as the median of several runs. Each budget leaves room for a loaded machine, so a run that fails is a real regression, such as an extra round trip, a lost page, or a whole-diff download.

| Metric | Budget | Baseline |
| --- | --- | --- |
| Cold PR list or issue list, key to first rows | 1,200 ms (one round trip plus 900 ms) | about 410 ms |
| Key to first frame (skeleton) | 400 ms | about 1 ms |
| Each further list page | 1,800 ms | about 490 ms |
| `d` on a PR to the first diff file | 1,800 ms | about 0 ms with a prefetch, about 380 ms cold |
| PR conversation, first comments | 1,200 ms | about 415 ms |
| Peak memory across the whole run | 186 MB | 157 to 161 MB |

Some checks are exact, with no tolerance. A PR list is read as ten pages of 100, each fetched once and in order. Its footer ends with a notice when GitHub's search cap applies, for example `1000 of 5000`. A diff does not fetch the whole patch at once; each file loads on its own. Every comment page and thread page of a conversation is requested, and none is requested twice.

## Keys and frames

The vitals run measures what you see while you use the app. Each row below is gated unless noted.

| Measure | Target |
| --- | --- |
| From `g` `p` to the first PR rows, cold cache | 1,200 ms or less |
| The same, when the list was visited before in this session | 100 ms or less |
| Key to next frame while moving the cursor, 95th percentile | 100 ms or less |
| Key to the opened view | 200 ms or less |
| Screen flashes or full clears while you move around, reopen views or use the palette | 0 |
| Timer wakeups while the app sits idle for a minute | 0, plus up to six shared clock ticks |

Two measures are reported but not gated yet: the bytes written to the terminal per frame, and CPU use while idle. They are shown in the run output so that a change is visible before a budget is set for it.

## GitHub calls per journey

Every `gh` call costs a network round trip, so the number of calls is gated. These counts are exact and asserted by the tests:

| Journey | Calls |
| --- | --- |
| Startup on Focus | 4 |
| Open an issue | 1 |
| Issues list, notifications, Actions runs, review queue | 1 each |
| Open the log of a failed run | 2 |
| Branches | 2 |
| Reopen Focus or the review queue | 0, served from the cache |
| A PR search | 1 |

## Memory

The target is a machine with 4 GB of RAM and 2 cores. The peak memory gate is 186 MB for the whole run on the fixture above.

To keep memory bounded, lazyhub limits the memory V8 (the JavaScript engine) may use for its heap. On Node 22.15 or newer on POSIX systems such as macOS and Linux, the program restarts itself once at launch with a 256 MB heap limit. That costs about 40 ms at startup, before the first screen. The restart is skipped for one-shot commands such as `lazyhub status`, on Windows, on older Node, and when you pass `--max-old-space-size` yourself.

| Setting | Effect |
| --- | --- |
| `LAZYHUB_HEAP_CAP=<MB>` | Sets the limit to a whole number from 128 to 4096. Other values fall back to 256. |
| `LAZYHUB_HEAP_CAP=0` or `off` | Turns the limit off. V8 then sizes its heap from the machine's memory. |

lazyhub degrades instead of hiding data. Near the limit it does two things, and it never drops rows that are already on screen:

- At 70 % of the limit, it empties its caches, the syntax-highlighting cache among them. Colours are computed again as you scroll.
- At 85 %, list paging stops, and the footer says `Stopped at N of M (memory limit)`. Refine the filter, or open the list in the browser.

## Very long lines

Syntax colour is expensive on very long lines, such as minified bundles or data blobs. A diff line longer than 4,096 characters is shown without colour. Nothing is cut out of the diff: the line is shown the same way as any other, clipped to your terminal width.

## Environment settings

| Variable | Effect |
| --- | --- |
| `LAZYHUB_GH_CONCURRENCY` | A positive whole number that caps how many `gh` processes run at once. The default is your CPU count, kept between 2 and 8. Extra calls wait their turn in order. Interactive `gh auth login` is never queued. |
| `LAZYHUB_SYNC_OUTPUT` | Synchronized output (terminal mode 2026) draws each frame in one step, so the screen does not tear. Lazyhub turns it on automatically in kitty, WezTerm, Ghostty, foot, Alacritty, iTerm2 and Contour, and leaves it off elsewhere, including inside tmux and screen. `1` turns it on in any other terminal, and `0` turns it off. |
| `LAZYHUB_NO_COMPILE_CACHE` | `1` turns off Node's on-disk compile cache, which speeds up later starts on Node 22.1 or newer. |
| `LAZYHUB_PERF=1` | Records timings for each operation to a local file, `~/.cache/lazyhub/perf.ndjson` unless `LAZYHUB_PERF_PATH` names another path. Print a summary with `lazyhub perf report`. Nothing is sent anywhere. |

The first three are process settings, not keys in `lazyhub.toml`.

## Tips for large repositories

- **Launch inside the clone.** Running `lazyhub` in a repository, or with `--repo owner/name`, makes the review queue start on that repository, so you do not page through everything you can see.
- **Start from the review queue.** Set `default_pane = "queue"` under `[app]`, or press `g` `q`. It ranks the PRs that need you first, so you do not need to read the full list.
- **Keep the default scope.** `[features.prs] default_scope = "mine"` (the default) shows your own PRs first. Use `s` to widen the scope when you need to.
- **Expect GitHub's cap.** GitHub search returns at most 1,000 results for a query. When a list is capped, the footer says so, for example `1000 of 5000`, rather than hiding the rest.
- **Move around a big diff by file.** Use `t` to jump to a file and `T` to show the file tree. Files load one at a time.
- **Limit parallel calls on a slow machine.** Set `LAZYHUB_GH_CONCURRENCY=2` to run fewer `gh` processes at once.

## Check the numbers yourself

In a clone, `npm run build && npm run test:perf` runs the budget tests, and `npm run vitals` prints the key-to-frame measures. The method and the history of each number are in [docs/PERF_BUDGETS.md](https://github.com/saketh-kowtha/lazyhub/blob/main/docs/PERF_BUDGETS.md).

---

Canonical page: https://lazyhub.dev/docs/performance.html
