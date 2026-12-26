# Alpha journey: "nothing wider than 80 columns" fails under load (Part of #295)

- **Area:** ci (test/pty/alpha-journey.js, test/pty/fixtures.js)
- **Symptom:** `node test/pty/alpha-journey.js` failed about 1 run in 10 to 20 under CPU load with
  "narrow 80x24: nothing wider than 80 columns was written". A captured stream showed U+FFFD inside
  a box-drawing border of the first Focus frame.
- **Root cause:** the test wrote its first key while the terminal was still in cooked mode, and the
  kernel echoed that key into the app's output. Ink switches the terminal to raw mode (echo off) only
  when it attaches its key handler, after the first paint. `s.ready()` writes `?` as soon as "Focus"
  is on screen. On a loaded machine the rest of the first frame is still queued in the PTY when that
  happens, and the line discipline puts the echoed `?` into the output queue between two bytes of
  the frame. Raw captures (node-pty with `encoding: null`) of three loaded failures show the byte
  inside a character every time: `e2 94 3f 80`, `e2 94 3f 82`, `e2 3f 94 82` (`?` inside `─`/`│`).
  That decodes as U+FFFD ? U+FFFD, two columns wider than the app drew, so the 80-column line wraps.
  A `?` that lands between two whole characters widens the line by one column with no U+FFFD (one
  loaded failure had no U+FFFD). The first guess was that node-pty decodes each chunk separately and
  splits a character. That is wrong: node-pty calls `setEncoding('utf8')` on its socket, which
  decodes as a stream. A character written as `e2 94` and then `80` 300 ms later arrives whole.
  The app writes correct bytes.
- **Fix:** `waitForRawMode(term)` in `test/pty/fixtures.js` reads the slave terminal's flags with
  `stty -a` and resolves once `echo` is off. The journey calls it before its first key
  (`s.ready()` and the first-run picker's Enter). `portability.js` calls it before its first key
  too, because its whole-stream wrap and ASCII checks would break the same way. No assertion or
  timeout was loosened.
- **Regression test:** `test/pty/echo.js` (run from `test/pty/run.js`). A child writes a 400,000-cell
  box-drawing line while the test types `?` 20 times. In cooked mode the keys come back inside the
  frame (control, local runs: 11 to 19 keys echoed and 0 to 24 characters broken, depending on where each key lands). After `waitForRawMode` no
  key is echoed, no U+FFFD appears and all 400,000 cells arrive.
- **Before / after (loaded: 16 `yes` on 8 cores):** the flake rate under load varies a lot from
  batch to batch. Before: a capture copy of the journey (first launch, boundary, narrow) failed 3 of
  20 runs in one batch, and 3 runs had an echoed `?` inside a character. A second batch of 20 and
  15 runs of the unchanged journey all passed (0 failures in 35). After: 15 runs of the journey and
  20 runs of the capture copy, with no failure and no U+FFFD (0 in 35). The loaded numbers alone do
  not prove the fix. The byte captures and `test/pty/echo.js` show the cause.
- **Sibling sweep:** `run.js` waits a fixed 400 ms (`settle()`) for the same raw-mode window. Its
  wrap check (resize flow) compares counts after startup, so an early echo cannot fail it. It is
  left as is. `clear.js`, `layers.js`, `claims.js`, `sync-output.js` and `memory.js` have no wrap or
  whole-stream width assertion.
