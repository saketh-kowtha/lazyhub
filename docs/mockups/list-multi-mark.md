# PR and issue lists: mark several rows, one read action (#314)

**Status: awaiting a maintainer pick. Not implemented.** #314 asks for `Space` to mark rows, but
`docs/mockups/keymap-canonical.md` (accepted 2026-10-22) makes `Space` the global leader
(`Space Space` palette, `Space a` AI, `Space t` theme, `Space ?` help), and list panes are where
the leader is used most. Choosing between the two is a keymap decision, so the variants below wait
for the maintainer instead of being guessed.

What every variant shares:

- Marks are local to the list and to the current filter; changing the filter, scope or search clears them.
- Marked rows accept read actions only: `o` opens every marked row in the browser, `y` copies their
  links (one per line). Write keys (`a`, `m`, `x`, `X`, `l`, `A`, `R`, `b`, `c`) keep acting on the
  cursor row only; batch writes stay out of scope.
- Reads never prompt. `o` on more than 10 marked rows opens the first 10 and says how many are left
  (a cap, shown, not a silent truncation, D16).
- `Esc` clears the marks before it does anything else.
- Mark glyph is `●` in `accent.secondary`, in the column the cursor `▸` leaves free; no new colour token.

```
 filter: open   3 marked  [o] open all  [y] copy links  [Esc] clear
 ▸● #412  Retry in webhook sender      @alice   ✗ 1/3
   ● #409  Add pagination               @bob     ✓
     #401  Rename config keys           @carol   ▲
   ● #398  Docs fix                     @dave    ✓

 toast after y:  ✓ Copied 3 links
 toast after o:  opened 3 pull requests in the browser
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
