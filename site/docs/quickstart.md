# Quickstart

This page covers the first run, sign-in, how to start lazyhub in and out of a repository, how to open one pull request or issue, and five keys to try first. Install lazyhub first, see [Install](https://lazyhub.dev/docs/install.html).

## First run

1. Go to a clone of a GitHub repository and run `lazyhub`.
2. If there is no config file yet, a short picker opens. The repository of the current directory is listed first and selected. Press `Enter` to open it. You can also search your repositories, or type `owner/name`.
3. Picking a repository writes `~/.config/lazyhub/lazyhub.toml` with that repository. Cancelling writes nothing. The picker only reads through `gh`. It changes nothing on GitHub.
4. You land on **Focus**: PRs waiting for your review, your open PRs and issues assigned to you.

Later launches skip the picker. Run `lazyhub --onboarding` to see it again. This cannot be combined with `--repo`.

## Sign in with gh

lazyhub has no login of its own. It uses the account that `gh` is signed in to.

```
gh auth login
gh auth status
```

- If there is no session, an interactive launch asks before it runs `gh auth login` for you. Only `y` or `yes` accepts. Anything else prints the command and exits.
- If `GITHUB_TOKEN` is set, lazyhub first tries to sign `gh` in with that token. The token is passed on stdin.
- On the very first run, the picker shows that you are not signed in and the command to run. It changes nothing.
- With several accounts, switch with `gh auth switch`. lazyhub follows the active account.
- In scripts and CI, set `GH_TOKEN` instead.
- If an organization has not authorized your token for SAML SSO, lazyhub says so and prints `gh auth refresh -h github.com`.

## Start in or out of a repository

| Command | What it does |
| --- | --- |
| `lazyhub` | Opens the repository of the current directory, from its git remote. Outside a repository, it uses the repository saved by first-run setup. If there is none, it shows the picker. |
| `lazyhub --repo owner/name` | Opens that repository for this launch only. It is not saved, and it wins over the directory's remote. |
| `lazyhub owner/repo#123` | Opens one pull request or issue directly. See below. |
| `lazyhub --onboarding` | Runs the first-run setup again. |
| `lazyhub --mouse` | Turns on mouse scrolling. |

To switch repositories without restarting, press `:` and run **Switch repository**.

At startup, lazyhub picks the repository in this order: `--repo`, the repository picked in a first-run flow, the repository of the current directory, the saved `[defaults].repo`, and then the picker. A saved repository is only a fallback. Remotes on GitLab, Bitbucket and other non-GitHub hosts are ignored. If a clone has only a non-origin remote, such as `upstream`, lazyhub uses it.

## Open one pull request or issue

```
lazyhub owner/repo#123
lazyhub '#123'
lazyhub 123
lazyhub https://github.com/owner/repo/pull/123
```

The forms `'#123'` and `123` mean an item in the repository of the current directory. A full URL works too, including URLs on your configured GitHub Enterprise host. A pull request opens in its detail view in the Pull Requests pane, and an issue opens in its detail view in the Issues pane. They are the same views you reach from the lists, with the same keys. A pull request opened this way can be approved, sent back with changes requested, or merged, and each of those asks you to confirm first. Esc goes back to the list.

## Choose the start view

By default, lazyhub starts on Focus. To start on the review queue instead, set `default_pane` under `[app]` in `~/.config/lazyhub/lazyhub.toml`:

```
[app]
default_pane = "queue"
```

With `"queue"`, a plain `lazyhub` opens the review queue. Pressing `q` or `Esc` leaves the queue for Focus (or the first active pane when Focus is not active). To return to the queue, press `g` then `q`. A reference such as `owner/repo#123`, or `--repo`, still opens that item or repository. You can always reach Focus with `g` then `h`.

## Five things to try in the first five minutes

| Key | Where | What it does |
| --- | --- | --- |
| `g` then `q` | Anywhere | Opens the review queue. Each row says why that PR needs you. Start with **Start here**. |
| `Enter` | On a queue row | Opens the review evidence for that PR: facts, their sources, how fresh they are, and what is unknown. See [Review journey](https://lazyhub.dev/docs/review.html). |
| `f` | In a PR | Shows why CI is red: the failing check, a log excerpt, and the changed lines that likely caused it. |
| `V` | In a PR | Checks the claims in the PR description, such as "adds tests", against the diff. |
| `?` | Any view | Shows the keys for the current view. Press `q` or `Esc` to go back. |

The full list of keys is on the [Keybindings](https://lazyhub.dev/docs/keybindings.html) page. The views are described on the [Views](https://lazyhub.dev/docs/views.html) page.

## Where next

- [Views](https://lazyhub.dev/docs/views.html): what each screen shows and how to open it.
- [Review journey](https://lazyhub.dev/docs/review.html): from the queue to a comment or a review.
- [Keybindings](https://lazyhub.dev/docs/keybindings.html): every key, by view.
- [CLI reference](https://lazyhub.dev/docs/cli.html): every command and flag, including the read-only commands for scripts.

---

Canonical page: https://lazyhub.dev/docs/quickstart.html
