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

---

# Inline edit, validation and reset (epic #900, T4)

The "Quick settings" block is gone: theme, mouse, AI review, active panes, page size and the AI provider
are edited through their normal rows. Every edit goes through the comment-preserving writer; the file's
comments, blank lines and key order stay as they were. After a write the config reloads and the row shows
the new value and `file` as its source.

Keys: `Enter` changes the selected row (a yes/no row flips; `Space` flips it too), `r` resets it to the
default (removes the key from the file, with a confirm), `e` (T5) will open the file. Rows that cannot be
edited here say why in the line under the list when selected.

## Yes/no row (80 columns): Enter or Space flips it, nothing else to confirm

```
 ⚙ Settings                                row 14 of 331
   Setting         Value        Source
 ▾ Layout (6)  [layout]
   Sidebar width   28           file
 ▶ Sidebar         off          file
   Preview panel   on           default
──────────────────────────────────────────────
 [layout].sidebar
 Show the sidebar on wide terminals.
```

## Choice row (80 columns): Enter opens a picker; Enter chooses, Esc cancels

```
 ╭ Review provider  [ai.review].provider ─────╮
 │   auto                                     │
 │ ▶ claude-code                              │
 │   codex                                    │
 │   agy                                      │
 │   gemini-cli                  (current)    │
 │   anthropic-api                            │
 │   openai-compatible            (default)   │
 │ j/k move │ Enter choose │ Esc cancel       │
 ╰────────────────────────────────────────────╯
```

The picker lists the schema's allowed values. Long lists window around the cursor with "n more".

## Number row with an invalid value (80 columns): the error sits under the row, Enter refuses

```
 ▾ AI review (3)  [ai.review]
   Provider        auto         default
 ▶ Timeout ms      > 5000█
                   ✗ must be between 10000 and 300000
   Fallback        off          default
──────────────────────────────────────────────
 Enter save (disabled while invalid) │ Esc cancel
```

Typing a valid value removes the error line; `Enter` then saves. Invalid text is never written.

## Reset (80 columns): in-place confirm

```
 ▶ Sidebar width   28           file (default 24)
──────────────────────────────────────────────
 Reset [layout].sidebar_width to 24?
 y reset │ n cancel
```

Reset removes the key from the file (comments around it stay); the row's source becomes `default`.
On a row that is already `default`, `r` says "already at the default".

## Read-only rows say why (the line under the list, 120 columns)

```
 ▶ Anthropic API key   set          env      from $ANTHROPIC_API_KEY
──────────────────────────────────────────────────────────────────────
 [ai.anthropic_api_key]  from $ANTHROPIC_API_KEY
 Read-only: API keys show set or not set only. Set one in the environment or in lazyhub.toml.
```

```
 ▶ IDE socket writes   off          default
 Read-only: this grants write authority to an IDE, so it is changed in lazyhub.toml only (T8).
```

Other read-only reasons: `[agent]`, `[scopes]`, `[daemon]`, `[ipc]` ("grants authority; edit lazyhub.toml"),
`[meta].config_url` ("changes which remote config is trusted"), `[defaults].repo` ("set by onboarding"),
`[ai.login]` ("consent is given with `lazyhub ai login`"), a value supplied by an environment variable or
remote config ("set by $LAZYHUB_AI_PROVIDER; change the variable"), and lists or tables (keys, actions,
tabs, panes: "edit in lazyhub.toml; open in $EDITOR comes next").

Focus is visible without colour: `▶` marks the row, the editing row shows `>` and a cursor block.
