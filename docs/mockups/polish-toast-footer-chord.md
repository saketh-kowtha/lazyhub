# Toast, first-run footer and Ctrl+W popup (27.0.5 polish)

Update toast (80x24, overlay above the status bar, nothing reflows, sidebar rows stay):

```
│                       │ │ No items                                         │ │
│ ────────────────────  │ ╰──┌────────────────────────────────────────────────┐
│ ? help · , settings   │    │ ℹ lazyhub 27.1.0 is out · run `lazyhub update` │
╰───────────────────────╰────└────────────────────────────────────────────────┘
 ✦  focus  ·  owner/repo
```

First-run footer (80 columns): `/ search │ j/k move │ Enter open │ q quit (nothing is written)`.

Ctrl+W: no popup and no key effect unless the diff file explorer is open; then the popup sits inside the
frame, above the status bar and footer, titled `Ctrl+W  window`.
