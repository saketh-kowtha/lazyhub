# Settings list from the schema (epic #900, T3)

Protocol B mockup. Read-only list in this ticket: every key in `defaultConfig.toml` and the schema has a row,
with its value, where the value comes from, and (when the file changed it) the default. Editing is T4.
Colours are theme tokens only. The six settings people change today stay on top as "Quick settings" until T4.

Source words: `default` (nothing set), `file` (your lazyhub.toml), `env` (an environment variable wins),
`remote` (the `[meta].config_url` file wins). A `file` row whose value differs from the default adds `(default X)`.
API keys never show a value: `set` or `not set`, plus `from $ANTHROPIC_API_KEY` when the environment supplies it.

## 120 columns (sidebar visible, list pane only)

```
 Settings                                                    / search   row 9 of 236
 ▾ Quick settings
   Theme:               lazyhub-dark
   Mouse Support:       Disabled
   AI Code Review:      Enabled
   Active Panes:        focus, prs, issues, branches, actions, notifications
   Page Size:           50
 ▶ AI Provider:         Anthropic (Claude)
 ▾ Layout  [layout]
   Sidebar width        28                      file     (default 24)
   Sidebar              on                      default
 ▾ AI provider  [ai]
   Anthropic API key    set                     env      from $ANTHROPIC_API_KEY
   OpenAI API key       not set                 default
 ▾ Keys  [actions]
   app.help             ?                       default
 ...
 [layout].sidebar_width
 Width of the sidebar in columns.
─────────────────────────────────────────────────────────────────────────────────
 j/k move │ Tab group │ / search │ Enter change (quick settings) │ Esc back │ ? help
```

## 80 columns

```
 Settings                                  row 9 of 236
 ▶ Sidebar width     28            file (default 24)
   Sidebar           on            default
 ▾ AI provider  [ai]
   Anthropic API key set           env
 [layout].sidebar_width
─────────────────────────────────────────────
 j/k move │ Tab group │ / search │ Esc back
```

## Search (`/`)

```
 Settings  /allow█                         4 of 236 settings match
 ▾ Agents  [ipc]
   allow_writes      off           default
 Enter keep filter │ Esc clear
```

Rules: group headers stay when a child matches; the count is always shown ("4 of 236 settings match");
the list windows around the cursor and the footer says "row N of M"; nothing is hidden without a count.
The cursor is marked by `▶` and the row text, so focus is visible without colour.
