# Settings: open lazyhub.toml at the key (epic #900, T5)

Protocol B mockup. `e` on any row opens `$VISUAL` (else `$EDITOR`, else `vi`) on lazyhub.toml, at the
line of the selected key. lazyhub steps out of the screen while the editor runs, then reads the file
again. Nothing is written by lazyhub, so authority and read-only rows can use it too.

Where the editor lands, in order: the key's own line; the line of its table (`[layout]`, `[[tabs]]`
with that id); the end of the file. The last two say so on the note line under the list.
If the file does not exist yet it is created first, with every default commented out.

## Row not in the file yet (note under the list, after the editor closes)

```
 [layout].sidebar_width
 [layout] not in your file yet; add `sidebar_width = ...`
─────────────────────────────────────────────────────────────────────────────────
 j/k move │ n group │ / search │ e edit file │ Enter change │ r reset │ ? help │ Esc back
```

## After the editor: problems found (replaces the list; Esc closes it)

```
 ⚙ Settings                                                          lazyhub.toml
 2 problems in lazyhub.toml (settings with a problem are ignored)

 ▶ line 14  [layout].sidebar_width = "wide" expected integer
   line 22  unknown key "colour" in [ui]

 Your other settings were reloaded.
─────────────────────────────────────────────────────────────────────────────────
 j/k scroll │ Esc dismiss
```

A file that is not valid TOML is not loaded at all; the settings in use stay as they were:

```
 ⚙ Settings                                                          lazyhub.toml
 lazyhub.toml is not valid TOML. Nothing was reloaded; your previous settings stay in use.

 ▶ line 9  Invalid TOML: unexpected character

 Press e on any row to fix it.
─────────────────────────────────────────────────────────────────────────────────
 j/k scroll │ Esc dismiss
```

## 80 columns

```
 ⚙ Settings                                       lazyhub.toml
 2 problems in lazyhub.toml
 ▶ line 14  [layout].sidebar_width "wide" exp...
   line 22  unknown key "colour" in [ui]
 Your other settings were reloaded.
─────────────────────────────────────────────
 j/k scroll │ Esc dismiss
```

Lists and tables rows (keys, actions, tabs, generated_files) no longer say "edit lazyhub.toml for
now"; their detail line says "Lists and tables: press e to edit lazyhub.toml here."
