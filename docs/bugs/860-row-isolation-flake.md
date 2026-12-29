# Row-isolation render counts flake when a minute boundary falls in the window (#860)

- **Area:** tests (`src/ui/row-isolation.test.jsx`); not a product bug
- **Symptom:** CI only, on PRs that do not touch the code: "a spinner and an activity indicator ticking
  cause 0 ListRow renders" got 20, and "renders at most 2 rows for j and for k" got 22.
- **Root cause:** every `NotificationRow` calls `useMinuteClock()` and re-renders on purpose when the
  wall clock crosses a minute boundary, so a boundary landing inside a measured window renders all
  visible rows (20 or 22), and the test read the real clock.
- **Reproduction:** shift `Date.now` so a boundary falls 40 to 250 ms after mount. Before the fix all
  of these failed with exactly the CI numbers (20 and 22); the natural rate is about the measured
  window over 60 s per run.
- **Fix:** the test pins `Date` (only Date, timers stay real) to the middle of a minute. Assertions are
  unchanged. Rows still re-render once a minute in the product, as designed.
- **Regression test:** the same file; 0 failures in 30 consecutive runs after the fix.
- **Sibling sweep:** `setRowRenderProbe` is used only by this file. The `render.test.jsx` linear-scaling
  flake in the #860 comment is a timing ratio with a different cause and is not changed here.
