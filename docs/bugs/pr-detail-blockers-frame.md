# PR detail: `w` merge blockers overflow the body, and merge readiness shown twice

- **Area:** prs (detail)
- **Symptom:** pressing `w` on a PR detail grew the header by one row per blocker but the body
  window stayed the same size, so the body was clipped at the bottom (the counter said
  `1–15 / 23` with 13 rows drawn) and, in a real terminal, redraws left stale cells. Separately,
  the header line said `✗ Blocked by 1` while the body's Merge row said `✓ Ready to merge`: two
  sources that could disagree.
- **Root cause:** `visibleHeight` in `src/features/prs/detail.jsx` was a constant that did not
  count the readiness lines (collapsed or expanded) or the search bar, and the window counted
  elements, not terminal rows (a label chip is 3 rows, a spacer 0). The body's Merge row was
  derived from `mergeStateStatus`, the header from `assessDetailReadiness`.
- **Fix:** `useMergeReadinessLines` (`detail/Readiness.jsx`) returns the readiness lines; the
  detail reads them once, subtracts their count (and the search bar) from the body height and
  passes them to `PRDetailHeaderView`. Rows carry their height and the window and counter are
  in terminal rows. The body no longer restates readiness: `MergeStatusRow` became `AutoMergeRow`
  (auto-merge state only). The header line is the single source of truth.
- **Regression tests:** `src/features/prs/detail-blockers.test.jsx` (frame height constant across
  `w` on and off; no readiness verdict in the body), `src/features/prs/detail/sections.test.jsx`
  (the body rows never restate readiness), and `test/pty/frame-guard.js`, a permanent PTY guard
  over the main screens at 80x24 and 120x40 (frame fits, one footer row, counter honest,
  nothing left behind after a toggle).
- **Not covered here:** `w` still opens a list while no collapsed line is shown (QA PRD-3).
