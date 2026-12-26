# A list cursor moved before the first row when j was pressed on an empty list (follow-up to #675)

- **Area:** prs (claims view, conflict view, review story, diff file tree, detail checks mode)
- **Symptom:** pressing `j` (cursor down) while a list was still empty (still reading, or a refetch
  that briefly had no rows) left no row selected once the rows arrived: no `>` / `▶` marker, no
  detail line for the selected row, and Enter / `e` / Space did nothing until another key moved the
  cursor. #675 fixed this in the review evidence view; its sibling sweep listed the other sites.
- **Root cause:** `setCursor(c => Math.min(list.length - 1, c + 1))` with no lower clamp. With an
  empty list it is `Math.min(-1, 1)`, so the cursor became -1. The read sides
  (`Math.min(cursor, Math.max(0, len - 1))`) keep -1 when the cursor is -1, so the first row never
  counted as selected.
- **Fix:** clamp at 0 with the existing inline idiom, `Math.max(0, Math.min(len - 1, c + 1))` (the
  same form as `EvidenceView`, `diff/state.js` `jumpTo` and `useVirtualList`; there is no shared
  clamp helper), at each reachable site:
  - `src/features/prs/ClaimsView.jsx`: `j` while the changed files are read (no claims yet).
  - `src/features/prs/ConflictView.jsx`: `j` in the conflicts phase with no conflicted file listed,
    then `r` lists files.
  - `src/features/prs/story/StoryView.jsx`: `j` while the story is still building (no steps).
  - `src/features/prs/diff/state.js`: the file tree (`t`) opens and takes `j` before the diff file
    list arrives (keys are live during the skeleton / pending frame).
  - `src/features/prs/detail.jsx`: checks mode, when a refetch returns no checks (and the PR rollup
    is empty, as after a push) and `j` is pressed before they come back.
- **Regression test:** each failed before the fix:
  - `src/features/prs/ClaimsView.test.jsx` › `keeps the first claim selected when j is pressed while
    the files are still being read`
  - `src/features/prs/ConflictView.cursor.test.jsx` › `keeps the first file selected when j is
    pressed before any conflicted file is listed`
  - `src/features/prs/story/StoryView.test.jsx` › `keeps the first file selected when j is pressed
    while the story is still building`
  - `src/features/prs/diff/state.test.jsx` › `keeps the first tree row selected when j is pressed in
    the tree before the file list arrives`
  - `src/features/prs/detail-checks.test.jsx` › `keeps the first check selected when j is pressed
    while a refetch has no checks`
- **Sibling sweep:** every `Math.min(<len> - 1, c + 1)`, `<len> - 1` cursor jump and modulo cursor
  in `src/` was checked. Left unchanged, with the reason:
  - `src/components/CommandPalette.jsx`: the cursor can reach -1 when the query matches nothing,
    but the list only gains rows when the query changes, and typing and Backspace both reset the
    cursor to 0. The other inputs (`themes`, pane and view) do not change while the palette is open.
  - `src/bootstrap.js` repo picker: returns before the picker when there are no repositories, and
    the list never changes while it is shown.
  - `src/features/tabs/view.jsx`, `src/features/queue/view.jsx`, `src/features/logs/index.jsx`,
    `src/components/CustomPane.jsx`, `src/hooks/useVirtualList.js`, `diff/state.js` (`moveCursor`,
    `jumpTo`) and `EvidenceView.jsx`: already guarded (`items.length` check or `Math.max(0, ...)`).
  - `src/features/prs/list.jsx` cursor restore: runs only when `items.length > 0`.
  - `useNewPRForm.js`, `FormCompose.jsx` and the settings lists: fixed, non-empty field lists.
  - Scroll offsets (`WhyRed`, detail views, logs, `LogViewer`) clamp against
    `maxScroll = Math.max(0, ...)`.
