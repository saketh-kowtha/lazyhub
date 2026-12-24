# Alpha journey: Esc after a key burst is lost on a slow runner (Part of #295)

- **Area:** ci (test/pty/alpha-journey.js), prs (evidence view)
- **Symptom:** the Alpha gate `node test/pty/alpha-journey.js` failed once on GitHub's
  `macos-latest` runner (PR #670, run 51399628925, attempt 1) in the read-only boundary flow:
  "timed out waiting for Esc leaves the diff for the evidence view". The final screen was the fully
  drawn read-only diff with its footer (`q / Esc back`): the diff was ready, the Esc never landed.
- **Root cause:** the boundary flow sends the burst `amxcAv` 50 ms apart and then Esc. On a busy
  runner the app's event loop is still working when several of those bytes arrive, so it reads them
  from the PTY as one chunk. Ink 4.4.1 (`App.handleReadable` → `useInput`) turns one chunk into one
  key event: `parseKeypress("v\x1b")` is neither `v` nor Escape, so the Esc is dropped. A probe that
  writes `v` and Esc in a single write to the read-only diff shows it every time (the diff stays;
  a lone Esc then leaves it). The same merge can swallow the `]` after the queue burst and the `d`
  after the evidence burst. It is the same class as the dropped keys of an unmounted handler, but
  the diff's handler is claimed in a layout effect, so mounting is not the cause.
  While checking readiness one real app bug showed up: `j` pressed in the evidence view while it is
  still reading moved the cursor to -1 (`Math.min(rows.length - 1, c + 1)` with no rows), so once
  the rows came no row was selected and the source and "why" lines were blank until the next key.
- **Fix:** the journey waits for a readiness signal instead of a longer pause. `s.settle(probe,
  read)` re-sends a harmless probe key until its effect is on screen (or in the gh log). Since the
  PTY delivers bytes in order, the effect means every earlier key has been read, so the next key
  arrives alone. Used before `]` in the queue (`r`, seen as a queue refetch), before `d` in the
  evidence view (`j`, the cursor moves) and before Esc in the diff (`j`, the `▶` cursor row moves,
  after the diff footer and cursor row are drawn). `scrollTo` now waits for each `j` to land, so no
  `j` is still queued when it returns. No assertion or timeout was loosened. `EvidenceView` clamps
  the cursor at 0.
- **Regression test:** `src/features/prs/EvidenceView.test.jsx` › `keeps the first row selected
  when j is pressed while the evidence is still being read` (failed before the fix).
  The journey itself is the regression check for the flake. Stopping the app (SIGSTOP) while the
  diff burst `amxcAv` is written and for 300 ms after it reproduces the CI failure every time:
  before 0/3 pass ("Esc leaves the diff for the evidence view"), after 3/3. Stalling every burst:
  before 0/3 (lost `]` in the queue), after 3/3. Plain CPU load (16 `yes` on 8 cores, 10 runs each)
  did not hit the merge locally: before 9/10, after 9/10. The single failures were a cold start
  over 10 s during a load spike (before) and the separate 80x24 wrap check (after, see below).
- **Sibling sweep:** the same `Math.min(list.length - 1, c + 1)` without a lower clamp is in
  `ClaimsView.jsx`, `ConflictView.jsx`, `story/StoryView.jsx`, `CommandPalette.jsx` and the diff
  file tree (`diff/state.js`). Whether each can actually reach -1 (an empty list while a key is
  handled) was not checked; they are not changed here (out of this PR's file scope) and are listed
  for a follow-up. The Ink one-chunk-one-key behaviour itself (keys typed while the app is busy merge and
  are lost) is left as is: splitting input is a cross-cutting input change.
  A second, unrelated load flake was seen before and after this change: "narrow 80x24: nothing
  wider than 80 columns was written" (about 1 in 10 to 20 loaded runs). A captured stream shows
  U+FFFD replacement characters inside a box-drawing border of the first Focus frame, so the line
  the harness saw was wider than the app wrote. The bytes arrived corrupted at the PTY reader; it
  is not changed here.
