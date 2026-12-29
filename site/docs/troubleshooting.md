# Troubleshooting

Start with `lazyhub doctor`. It checks your config file, the `gh` CLI and your sign-in, and it changes nothing. Then find your symptom below, or read the FAQ at the end.

## Start with lazyhub doctor

```
lazyhub doctor              # config file, gh installed, gh sign-in (the default)
lazyhub doctor --coverage   # what lazyhub can observe per operation, from GitHub through gh
lazyhub doctor --ai         # which AI providers are ready
lazyhub doctor --json       # the same report as JSON; pick one report per call
```

Each check prints a mark and a line. A failed line usually says what to do next. `--coverage` accepts `--repo owner/name` when you are not in a clone. Exit codes: `0` when the checks pass, `1` when a check fails or the report cannot be made, and `2` for invalid arguments.

A broken config file never stops lazyhub from starting. Invalid or unknown values are dropped with a warning, which `doctor` lists, and the defaults fill in.

## Common problems

### gh is not signed in

**Symptom:** `doctor` reports `You are not signed in to GitHub`, or an interactive start asks whether it should run `gh auth login`.

**Fix:** run `gh auth login`, then `gh auth status` to confirm. lazyhub never asks you for a token. If `GH_TOKEN` is set in your shell, `gh` uses it instead of the stored login, so unset it or make sure it is the token you want.

### gh is not installed

**Symptom:** `doctor` reports that `gh` is not installed. lazyhub needs it to read anything from GitHub.

**Fix:** install the [GitHub CLI](https://github.com/cli/cli), open a new terminal, then sign in with `gh auth login`.

### GitHub Enterprise Server

**Symptom:** lazyhub opens the wrong host, or reports that the saved repository is ignored.

**Fix:** sign in to your host with `gh auth login --hostname your.host`. lazyhub takes the host from the repository's remote. To set it for one launch, run `GH_HOST=your.host lazyhub --repo owner/name`. A saved `[defaults].repo` is ignored when `GH_HOST` names a different host from the one it was saved under. PR and issue links on your configured host are accepted.

An older Enterprise Server can lack a field that lazyhub asks for. The affected data then shows as `unknown`, or as a lower bound such as `2+/150`. It is never dropped silently.

### lazyhub: command not found after install

**Fix:** open a new terminal, or run `hash -r` in the current one. Then check that the folder npm installs global commands into is on your PATH. Run `npm prefix -g` and add its `bin` folder to your PATH.

lazyhub needs Node.js 20 or newer. An older Node prints a message that names the version it found and exits.

### It exits with "the interactive UI needs a terminal"

**Cause:** lazyhub's screen needs a terminal on both input and output. A pipe, a redirect, CI or cron has neither, so lazyhub prints that message and exits with status 1.

**Fix:** run `lazyhub` directly in a terminal. For scripts, use `lazyhub status`, `lazyhub doctor --json` or `lazyhub --mcp`.

### The screen looks wrong

- **Boxes or question marks instead of icons.** Set `[ui].icons = "ascii"`. The default, `"auto"`, already switches to ASCII on `TERM=linux` or `dumb`, in non-UTF-8 locales, and on legacy Windows consoles.
- **Colours are wrong, or you want none.** Set `[ui].no_color = true`, or set a non-empty `NO_COLOR`. Colour depth follows `COLORTERM` and `TERM`, so check those first.
- **Flicker or tearing.** lazyhub writes each frame as one update in terminals that support it. Set `LAZYHUB_SYNC_OUTPUT=0` to turn that off, or `LAZYHUB_SYNC_OUTPUT=1` to turn it on in a terminal that lazyhub does not list.
- **Footer hints take space.** Set `[ui].show_hints = false`, or `compact_footer = true` under `[layout]`.

### A list or PR looks out of date

Lists show what was cached first, then refresh from GitHub. Press `r` in a list, or `r` in the evidence view, to read it again. The review queue has no disk cache, so its first screen waits for GitHub.

### A list says "1000 of 5000"

GitHub search returns at most 1,000 results for one query. lazyhub shows the total and says the list is capped, so nothing is hidden silently. Narrow the filter, or use the review queue to reach the rest.

### Config warnings after an edit

**Fix:** run `lazyhub doctor --config`. It lists each invalid or unknown key. A key that is not understood is ignored, and the default is used for it.

### An action is refused

- **Writes from an editor are refused.** Editor writes need `[ipc].allow_writes = true`. See [the writes gate](https://lazyhub.dev/docs/editors.html#writes).
- **A review submit is refused as stale.** The PR head moved after your draft started. Discard the draft and add your comments again on the new head.
- **GitHub refuses the write.** Your token or login lacks permission for it. `gh auth status` shows which scopes you have.

### Opening a file in an editor does nothing

**Fix:** set `[editor].command` to the editor you use, or to `"custom"` with a `custom_command` that takes `{file}` and `{line}`. See [Open files in your editor](https://lazyhub.dev/docs/editors.html#editor).

### The Neovim plugin is not working

**Fix:** run `:checkhealth lazyhub`. It names the problem. The usual causes are:

- Neovim older than 0.10, which is not supported.
- The `lazyhub` binary is not on the PATH Neovim sees. Install it with `npm install -g lazyhub`, or set `cmd` in the plugin's options.
- A socket or token file was ignored. Health gives the reason: the file is not yours, is a symbolic link, or its token is not mode `0600`. Fix the ownership or mode, and restart lazyhub.
- The running app does not answer. Open lazyhub (`:LazyHub`), then check again.

The plugin is set up by its manager. The [install snippets](https://lazyhub.dev/docs/editors.html#install) show each one, and they must load the folder `integrations/nvim`.

### AI says no provider is available

**Fix:** run `lazyhub ai status`. It shows each provider and the reason it is unavailable, such as a missing key or a CLI that is not installed. Set the key the reason names, or `claude setup-token` for Claude Code. See [AI and MCP](https://lazyhub.dev/docs/ai.html#providers).

## Get debug state

- `lazyhub --debug-state` prints the newest state snapshot as JSON. If there is none, it writes one first. It holds the version, Node and platform, the terminal size, the active view and filters, the keyboard focus, and the recent `gh` calls. Tokens, authorization headers, URLs and repository paths are scrubbed.
- `Ctrl`+`D` in the app writes a new snapshot to `~/.cache/lazyhub`.
- Set `LAZYHUB_DEBUG=1` to keep the errors that lazyhub absorbs, with where they happened, in the snapshot.
- Diagnostic lines are appended to `~/.config/lazyhub/debug.log`.
- `LAZYHUB_PERF=1` records timings; `lazyhub perf report` summarises them. `LAZYHUB_DEBUG_AI=1` prints one line per AI call.

Read a snapshot before you share it. Scrubbing removes the usual secrets, but it is not a guarantee.

## Report a bug

Run `lazyhub feedback`. It builds a redacted report with your config check, the version and the platform, and it prints exactly what it would send. In a terminal it then asks before it opens a pre-filled new issue in your browser. You read the text there and submit it yourself. lazyhub sends nothing itself.

- `lazyhub feedback --print` prints the report only. Use it to paste the text into an issue by hand.
- Your GitHub Enterprise host is hidden by default. Add `--include-host` to keep it in the report.
- In the issue, say what you did, what you expected and what happened instead. Attach a debug snapshot if it helps, after you have read it.

Report security problems privately, not in an issue. See [Report a vulnerability](https://lazyhub.dev/docs/security.html#report).

## FAQ

### Do I need an AI provider?

No. The review journey (the queue, evidence, why CI is red, the claims check, the collision radar and the review story) works without one. AI is only used when you start an AI action. See [AI and MCP](https://lazyhub.dev/docs/ai.html).

### Do I need to create a GitHub token?

No. lazyhub uses your `gh` sign-in and never asks you for a token. To limit what it can reach, you can start it with a read-only token of your own. See [Authentication stays in gh](https://lazyhub.dev/docs/security.html#auth).

### Can lazyhub change things on GitHub?

Only when you start a write yourself, such as approving, commenting or merging from the panes. Destructive actions ask for confirmation first. The MCP server and the in-app assistant are read-only, and they cannot write.

### Does lazyhub send usage data?

No. There is no telemetry, no analytics and no crash reporting. Data goes to GitHub through `gh`, and to an AI provider only when you use AI. See [No telemetry](https://lazyhub.dev/docs/security.html#telemetry).

### Does lazyhub tell me whether a PR is safe?

No. It shows facts with their sources, how fresh they are, and what is unknown. It does not give a verdict. Anything GitHub did not return is marked `unknown`, not guessed.

### Can I change the keys?

Yes. Override any key under `[keymaps.*]` or `[actions.*]` in your config. The defaults are in [Keybindings](https://lazyhub.dev/docs/keybindings.html), and `?` shows the keys for the view you are in.

### Is lazyhub stable?

It is in its Review Alpha stage. Keys, views and config can still change between releases. Check the version you run with `lazyhub --version` against the changelog on the [releases page](https://github.com/saketh-kowtha/lazyhub/releases).

### Where is my configuration?

In `~/.config/lazyhub/lazyhub.toml`. It is created when first-run setup completes and holds only what you chose. Run `lazyhub --onboarding` to go through first-run setup again. See [Configuration](https://lazyhub.dev/docs/configuration.html).

### Does it work with GitHub Enterprise Server?

Yes. It uses the host from your `gh` login and the repository's remote, or `GH_HOST`. See [GitHub Enterprise Server](#ghes) above.

### Why does my unpushed work not show up?

lazyhub reads what GitHub shows. A commit or branch that was never pushed is invisible to GitHub, so lazyhub cannot see it either.

### Does it work in Vim as well as Neovim?

Partly. Vim 8.2 and Vim 9 get a small shim with `:LazyHub`, `:LazyHubPR`, `:LazyHubBlame` and `:LazyHubQf {checks|why-red}`. The other commands need Neovim 0.10 or newer. See [Vim 8.2 and Vim 9](https://lazyhub.dev/docs/editors.html#vim).

### Why is the first screen slow on a huge repository?

The first screen waits for GitHub, so it is as fast as your network allows. Lists are paged rather than loaded at once, and the cache makes a revisit quicker.

The numbers behind this are on the Performance page. The budgets and the measured numbers are on the [Performance](https://lazyhub.dev/docs/performance.html) page.

### Where does lazyhub keep its data?

Settings in `~/.config/lazyhub`, and a disk cache of GitHub responses in `~/.cache/lazyhub/data`. Deleting the cache is safe, because lazyhub reads GitHub again. The full list is in [What lazyhub stores, and where](https://lazyhub.dev/docs/security.html#stored).

---

Canonical page: https://lazyhub.dev/docs/troubleshooting.html
