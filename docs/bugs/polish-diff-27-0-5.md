# Diff polish after the 27.0.4 hands-on QA (DIFF-1, EXP-1, DR-1, DR-2)

Protocol A (broken behaviour) with the Protocol B wording below. Failing tests came first; each fails without the fix.

## DIFF-1: a long message wrapped the diff header
- Symptom: `g v` failing, or Ctrl+G before the PR details loaded, put a message of 60+ characters in the header row. At 80 columns the row wrapped to two and every cell was cut mid-word.
- Cause: the header was one `space-between` row whose message cell had no width limit.
- Fix: the header is always one row (`height={1}`). Each cell sits in its own box; the message and warning cells shrink and end in an ellipsis, the title, counters and `file n of m` keep their width.
- Test: `drafts.test.jsx` "keeps the header on one row when a message is far longer than the terminal".

## EXP-1: eight dead rows at the bottom, tree status line mid-screen
- Symptom: at 80x24 only 12 rows of the patch were drawn; the tree's status line floated mid-pane.
- Cause: six rows were always held back for the comment box (`COMPOSE_HEIGHT` in `render.jsx`, `visibleHeight - 6` in `state.js`), and the app already leaves one row free under every full-height view.
- Fix: `rows-budget.js` gives the body every row the header (1), the free row (1), the footer (2), the CI strip, the pinned annotation row, the evidence strip and the open composer, sheet or prompt do not use. A composer takes its rows only while it is open; the cursor is moved into view when the body shrinks. Rows with draft boxes or threads under them are counted at their real height (`fitWindow`), so the cursor row is never clipped. The tree's rows fill the pane and its status line is the last row.
- Tests: `rows-budget.test.js`; `drafts.test.jsx` "gives the diff every row while no composer is open..."; `test/pty/explorer.js` asserts the status line is the last row above the footer rule and the patch reaches it.

## DR-1 / DR-2: the draft composer swallowed Enter and dropped text on Esc
- Fix: the shared `TextInput` has a `multiline` mode (Enter inserts a newline, Up/Down change line, at most `maxLines` lines drawn around the cursor). The `c` composer, the `g c` composer, reply, edit and the drafts-sheet edit use it; Ctrl+G still saves.
- Esc on typed text asks in place: `Discard this text?  [y] discard  [n] keep editing` (the sheet edit asks only when the text changed). An empty composer closes at once.
- Tests: `drafts.test.jsx`, `drafts-view.test.jsx`, `text-input-multiline.test.jsx`.
