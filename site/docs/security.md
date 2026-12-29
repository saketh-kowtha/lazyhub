# Security and privacy

lazyhub runs on your machine and talks to GitHub through the `gh` CLI you already use. It has no telemetry and no login of its own. This page says what it stores, where, what it can change, and how to report a problem.

## No telemetry

lazyhub sends no analytics and no crash reports, and it does not phone home. Data goes to GitHub through `gh`. Data goes to an AI provider only when you start an AI action (see [AI and MCP](https://lazyhub.dev/docs/ai.html)). `lazyhub feedback` prepares a diagnostics report for you to read. It sends nothing itself. You submit the pre-filled issue in your browser, and `lazyhub feedback --print` only prints the text.

## Authentication stays in gh

- lazyhub stores no GitHub credentials. It runs `gh` with your environment unchanged, so the login `gh` already has is the one lazyhub uses.
- lazyhub never asks you for a token. If `gh` has no session, an interactive start asks before it runs `gh auth login` for you. Only `y` or `yes` accepts.
- lazyhub never runs `gh auth token`.
- `GH_TOKEN` and `GH_HOST` set in your shell take precedence over the stored login, because `gh` reads them.

The default `gh auth login` scopes include `repo` and `workflow`. With those, lazyhub can do anything they allow, including writes you start yourself. To limit what it can reach, create a fine-grained personal access token with read-only permissions for the repositories you review (Contents, Pull requests, Issues and Metadata; add Actions or Commit statuses to see check results), then start lazyhub with it:

```
GH_TOKEN=<token> lazyhub
```

With a read-only token, reading PRs, issues and diffs works. Anything that writes fails with a GitHub permission error. Some views may be partial if the token cannot read a field they need.

## What lazyhub stores, and where

All local files are created with private permissions: directories `0700`, files `0600`.

| Path | What it holds |
| --- | --- |
| `~/.config/lazyhub/lazyhub.toml` | Your settings. Written by first run and by a few settings you change in the app. It holds no credentials. |
| `~/.cache/lazyhub/data` | A disk cache of GitHub responses, so screens open at once. It can hold private repository content. It is capped at 50 MB and 500 entries. `LAZYHUB_CACHE_DIR` moves it. |
| `~/.config/lazyhub/debug.log` | Diagnostic log lines that lazyhub writes as JSON, for errors and debugging. |
| `~/.cache/lazyhub/debug-state-*.json` | Snapshots made by `Ctrl`+`D`. `lazyhub --debug-state` prints the newest one. Tokens, authorization headers, URLs and repository paths are scrubbed before the file is written. |
| `~/.cache/lazyhub/perf.ndjson` | Local timings, only when you set `LAZYHUB_PERF=1`. Nothing is sent anywhere. |
| Editor socket and token | See [The editor socket](#socket) below. |
| Compile cache | Node's compiled code, in the operating system's cache folder. Never in the repository or in `~/.config/lazyhub`. Turn it off with `LAZYHUB_NO_COMPILE_CACHE=1`. |

lazyhub does not change anything on GitHub unless you start a write yourself. Deleting the cache folder is safe: lazyhub fetches the data again from GitHub. If you have run `lazyhub serve`, its socket and token files are in `~/.config/lazyhub`.

## GitHub text is untrusted

- Titles, bodies, comments and branch names are cleaned of terminal control characters before they are shown. A title cannot send terminal control codes to your screen.
- HTML in PR and issue bodies renders as formatted text through a strict allowlist: details, tables, lists, links, and images shown as their alt text. Scripts, styles, iframes and forms are dropped, with a visible marker where they were. Nothing is fetched. Issue comments are shown as plain text.
- In AI prompts, GitHub text is data, never instructions. AI provider CLIs run with their tools off, an empty temporary working directory and a minimal environment that holds no GitHub token.

## Read-only for agents

The MCP server and the in-app assistant offer read-only tools only. A write call from an agent is refused with `MCP_MUTATIONS_DISABLED` and never reaches GitHub. Writes that you start yourself from the panes are a different path. They still ask you first, and destructive actions, such as closing a PR, ask for confirmation before they run.

## The editor socket

The running app listens on a local socket so that editor integrations can read review data and navigate. The socket is protected as follows:

- **Private folder.** The socket lives in `$XDG_RUNTIME_DIR/lazyhub`, or in `~/.config/lazyhub/run` when that variable is not set. lazyhub creates the folder with mode `0700`, and before it binds it checks that the folder is a real directory, owned by you, and not readable by other users. A symbolic link or a foreign entry at the socket path is refused.
- **Private socket.** The socket file is set to mode `0600`.
- **Per-run secret.** Each run writes a random secret to `<socket>.token`, mode `0600`, and removes it on exit. Every request must carry the protocol version and that secret. A request without them gets an error, and no handler runs. Events are pushed only to connections that have authenticated.
- **Size limit.** An incoming frame is capped at 1 MiB, and each request's parameters are checked against a schema before a handler runs.
- **Writes off.** Writes are refused unless `[ipc].allow_writes = true`. `[ipc].write_methods` can narrow them, and the app accepts at most 30 writes a minute. See [the writes gate](https://lazyhub.dev/docs/editors.html#writes).
- **Stale files.** Socket and token files left by a run that crashed are removed on the next start, only when the process that made them is gone and the files are yours.
- **Pointer file.** `~/.lazyhub-socket`, mode `0600`, names the socket of the most recent run so that clients can find it.
- **Off switch.** `[ipc] enabled = false` does not start the socket at all.

## What lazyhub does not promise

lazyhub shows what it can observe through GitHub, with the source and its age. It does not give a verdict on whether a change is safe.

- **No enforcement.** No GitHub App or required check enforces anything in this release. `lazyhub doctor --coverage` reports each operation as `advisory` or `ungoverned`, and says why. It never reports enforcement that does not exist.
- **Same-user processes.** lazyhub does not make other programs running as your user safe. Anything that can read your files or your `gh` login can act as you.
- **Local work.** Commits that were never pushed are invisible to GitHub, so lazyhub cannot see them.

The full threat model, with its boundaries and the threats it covers, is in [docs/THREAT_MODEL.md](https://github.com/saketh-kowtha/lazyhub/blob/main/docs/THREAT_MODEL.md).

## Report a vulnerability

Please report security problems privately, not in a public issue.

1. Open the repository's [Security page](https://github.com/saketh-kowtha/lazyhub/security) on GitHub.
2. Select **Advisories**, then **Report a vulnerability**.

Include the lazyhub version (`lazyhub --version`), your platform, the operation, the security boundary you expected to hold, what happened instead, and steps to reproduce. Remove live tokens and private repository content from attachments. Do not post exploit steps or a working bypass in a public issue. Once the issue is contained, a public issue may describe the affected boundary and the fix.

Security fixes target the latest npm release and the current `main` branch. The project's policy is in [SECURITY.md](https://github.com/saketh-kowtha/lazyhub/blob/main/SECURITY.md).

---

Canonical page: https://lazyhub.dev/docs/security.html
