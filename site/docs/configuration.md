# Configuration

lazyhub works with no config. Everything here is optional.

## The file

Configuration is TOML at `~/.config/lazyhub/lazyhub.toml`. The file is sparse: it holds only what you chose, and first run writes a comment header, never a copy of the defaults, so upgrades can change default keys and actions. Changes apply on the next launch. Invalid or unknown values are dropped with a warning (see `lazyhub doctor`) and the defaults fill in; a broken file never stops lazyhub from starting.

```
$ mkdir -p ~/.config/lazyhub && $EDITOR ~/.config/lazyhub/lazyhub.toml
```

```
[theme]
name = "catppuccin-mocha"

[defaults]
repo = "owner/name"

[app]
active_panes = ["focus", "prs", "issues"]
default_pane = "focus"

[state]
smartEnter = true     # Enter on a PR row jumps to the failing log, the conflicts, or (in the reviewing scope) Files changed
```

The `[state]` table is owned by lazyhub, which may rewrite it at the end of the file when it remembers a choice (for example a PR filter per repository). Keep hand-written notes elsewhere.

Changing a setting on the settings screen (`,`) rewrites `lazyhub.toml` in place and keeps your comments, blank lines and key order. If the file is a symlink (a dotfiles setup), the app replaces the link with a regular file; edit the target by hand to keep the link.

## Which repository opens

1. `--repo owner/name` (this launch only, never saved)
2. The repository picked in a first-run flow for this launch
3. The repository detected from the current directory (remote URL or `gh repo view`)
4. `[defaults].repo`, with `[defaults].repo_host` the host it was saved under; ignored when `GH_HOST` differs
5. The interactive picker

## Review queue scopes

The review queue (`g` `q`) starts on the repository you launched in, from the current directory or `--repo`. A repository that only came from `[defaults].repo`, the picker or a `owner/repo#123` reference does not narrow it. Without a launch repository it opens on the scope you used last, else your whole account. `s` cycles: this repository, the account, its organisation and each one below, then each repository set.

```
[queue]
orgs = ["acme"]

[queue.sets]
work = ["acme/api", "acme/web"]   # up to 20 owner/name entries per set
```

Set names are 1 to 32 letters, digits, spaces, `.`, `_` or `-`. Invalid entries are dropped with a warning that `lazyhub doctor` shows. Queries only ever run against the host `gh` uses for this launch.

To start on the review queue, set `default_pane = "queue"` under `[app]`. Plain `lazyhub` then opens the queue, and `q` or `Esc` goes to Focus (or the first active pane). A reference such as `owner/repo#123`, `--repo` or switching repository inside lazyhub still opens that repository's pane. The default stays `"focus"`. The queue is read from GitHub at startup: it has no disk cache, so the first screen shows a loading line until the read returns.

## Themes and terminals

The default theme is `lazyhub-dark`. `terminal` is an option: it uses only your terminal's 16 ANSI colours, so it follows your terminal scheme. Set `[theme].name` to one of: `lazyhub-dark`, `lazyhub-light`, `github-dark`, `github-light`, `catppuccin-mocha`, `catppuccin-latte`, `tokyo-night`, `terminal`, `ansi-16`, `aurora-dark`, `aurora-light`. lazyhub has no high-contrast theme. Individual tokens go in `[theme.overrides]`, for example `"accent.primary" = "#ff7eb6"`.

- `[ui].icons` is `auto`, `unicode` or `ascii`. Auto picks ASCII on `TERM=linux` or `dumb`, non-UTF-8 locales and legacy Windows consoles.
- `[ui].no_color = true` or a non-empty `NO_COLOR` drops colour but keeps bold, dim, inverse and underline. There is no `--no-color` flag: lazyhub rejects it as an unknown option. Colour depth follows `COLORTERM` and `TERM`, as detected by the chalk library.
- `[ui].show_hints = false` hides the footer key hints.

## Environment variables

| Variable | Effect |
| --- | --- |
| `GH_HOST` | The GitHub host, for Enterprise Server. Read by `gh` and lazyhub. |
| `GH_TOKEN` | A token for `gh`, for scripts and CI. |
| `NO_COLOR` | Same as `[ui].no_color = true` when non-empty. |
| `LAZYHUB_GH_CONCURRENCY` | Positive integer, default the CPU count clamped to 2–8: how many `gh` processes run at once. Extra calls queue in order. Not a TOML key. |
| `LAZYHUB_PERF` | Set to `1` to record timings to a local file for `lazyhub perf report`. Nothing is sent anywhere. |

## Keys and actions

Key bindings live in `[actions.*]` (keys plus label and description) and `[keymaps.*]`. The shipped defaults are on the [keybindings page](https://lazyhub.dev/docs/keybindings.html). A binding that matches a value lazyhub once shipped is treated as an old frozen copy and ignored so upgrades can change defaults; actions you define yourself are kept.

The `[ipc].allow_writes` setting (default `false`) lets editor integrations write over the IDE socket: reply to and resolve threads, submit reviews, request reviewers, re-run failed jobs and mark notifications read. A remote `config_url` can never set it.

## Defaults

Built from `src/config/defaultConfig.toml` (panes: prs, issues, branches, actions, notifications). Any key you leave out keeps this value.

### `[meta]`

| Key | Default | Notes |
| --- | --- | --- |
| `schema_version` | `"1.0"` | bumped on breaking schema changes. The settings screen rewrites lazyhub.toml in place: a symlinked file becomes a regular file |
| `config_url` | `""` | optional HTTPS URL; remote may set only theme, layout, ui, diff, pane labels/icons |

### `[theme]`

| Key | Default | Notes |
| --- | --- | --- |
| `name` | `"lazyhub-dark"` | lazyhub-dark \| lazyhub-light \| github-dark \| github-light \| catppuccin-mocha \| catppuccin-latte \| tokyo-night \| terminal \| ansi-16 \| aurora-dark \| aurora-light |

### `[defaults]`

| Key | Default | Notes |
| --- | --- | --- |
| `repo` | `""` | owner/name saved by first-run onboarding; used only when no repo is detected from the current directory |
| `repo_host` | `""` | host that repo belongs to; the saved repo is ignored under a different GH_HOST |

### `[app]`

| Key | Default | Notes |
| --- | --- | --- |
| `active_panes` | `["focus", "prs", "issues", "branches", "actions", "notifications"]` | Panes shown, in Tab order. |
| `default_pane` | `"focus"` | Pane opened at startup, or "queue" for the review queue (not with a reference or --repo). |
| `mouse` | `false` | Mouse scrolling (also --mouse). |
| `ai_review_enabled` | `true` | Allow the AI review actions. |

### `[panes.prs]`

| Key | Default | Notes |
| --- | --- | --- |
| `label` | `"Pull Requests"` |  |
| `icon` | `"⎇"` |  |
| `description` | `"Review and manage pull requests"` |  |

### `[panes.issues]`

| Key | Default | Notes |
| --- | --- | --- |
| `label` | `"Issues"` |  |
| `icon` | `"⚑"` |  |
| `description` | `"Triage repository issues"` |  |

### `[panes.branches]`

| Key | Default | Notes |
| --- | --- | --- |
| `label` | `"Branches"` |  |
| `icon` | `"⌥"` |  |
| `description` | `"Inspect and checkout branches"` |  |

### `[panes.actions]`

| Key | Default | Notes |
| --- | --- | --- |
| `label` | `"Actions"` |  |
| `icon` | `"↯"` |  |
| `description` | `"Inspect workflow runs"` |  |

### `[panes.notifications]`

| Key | Default | Notes |
| --- | --- | --- |
| `label` | `"Notifications"` |  |
| `icon` | `"✦"` |  |
| `description` | `"Review GitHub notifications"` |  |

### `[features.prs]`

| Key | Default | Notes |
| --- | --- | --- |
| `default_filter` | `"open"` | State filter of the PR list at launch. |
| `default_scope` | `"mine"` | mine, reviewing or all. The last scope you used is remembered afterwards. |
| `page_size` | `100` | PRs fetched per page. |
| `generated_files` | `[]` |  |

### `[features.issues]`

| Key | Default | Notes |
| --- | --- | --- |
| `default_filter` | `"open"` |  |
| `page_size` | `50` | Issues fetched per page. |
| `refresh_seconds` | `30` |  |

### `[features.actions]`

| Key | Default | Notes |
| --- | --- | --- |
| `page_size` | `30` | Workflow runs fetched per page. |

### `[layout]`

| Key | Default | Notes |
| --- | --- | --- |
| `sidebar_width` | `24` | Columns used by the sidebar. |
| `sidebar` | `true` | Show the sidebar when the terminal is wide enough. |
| `preview_panel` | `true` | Show the PR preview that floats over the list. |
| `preview_width` | `40` | Columns used by the preview. |
| `border_style` | `"round"` | Border glyph set. |
| `compact_footer` | `false` | One-line footer. |

### `[diff]`

| Key | Default | Notes |
| --- | --- | --- |
| `default_view` | `"unified"` | unified or split. |
| `syntax_highlight` | `true` | Highlight code in diffs. |
| `explorer` | `"auto"` | File explorer beside the diff: auto (opens on terminals 100+ columns wide), open or closed. T toggles it. |

### `[editor]`

| Key | Default | Notes |
| --- | --- | --- |
| `command` | `"auto"` | Editor for open-in-editor actions; auto picks one. |
| `custom_command` | `""` | Used when command is set to custom. |

### `[ipc]`

| Key | Default | Notes |
| --- | --- | --- |
| `enabled` | `true` |  |
| `allow_writes` | `false` | true lets editor integrations write over the IDE socket: reply/resolve threads, submit reviews, request reviewers, re-run failed jobs, mark notifications read |

### `[ui]`

| Key | Default | Notes |
| --- | --- | --- |
| `show_hints` | `true` | false hides the footer key hints (same layout as [layout].compact_footer) |
| `no_color` | `false` | also honored when $NO_COLOR is set and non-empty |
| `icons` | `"auto"` | auto \| unicode \| ascii (auto: ASCII on TERM=linux/dumb, non-UTF-8 locales, legacy Windows consoles) |

### `[updates]`

| Key | Default | Notes |
| --- | --- | --- |
| `check` | `true` | false turns the daily check and the notice off |

### `[ai]`

| Key | Default | Notes |
| --- | --- | --- |
| `provider` | `"anthropic"` |  |
| `model` | `""` |  |
| `anthropic_api_key` | `""` |  |
| `openai_api_key` | `""` |  |
| `openai_base_url` | `""` | empty = provider default (OpenAI: api.openai.com, Ollama: localhost:11434) |

### `[ai.openai_compatible]`

| Key | Default | Notes |
| --- | --- | --- |
| `base_url` | `"http://localhost:11434/v1"` |  |
| `api_key` | `""` |  |
| `model` | `"qwen2.5-coder:32b"` |  |
| `timeout_ms` | `60000` |  |

### `[ai.review]`

| Key | Default | Notes |
| --- | --- | --- |
| `provider` | `"auto"` | auto \| claude-code \| codex \| agy \| gemini-cli \| anthropic-api \| openai-compatible |
| `timeout_ms` | `120000` | 10000..300000, one value for every provider |
| `fallback` | `false` | true: if the chosen provider is not ready, try the auto order instead of failing |

### `[ai.login]`

| Key | Default | Notes |
| --- | --- | --- |
| `codex` | `false` |  |
| `gemini_cli` | `false` |  |
| `agy` | `false` |  |

### `[ai.second_opinion]`

| Key | Default | Notes |
| --- | --- | --- |
| `enabled` | `true` |  |

### `[ai.second_opinion.map]`

| Key | Default | Notes |
| --- | --- | --- |
| `copilot` | `"anthropic-api"` |  |
| `claude` | `"codex"` |  |
| `codex` | `"anthropic-api"` |  |
| `gemini` | `"anthropic-api"` |  |

### `[ai.budget]`

| Key | Default | Notes |
| --- | --- | --- |
| `monthly_usd_cap` | `0` | 0 = unlimited |
| `per_call_usd_cap` | `0` | 0 = unlimited |
| `on_cap_exceeded` | `"warn"` | warn \| block |

### `[agent]`

| Key | Default | Notes |
| --- | --- | --- |
| `auto_spawn_daemon` | `true` |  |
| `mcp_auto_register` | `false` |  |
| `default_scope` | `"read-only"` |  |
| `require_confirm` | `false` |  |
| `audit_log_path` | `"~/.config/lazyhub/audit.log"` |  |

## Full reference

The repository's [CONFIG_REFERENCE.md](https://github.com/saketh-kowtha/lazyhub/blob/main/docs/CONFIG_REFERENCE.md) covers the remaining tables (AI providers, agent scope, state) and setup behaviour in more detail.

---

Canonical page: https://lazyhub.dev/docs/configuration.html
