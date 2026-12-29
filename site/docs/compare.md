# lazyhub vs other tools

tuicr reviews a diff. lazyhub runs your review workload: what to review, why CI is red, what conflicts, and the diff, for you and your agent.

These are good tools, and several of them are better than lazyhub at the job they were made for. Many people will use lazyhub next to them. Each row below starts with what the tool does best and when to pick it, then says what lazyhub adds. Descriptions come from each project's own README.

## When this was checked

Checked on 2026-12-29 against lazyhub 27.0.3 and the current public README of each project. Tools change quickly. If a row is out of date, please [open an issue](https://github.com/saketh-kowtha/lazyhub/issues) and it will be fixed.

## Side by side

| Tool | Best at | Pick it over lazyhub when | What lazyhub adds |
| --- | --- | --- | --- |
| [tuicr](https://github.com/agavra/tuicr) | Reviewing any diff like a pull request, in the terminal, with vim keys. It reads uncommitted changes, commit ranges and pull requests, keeps reviewed marks between sessions, takes line, file and review comments, and copies them as markdown for an agent. It can submit to GitHub, GitLab, Gitea, Bitbucket Cloud, Azure DevOps and Gerrit, and works with git, jj and Mercurial. | You want to review local or uncommitted changes, including what an agent just wrote, or you work on a forge other than GitHub. | A queue of the PRs that wait on you, each with the reason, and read-only views for why CI is red, the claims in the description, collisions with other open PRs and the review story. The same results are available to an agent. |
| [hunk](https://github.com/modem-dev/hunk) | A review-first terminal diff viewer for working-tree changes, commits, stashes and patches, with split and unified layouts, a file sidebar, a browser mode, and inline notes from an agent that you reveal with a key. It also reads GitHub PRs and works with jj and Sapling. | You review local changes and want agent annotations shown next to the code. | The workload around the diff: which PR to open next and why, CI evidence, claims and collisions, plus the rest of the GitHub workflow in one app. |
| [lumen](https://github.com/jnsahaj/lumen) | A side-by-side diff viewer with syntax highlighting for diffs, commits, branch ranges and GitHub PRs, with annotations, viewed marks that sync with GitHub, and stacked-commit review. It also drafts commit messages and explains changes through an AI provider you configure. | You want AI commit messages, explanations of a change, or a diff viewer that also covers your local work. | The queue and evidence around the PR, and AI that stays optional and off until you start an action. See [AI and MCP](https://lazyhub.dev/docs/ai.html). |
| [gh-dash](https://github.com/dlvhdr/gh-dash) | A configurable dashboard of pull requests and issues. You define sections, per repository if you like, with vim-style keys you can override and custom actions for your own workflow. It is a mature, widely used project. | You want a dashboard you shape yourself with YAML sections and your own actions. | A ranking by what needs you, with the reason on each row, and the read-only evidence views, a Neovim plugin, and a read-only MCP server and `--json` commands. |
| [`gh`](https://github.com/cli/cli) | GitHub's official command line tool: pull requests, issues and the rest of GitHub from the terminal, on GitHub.com and supported GitHub Enterprise Server versions. lazyhub itself runs on `gh`. | You are scripting, or you need any GitHub operation, including ones lazyhub does not cover. It is GitHub's own tool. | An interactive, paged view over what `gh` reaches: a review queue, a diff reader, why-red, claims and collisions. lazyhub uses your `gh` login and stores no credentials. |
| [lazygit](https://github.com/jesseduffield/lazygit) | A terminal UI for git itself: staging by hunk or line, interactive rebase, cherry-pick, bisect, worktrees and undo through the reflog. It is very widely used and long established. | You are working on commits and branches in your clone. lazygit is for local git, and lazyhub does not try to replace it. | The GitHub side: the pull requests, checks and reviews that wait on you. The two work well together. |

## What lazyhub is for

lazyhub is a keyboard-driven view of the review work that lands on you, and it works on GitHub only.

- **A review queue with reasons.** Each row says why the PR needs you. See [the review queue](https://lazyhub.dev/docs/review.html#queue).
- **Evidence you can check.** Why CI is red, the claims in the description checked against the diff, other open PRs that touch the same files, and a review story. Each shows its source and how fresh it is. See [Views](https://lazyhub.dev/docs/views.html).
- **For you and your agent.** `lazyhub --mcp` serves read-only tools over MCP, and the review commands print the same results as JSON with `--json`. See [MCP server](https://lazyhub.dev/docs/ai.html#mcp) and [CLI](https://lazyhub.dev/docs/cli.html).
- **The wider GitHub workflow.** Pull requests, issues, branches, Actions runs and notifications in one app, and a Neovim plugin. See [Editors](https://lazyhub.dev/docs/editors.html).
- **Large repositories.** Lists, diffs and threads are paged and windowed, with budgets checked in CI. See [Performance](https://lazyhub.dev/docs/performance.html).
- **GitHub Enterprise Server and privacy.** It works with your configured Enterprise host, sends no telemetry, and has no account of its own. See [Security and privacy](https://lazyhub.dev/docs/security.html).

## Where the others are ahead

- **Depth of diff review.** tuicr, hunk and lumen are built around the diff. tuicr and lumen keep viewed or reviewed marks and take annotations or comments on local changes, and both can hand them to an agent. lazyhub is adding review mode ([#769](https://github.com/saketh-kowtha/lazyhub/issues/769)) to close part of that gap, and until it ships, treat those tools as the stronger diff readers.
- **Local and uncommitted changes.** lazyhub sees only what GitHub shows. It cannot review work that was never pushed, and it does not aim to. Use tuicr, hunk or lumen for that.
- **Maturity.** lazygit, gh-dash and `gh` are long established, with large user bases. lazyhub is in its Review Alpha stage, and its keys, views and config may still change between releases.
- **Other forges.** lazyhub is GitHub only. tuicr lists several other forges.

## Agents

lazyhub gives an agent read-only access: the MCP server and the `--json` commands return the queue, evidence, why-red, claims, collisions and story as versioned JSON. A write call from an agent is refused. This page makes no speed or cost claims about agents.

## Sources

The tool descriptions above come from these pages, read on 2026-12-29: [tuicr](https://github.com/agavra/tuicr), [hunk](https://github.com/modem-dev/hunk), [lumen](https://github.com/jnsahaj/lumen), [gh-dash](https://github.com/dlvhdr/gh-dash), [gh](https://github.com/cli/cli) and [lazygit](https://github.com/jesseduffield/lazygit).

---

Canonical page: https://lazyhub.dev/docs/compare.html
