# Views

lazyhub has one screen per kind of work. Each section below says what a view shows, how to open it, and the keys you will use most. The full key list for each view is on the [Keybindings](https://lazyhub.dev/docs/keybindings.html) page.

Press `?` in any view for the keys that apply to it. Press `q` or `Esc` to go back. `Esc` never quits.

## Focus

The start view. It shows PRs waiting for your review, your open PRs and issues assigned to you. Focus can also hold custom tabs that you declare in your config.

**Open:** `g` then `h`. lazyhub starts here unless `default_pane` names another pane or is set to `"queue"`.

**Useful keys:** `j`/`k` move, `Enter` opens the selected item, `r` refreshes. See [Focus keys](https://lazyhub.dev/docs/keybindings.html#focus).

## PR list

Lists pull requests in the current repository. The scope (mine, reviewing or all) and the state filter (open, closed or merged) are remembered. Lists page through what GitHub returns. When GitHub's search cap applies, the header says so, for example `1000 of 5000`.

**Open:** `g` then `p`.

**Useful keys:** `Enter` opens the PR detail, `d` the diff, `s` changes the scope, `f` changes the state filter, `p` previews. `n` starts a new PR. See [PR list keys](https://lazyhub.dev/docs/keybindings.html#pr-list).

## PR detail

One PR, in full: the conversation, commits, checks and files changed. Write actions live here: approve, request changes and merge. Each opens a dialog that you submit or confirm before anything is sent. Comments are in the comments view, opened with `v`.

**Open:** `Enter` on a row in the PR list. Smart Enter can open a failed log or the diff instead. See [Configuration](https://lazyhub.dev/docs/configuration.html).

**Useful keys:** `e` evidence, `f` why CI is red, `V` claims, `K` collisions, `s` story, `c` checks, `d` diff, `v` comments. See [PR detail keys](https://lazyhub.dev/docs/keybindings.html#pr-detail).

## Diff

The changed files of a PR. Files load one at a time, so large diffs stay usable. You can switch between unified and split views, and show a file tree, which opens by default on terminals 100 columns wide or more (`[diff] explorer`). Comment threads show inline. The diff opens read-only from the evidence view too, with the evidence beside it.

**Open:** `d` in a PR, or `d` in the evidence view.

**Useful keys:** `]` and `[` move between files, `w` switches split and unified, `T` shows the file tree, `t` jumps to a file, `{` and `}` move between threads, `c` adds an inline comment, `E` opens it in your editor ($EDITOR). See [Diff keys](https://lazyhub.dev/docs/keybindings.html#diff).

## Comments

The review threads and the conversation comments of a PR. Replying and editing open a form that you submit. Deleting asks you to confirm. Resolving a thread takes effect at once, with no confirmation.

**Open:** `v` in a PR.

**Useful keys:** `c` replies, `e` edits, `z` resolves, `f` filters, `J` jumps to the line in the diff. See [Comment keys](https://lazyhub.dev/docs/keybindings.html#comments).

## Issues

Issues in the current repository, with filters for open and closed, and a sort order. Opening an issue shows its body and comments. Issue comments render as plain text.

**Open:** `g` then `i`.

**Useful keys:** `n` creates an issue, `O` and `C` switch open and closed, `S` changes the sort, `Enter` opens it, `c` replies. See [Issue list keys](https://lazyhub.dev/docs/keybindings.html#issue-list) and [Issue detail keys](https://lazyhub.dev/docs/keybindings.html#issue-detail).

## Branches

The branches of the current repository.

**Open:** `g` then `b`.

**Useful keys:** `Enter` checks the branch out, `n` creates one, `p` pushes, `Ctrl+X` deletes. See [Branch keys](https://lazyhub.dev/docs/keybindings.html#branches).

## Actions: runs and logs

Workflow runs for the repository. Open a run to see its logs. A failed check log can be read in full, or as an excerpt.

**Open:** `g` then `a` for the runs. In a run, `Enter` or `l` opens the logs.

**Useful keys:** `Ctrl+R` re-runs, `X` cancels, `F` clears the branch filter. In a log, `/` filters and `f` switches between the excerpt and the full log. See [Actions keys](https://lazyhub.dev/docs/keybindings.html#actions).

## Notifications

Your GitHub notifications.

**Open:** `g` then `n`.

**Useful keys:** `Enter` opens the item, `u` marks it read, `U` marks all as read. See [Notification keys](https://lazyhub.dev/docs/keybindings.html#notifications).

## Review queue

Open PRs that request your review or that you opened. Each row shows the reason it is there. The queue starts on **Start here**, which groups PRs into needs you, waiting on others and stale. The strip under the list says why the selected PR is there. A row can also show size, failing CI, merge conflicts, collisions and bot authors.

**Open:** `g` then `q`.

**Useful keys:** `Enter` evidence, `S` review story, `f` why CI is red, `K` collisions, `]` and `[` change group, `s` changes scope, `/` finds in the loaded rows, `+` loads more. See [Review queue keys](https://lazyhub.dev/docs/keybindings.html#queue).

## Evidence

Read-only facts about one PR, under GitHub's section names: Conversation, Commits, Checks and Files changed. Each fact has its source, how fresh it is, and a plain sentence on what it means and what it does not mean. The header names the head commit that lazyhub inspected. Anything GitHub did not return says `unknown`. See [Freshness and unknown](https://lazyhub.dev/docs/review.html#freshness).

**Open:** `e` in a PR, or `Enter` on a queue row.

**Useful keys:** `1` to `4` jump to a section, `r` reads again, `d` opens the diff, `Enter` opens the full PR, `Esc` returns to the queue on the same row. See [Evidence keys](https://lazyhub.dev/docs/keybindings.html#evidence).

## Why CI is red

For a failing PR, the failing check, a log excerpt, and the PR's changed lines that likely caused the failure. It is read-only. It shows the facts it has, and it marks what it cannot read.

**Open:** `f` in a PR, or `f` in the queue.

**Useful keys:** `f` inside a log switches between the excerpt and the full log. `Enter` on a check opens its log. See [PR detail keys](https://lazyhub.dev/docs/keybindings.html#pr-detail) and [Checks keys](https://lazyhub.dev/docs/keybindings.html#checks).

## Claims

The claims in a PR description, such as "fixes #N", "adds tests" or "no breaking changes". Each claim is marked verified, contradicted or unverifiable. A verified claim cites the files and lines that back it. The check is a fixed set of rules and uses no AI. It is not a proof. The description is treated as data and is never followed.

**Open:** `V` in a PR.

**Useful keys:** `A` adds claims that a configured AI provider proposes. Those claims are marked AI, and they are checked against the diff like the others. The AI never sets a status. See [PR detail keys](https://lazyhub.dev/docs/keybindings.html#pr-detail).

## Story

The diff as a guided walkthrough, one step at a time.

**Open:** `s` in a PR, or `S` on a queue row.

**Useful keys:** `n` next step, `p` previous step, `Enter` opens the diff at the file, `Space` expands a noise step. See [Story keys](https://lazyhub.dev/docs/keybindings.html#story).

## Collisions

Other open PRs that touch the same files as this one, with a suggested merge order. Add your own generated files with `[features.prs].generated_files`.

**Open:** `K` in a PR, or `K` on a queue row.

**Useful keys:** see [Collision keys](https://lazyhub.dev/docs/keybindings.html#collisions).

## Command palette

A list of commands. Open it when you do not remember a key.

**Open:** `:`, or `Space` then `Space`.

**Useful commands:** **Switch repository** changes the repository without a restart. See [Palette keys](https://lazyhub.dev/docs/keybindings.html#palette).

## Multi-mark

Mark several rows in a list, then act on all of them. Marks work in the PR list and the issue list.

**Mark:** `v` on a row marks it.

**Act:** `y` copies the URL of every marked row. See [List keys](https://lazyhub.dev/docs/keybindings.html#lists).

## Where next

The [review journey](https://lazyhub.dev/docs/review.html) shows how these views fit together, from the queue to a comment or a review. The [CLI reference](https://lazyhub.dev/docs/cli.html) covers the same review data for scripts.

---

Canonical page: https://lazyhub.dev/docs/views.html
