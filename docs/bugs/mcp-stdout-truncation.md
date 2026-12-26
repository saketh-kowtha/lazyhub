# Large MCP replies and `--json` output were cut short at exit (no issue; see PR)

- **Area:** mcp | cli
- **Symptom:** an MCP client reading `lazyhub --mcp` over a pipe got a reply cut mid-JSON
  (`Unterminated string in JSON at position 8192`) once stdin closed. On Node 20 a reply over
  about 8 KB was enough (even `tools/list`, which made
  `src/cli/mcp-server.e2e.test.js` fail every time on macOS); on Node 22 any reply over 64 KB.
- **Root cause:** `bin/lazyhub.js` ended every headless command with
  `process.exit(await runX())`. On macOS, `process.stdout` to a pipe is asynchronous: Node hands
  the kernel one chunk (8 KB on Node 20, 64 KB on Node 22) and queues the rest, and
  `process.exit()` drops the queue. A child writing 200,001 bytes then calling `process.exit(0)`
  delivered 8,192 bytes on Node 20.20.2 and 65,536 on Node 22.20.0. `src/cli/review.js` already
  waited for its own write callbacks; nothing else did.
- **Fix:** new `src/cli/exit.js` `exitWhenFlushed(code)` waits until stdout and stderr have no
  queued writes (an empty write's callback runs after the queued ones; a closed stream or EPIPE
  also ends the wait, with the error swallowed), then calls `process.exit(code)`. Every
  headless exit in `bin/lazyhub.js` uses it: `--mcp`/`mcp-server`, `doctor`, `ai`, `feedback`,
  `watch-only`, `serve`, `status`, the review commands, `--version`, `--debug-state`,
  `perf report`, `--help`, argument errors and the no-terminal refusal. The TUI exit and the
  Node-version guard are unchanged (TTY writes are synchronous; the guard message is tiny and
  runs before anything else loads).
- **Regression test:** `src/cli/mcp-server.e2e.test.js` › `authenticated: a reply larger than
  the pipe buffer arrives whole before exit` (failed before the fix on Node 20 and Node 22:
  16,530 and 65,682 bytes of a 200 KB+ reply); `src/cli/exit.test.js` covers the helper,
  including a child that writes over 64 KB to piped stdout and stderr.
- **Sibling sweep:** every `process.exit` after output in `bin/lazyhub.js` now goes through the
  helper. `src/bootstrap.js` and `src/crash.js` exit only on interactive TUI paths, where stdout
  is a terminal and writes are synchronous; unchanged.
