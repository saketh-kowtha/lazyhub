# AI review: loading, error panel, coverage notice (#900 T2)

Protocol B mockup, written before the code. Plain text, 80 columns (the 120-column panels are the same
rows with more room). Every panel sits under the diff in the overlay slot; the diff body shrinks by the
panel's height and the frame never reaches the last terminal row.

## Loading (keys: Esc cancels)

```text
╭──────────────────────────────────────────────────────────────────────────────╮
│ Reviewing with Codex · 12s · Esc cancel                                      │
╰──────────────────────────────────────────────────────────────────────────────╯
```

Before the provider is chosen (detection runs once per session): `Choosing a reviewer · 0s · Esc cancel`.
Esc aborts the call (the CLI's whole process group is killed), closes the panel and shows the status
line `Review cancelled`.

## Error panel (stays until Esc)

Chosen provider is not ready (`provider-unavailable`), another one is ready:

```text
╭─ Codex is not ready ─────────────────────────────────────────────────────────╮
│ Reason: unavailable: set CODEX_API_KEY or OPENAI_API_KEY (a `codex login`    │
│ ChatGPT session is not shared with the isolated run)                         │
│ Next: Set CODEX_API_KEY, or run `lazyhub ai login enable codex`, or set      │
│ [ai.review].provider = "auto" (ready now: claude-code)                       │
│ Claude Code   ready                                                          │
│ Codex         not logged in                                                  │
│ Gemini CLI    not installed                                                  │
│ Anthropic API disabled                                                       │
│ 1 use Claude Code once · , settings ([ai.review]) · Esc close                │
╰──────────────────────────────────────────────────────────────────────────────╯
```

- Status per provider: `ready`, `not installed`, `not logged in`, `disabled` (from detect).
- `1`..`4` run this one review with that provider. Nothing is written to the config.
- `,` opens settings; look for `[ai.review]`. `Esc` closes. No alternative ready: that key is absent.
- Other codes (`no-provider`, `timeout`, `auth-required`, `malformed-response`, ...) use the same panel
  with their own title and message; the provider list shows only for provider-class errors.

## Result header with the truncation notice

```text
╭──────────────────────────────────────────────────────────────────────────────╮
│ AI Review · Codex                                              [q] close     │
│ Reviewed 16,000 of 48,213 characters (diff too large). The rest was not      │
│ sent; review fewer files or open the PR on GitHub for the remainder.         │
│ <summary>                                                                    │
│ 2 bugs   1 warning                                                           │
│ [Enter] review 3 suggestions one-by-one   [q] close                          │
╰──────────────────────────────────────────────────────────────────────────────╯
```

No notice when nothing was cut.
