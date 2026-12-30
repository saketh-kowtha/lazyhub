# Help cannot scroll and the palette has no diff actions (27.0.5 QA items 3 and 8)

- **Area:** app (`?` help overlay, command palette)
- **Symptom:** In the diff, `?` ended at `+16 more` (120x40) or `+32 more` (80x24), so `c` (draft), `g c`,
  `g d`, `g v` and `w` could not be seen, and nothing scrolled. Descriptions were cut at about 20 cells even
  with room to spare, and the narrow layout dropped the Global column altogether. In the palette, `viewed`,
  `draft` and `blocker` found nothing in the diff, and `tree` matched "Go to Pull Requests" and the themes.
- **Root cause:** The help clipped each column to the rows that fit and replaced the rest with `+N more`
  (`HelpOverlay`, `clip`); no key moved a window. The palette's action list was a second, hand-written list
  (`buildActions`) that had never been given the review-mode actions, filtered the hint and id with the
  scattered-letter fallback, showed only the first 9 matches, and had no tiebreak that put the current view first.
- **Fix:** The help is a window over all rows: `j`/`k` (the registry's `cursor.*`), PgUp/PgDn, `g`, `G`; a one-row
  position line (`12-21 of 49`) appears only when the list is longer than the box; the overlay claims its scope
  as before. The view's own keys come first, those only this view has before those it shares with the PR list.
  Descriptions get the width of their column; narrow terminals keep the Global keys under the view's keys.
  The palette now offers every registry action with a key in the scope it is live in (running one presses its key
  through the focus router once the palette has closed), shows a window of all matches with `n-m of N`, puts
  exact short names (`tree`) and the view's own actions first, and no longer lists scattered-letter matches next to
  real ones.
- **Regression test:** `src/ui/action-coverage.contract.test.jsx` (permanent contract: for each view, every
  registry action is reachable in help at 80x24 and 120x40 by scrolling, and listed in the palette with its label
  and key; documented exclusions only). It failed on main: 14 palette cases and 22 help cases.
- **Sibling sweep:** the which-key popup and footer already read the registry; the settings and dialog scopes are
  not views and are excluded by scope. Conditional entries (explorer chords, `app.logs`) are exclusions with a reason.
