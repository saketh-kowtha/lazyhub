# PR and issue lists: mark several rows, one read action (#314)

**Status (2026-12-26): variant B selected by the maintainer and implemented.** `v` marks and unmarks
rows in the PR and issue lists; `Space` stays the leader. As built, the variant differs from the draft
below in these ways:

- One read action on the marked rows: `y` copies their links, one per line. `o` keeps opening the
  cursor row only, so opening many browser tabs never happens by accident.
- No `V` (mark all); the maintainer asked for `v` to mark and unmark only.
- The mark glyph is `◆` (ASCII `#`), drawn in `ui.selected` in the one-column gap before the PR number
  (after the state glyph for issues). It is not `●`, because `●` already marks an open PR or issue.
- Marks are cleared by any change to the filter, scope, author, search or sort. `Esc` clears them
  first; with the preview panel open, that `Esc` clears only the marks and leaves the panel open.
- Bindings: `pr.mark` and `issue.mark` in `[actions]`, scope `pr-list` / `issue-list`. `v` stays
  `pr.comments` in PR detail and diff, which is a different scope.

#314 asked for `Space`, but the accepted keymap makes `Space` the global leader, so the variants
below were offered instead.

What every variant shared (draft; the as-built list above wins where they differ):

- Marks are local to the list and to the current filter; changing the filter, scope or search clears them.
- Marked rows accept read actions only: `o` opens every marked row in the browser, `y` copies their
  links (one per line). Write keys (`a`, `m`, `x`, `X`, `l`, `A`, `R`, `b`, `c`) keep acting on the
  cursor row only; batch writes stay out of scope.
- Reads never prompt. `o` on more than 10 marked rows opens the first 10 and says how many are left
  (a cap, shown, not a silent truncation, D16).
- `Esc` clears the marks before it does anything else.
- Mark glyph is `●` in `accent.secondary`, in the column the cursor `▸` leaves free; no new colour token.

```
 open/closed/merged · all   3 marked [y] copy links [Esc] clear
 ▎●◆#412  Retry in webhook sender      @alice   ✗ 1/3      (cursor row, marked)
  ●◆#409  Add pagination               @bob     ✓
  ● #401  Rename config keys           @carol   ▲
  ●◆#398  Docs fix                     @dave    ✓

 status after y:  ✓ Copied 3 links
```

## Variant A: `Space` marks in list panes (what the issue says)

`Space` toggles the mark on the cursor row in the PR and issue lists and moves down one row.
The leader stays global everywhere else (detail, diff, Focus, queue). From a list, the palette is
`:` and help is `?`; `Space a` (AI) and `Space t` (theme) are not reachable from a list.

- Pro: matches the issue and lazygit-style muscle memory.
- Con: reverses the accepted keymap for the most-used screens; `Space` would mean two things depending on the pane.

## Variant B: `v` marks, `Space` stays the leader

`v` ("select", vim visual) toggles the mark and moves down. `V` marks every loaded row.

- Pro: keeps the accepted keymap intact; one key for one verb in list panes.
- Con: `v` already opens the review comments in PR detail, so "one verb per key everywhere" gets one more exception.

## Variant C: mark is a registry action with no default key

`list.mark` is registered in `[actions]` with `keys = []`, reachable from the command palette, and
users bind it (for example to `Space`, after moving `app.leader`).

- Pro: no keymap change at all.
- Con: does not meet "fewer key presses" for anyone who does not configure it.

## Recommendation

B, if the leader must stay as accepted; A, if the maintainer is willing to amend the keymap for list
panes. C does not satisfy the issue on its own.
