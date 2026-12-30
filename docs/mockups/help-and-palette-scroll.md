# Scrollable help and a complete palette (27.0.5 #3, #8)

Help at 120 columns in the diff: the view's keys first, descriptions use their column, the Global
column is as wide as its longest row, and one row says where you are (it exists only when the list
does not fit):

```text
╭────────────────────────────────────────────────────────────────────────────────────────────╮
│ ⌨  Keyboard Reference — Diff view                                    [Esc/Enter/?/q] close │
│ Diff view                                                         Global (any view)        │
│ ──────────────────────────────────────────────────────────────    ──────────────────────── │
│ t          Jump to a file in the diff                             Ctrl+A   AI assistant    │
│ g v        Mark the file viewed or not viewed on GitHub (priv…    g h      home            │
│ ...                                                                                        │
│ j/k scroll   PgUp/PgDn page   g/G top/bottom                                    1-26 of 36 │
│ ────────────────────────────────────────────────────────────────────────────────────────── │
│ Config: ~/.config/lazyhub/lazyhub.toml       Docs: https://saketh-kowtha.github.io/lazyhub │
╰────────────────────────────────────────────────────────────────────────────────────────────╯
```

At 80x24 it is one column, the Global keys after the view's keys, with a shorter hint line:

```text
│ g c     Post a comment on the cursor line now, or… │
│ j/k scroll   PgUp/PgDn   g/G           12-21 of 49 │
```

Palette: every action with a key in the current view, current view first, window with a position in the rule:

```text
│ ▶ Jump to a file in the diff               t         find file           │
│   Toggle the file tree                     T         tree                │
│ ── 1-10 of 59 ────────────────────────────────                           │
```
