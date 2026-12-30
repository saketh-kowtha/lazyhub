# Review journey

The review journey takes you from the queue of PRs that need you to a comment or a review on GitHub. Each step shows facts and their sources. lazyhub does not tell you whether a change is safe. You decide.

The steps are: [queue](#queue), [evidence](#evidence), [why CI is red](#why-red), [claims](#claims), [diff](#diff), then [comment or review](#comment-review). The [story](https://lazyhub.dev/docs/views.html#story) and [collisions](https://lazyhub.dev/docs/views.html#collisions) views can help at any step.

## 1. Find the PR in the review queue

Press `g` then `q`. The queue lists open PRs that request your review or that you opened. It starts on **Start here**. That view ranks the PRs into needs you, waiting on others and stale. Each row says why it is there.

Use `]` and `[` to change the group, and `/` to find a PR among the rows loaded. `+` loads more rows. `s` changes the scope: the repository you started in, your account, an organization or a repository set from your config.

### Estimate review time

Each queue row and the PR detail header show a local estimate, for example `estimate 412 lines · 18 files · ~25 min`. On narrow screens, `L`, `F` and `m` mean lines, files and minutes. The size badge and GitHub totals still describe the whole change.

Count additions plus deletions at 20 lines per minute, then add 15 seconds per file. Round the sum to the nearest minute, with a minimum of one minute if any files remain. The estimate stays on your machine.

Generated or vendored output and lockfiles are counted separately and add no time. lazyhub recognizes paths such as `dist/`, `*.pb.go`, `docs/FILE_MAP.md` and `yarn.lock`. Add patterns with `generated_files` under `[features.prs]`. Paths are a heuristic, so check the diff before deciding what to skip.

Pause on a large PR to load the remaining file pages. If GitHub caps the list, the head changes or a read fails, the estimate says **incomplete**. Refresh with `r` to try again.

Press `Enter` on a row to open its evidence.

## 2. Read the evidence

The evidence view shows facts about the PR, under GitHub's own section names. For each fact you see:

- the source the fact came from,
- when it was read, and how fresh that reading is,
- a plain sentence on what the fact means, and what it does not mean.

The header names the head commit that lazyhub inspected. Press `1` to `4` to jump to Conversation, Commits, Checks or Files changed. Press `r` to read again.

## 3. Check why CI is red, from the terminal

If a check failed, you can see why without leaving the terminal: press `f` on a queue row or in the full PR. The view shows the failing check, a log excerpt, and the PR lines that likely caused it. Press `f` inside a log to switch between the excerpt and the full log.

## 4. Check the claims in the description

In the full PR, press `V` to check the claims in the PR description. Examples are "fixes #N", "adds tests" and "no breaking changes". Each claim is marked:

| Status | Meaning |
| --- | --- |
| verified | The diff supports the claim. The view cites the files and lines. |
| contradicted | The diff does not support the claim. |
| unverifiable | lazyhub cannot check the claim against the diff. |

The check uses a fixed set of rules and no AI. It is not a proof. Press `A` only if you want a configured AI provider to propose more claims. Those are marked AI. The AI never sets a status.

## 5. Read the diff

Check-run annotations appear on the new side of the patch. A `!` marks the line, the message appears below the patch on selection, and `T` shows counts per file, such as `C3` for three annotations. Press `]` then `e` to jump forward or `[` then `e` to jump back. Both wrap. Bare brackets still jump between files.

File notes list additional messages and annotations outside the patch. If GitHub cannot return all the data or a read reaches 2,000 checks, 2,000 annotations per check, or 50 annotation pages in total, the diff flags incomplete results. Press `r` to retry or see the PR’s Checks tab on GitHub.

Press `d` to open the diff. From the evidence view, the diff opens read-only with the evidence beside it. Move between files with `]` and `[`, and between comment threads with `}` and `{`. Press `w` to switch between split and unified views.

Press `t` to find a file by name or `T` to toggle the file tree. On terminals 100 columns wide or more the tree opens beside the diff by default, with focus on the patch so `j` and `k` still scroll it; set `[diff] explorer` to `"open"` or `"closed"` to change that. Today, `Enter` on a file jumps to it and closes the tree. A [review mode proposal](https://github.com/saketh-kowtha/lazyhub/issues/769) would keep the tree open and show which files you have viewed on GitHub.

For a guided order through the same change, press `s` in the PR to open the [story](https://lazyhub.dev/docs/views.html#story). Press `K` to see the [collisions](https://lazyhub.dev/docs/views.html#collisions) with other open PRs that touch the same files.

## 6. Comment or review on GitHub

Open the full PR with `Enter` from the evidence view. This is where write actions live. Press `a` to approve, `x` to request changes, or `m` to merge. In the full PR, `c` enters checks navigation, not comments. Press `v` to open the comments view, then `c` to reply to the selected comment. On a row in the diff, `c` comments on that line. The [draft review proposal](https://github.com/saketh-kowtha/lazyhub/issues/798) would let you collect comments locally before submitting one review.

Every write you start opens a form or a confirmation first. Nothing is posted or merged until you submit or confirm it. Writes to GitHub only happen when you press a write key yourself. The AI assistant and the MCP server cannot write.

## What lazyhub never does

- **It never approves or merges for you.** Approve, request changes and merge run only when you press the key and confirm.
- **It never says a change is safe.** It shows facts, their sources and what is unknown. A green check or a verified claim is a fact about that check or claim, not a verdict on the change.
- **It does not enforce anything.** No GitHub App or required check uses lazyhub. The `doctor` coverage report is advisory.
- **It does not write through its agent tools.** The MCP server and the review commands are read-only.
- **It does not see local work that was never pushed.** It only reports what GitHub shows.

The [coverage contract](https://github.com/saketh-kowtha/lazyhub/blob/main/docs/CONTRACT.md) lists the facts lazyhub reports and their limits.

## Freshness and unknown

Every fact in the evidence view has a read time and a source. Some facts can become old before you act on them. The evidence view warns you in these cases:

- the reading is stale,
- the head commit of the PR has moved since lazyhub read it,
- the base branch has changed.

If GitHub did not return a fact, the view shows `unknown` and gives a reason where it can. Unknown is not a pass. Treat it as something you still need to check yourself.

Press `r` in the evidence view to read again.

## Where next

- [Views](https://lazyhub.dev/docs/views.html): what each screen shows and how to open it.
- [Keybindings](https://lazyhub.dev/docs/keybindings.html): every key, by view.
- [CLI reference](https://lazyhub.dev/docs/cli.html): the same review data as JSON for scripts, with `lazyhub queue --json` and the other review commands.
- [AI and MCP](https://lazyhub.dev/docs/ai.html): the read-only tools for coding agents.

---

Canonical page: https://lazyhub.dev/docs/review.html
