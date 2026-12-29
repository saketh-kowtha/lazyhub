# Brand "Hammock" · the TUI header

Logo option A (maintainer-approved). Terminals cannot show images, so the TUI draws a text
form: the mark glyph `o‿o` (two commit dots, the branch sagging between them) and the word
`lazyhub`, with the glyph and "hub" in the theme's success color and "lazy" in the normal
text color. ASCII mode (`[ui].icons = "ascii"`, or `TERM=linux`) uses `o_o`. The mark is the
same width in both. Narrower than 11 columns the glyph goes first, then the word is cut.

Where it shows: the sidebar header (18 columns at 80, 22 at 120) and the first-run and
repository-switch screen title. When the sidebar is hidden (under 80 columns) there is no
brand on the main screen, as before.

## Sidebar header, before and after

### 80 columns (sidebar 18), Unicode

```text
before                after
╭────────────────╮    ╭────────────────╮
│ ⌂ lazyhub      │    │ o‿o lazyhub    │
│ acme/rocket    │    │ acme/rocket    │
│ ────────────── │    │ ────────────── │
```

### 80 columns, ASCII

```text
before                after
+----------------+    +----------------+
| H lazyhub      |    | o_o lazyhub    |
| acme/rocket    |    | acme/rocket    |
| -------------- |    | -------------- |
```

### 120 columns (sidebar 22), Unicode

```text
before                    after
╭──────────────────╮      ╭──────────────────╮
│ ⌂ lazyhub        │      │ o‿o lazyhub      │
│ acme/rocket      │      │ acme/rocket      │
│ ──────────────── │      │ ──────────────── │
```

### 120 columns, ASCII

```text
before                    after
+------------------+      +------------------+
| H lazyhub        |      | o_o lazyhub      |
| acme/rocket      |      | acme/rocket      |
| ---------------- |      | ---------------- |
```

## First-run title (80 columns), Unicode

```text
before
╭──────────────────────────────────────────────────────────────────────────╮
│ lazyhub · first run · octocat                     watch-only · read-only │

after
╭──────────────────────────────────────────────────────────────────────────╮
│ o‿o lazyhub · first run · octocat                 watch-only · read-only │
```

The ASCII form of the first-run title is the same line with `o_o`. At 120 columns the title
is the same; the screen is capped at 100 columns wide.

## Colors

| Part | Token |
|---|---|
| `o‿o` and `hub` | `t.ci.pass` (the theme's success green) |
| `lazy` | `t.ui.fg` |
| the rest of the title (`· first run`) | `t.ui.selected`, unchanged |

## Not changed

Process name, config paths, CLI usage text, JSON output, MCP server name. Those stay
`lazyhub`.
