# Update toast overlap, first-run footer cut, Ctrl+W popup outside the diff

- **Area:** shell (toast, footer, which-key popup), onboarding
- **Symptom (27.0.4 QA items 2, 6, 7):**
  - The update toast drew its text over its bottom border, pushed the screen up and hid the sidebar
    help rows for about 25 s; the text named both brew and npm.
  - The first-run footer read `/ search │ j/k move │ Ente…` at 80 and 120 columns.
  - Ctrl+W armed a which-key popup everywhere, listed explorer-only keys on Focus and drew over the
    frame borders and the footer rule.
- **Root cause:**
  - The toast message sat beside its glyph in one row box, so the wrapped height was measured at the
    wrong width; the toast was also a normal flow child after the footer, so it took rows from the body.
  - Ink keeps a `Text` node's first measured width when only its nested children change. The first-run
    footer started as one hint (`q quit`, 27 columns) and kept that width after the list loaded.
  - The Ctrl+W prefix armed from the registry alone; nothing asked whether an explorer was registered.
    The popup was anchored over the footer rows.
- **Fix:** `Toaster` wraps the message in its own shrinkable box and paints an opaque fill; `Shell` draws
  toasts as an overlay above the status bar and footer (no layout shift); the update notice is one line,
  "lazyhub X is out · run `lazyhub update`"; `FooterKeys` keys its hint text by content, and the first-run
  card no longer sets the footer width; `liveContinuations()` hides the explorer chords until an explorer
  registers, so Ctrl+W does nothing elsewhere; the popup sits above the frame's bottom border and footer.
- **Regression tests:** `src/shell/shell.test.jsx` (multi-line toast), `src/hooks/useUpdateNotice.test.jsx`,
  `src/features/onboarding/Onboarding.test.jsx` (first-run footer), `src/app.e2e.test.jsx` (Ctrl+W without
  an explorer).
