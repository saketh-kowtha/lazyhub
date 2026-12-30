# Keybindings

The default keys for every view. Press `?` inside lazyhub for the keys of the view you are in.

This page is generated from the `[actions.*]` registry in `src/config/defaultConfig.toml` by `scripts/gen-site.mjs`, and a test fails if it drifts. Your own `[keymaps.*]` and `[actions.*]` overrides are not reflected. Keys are case-sensitive: `G` is Shift+g. A key shown as `g` `h` is two presses in a row. The `Space` leader and a few typing fields are not listed here.

## Everywhere

Work in every view that is not typing into a field.

|  |  |
| --- | --- |
| `Ctrl+A` | Open the AI assistant overlay (in a focused text field Ctrl+A is start of line) |
| `Tab` | Cycle panes forward |
| `1` to `9` | Jump to the Nth active pane (list views only) |
| `Shift+Tab` | Cycle panes backward |
| `?` | Toggle contextual help |
| `,` | Open settings |
| no default key (command palette) | Open lazyhub.toml in the editor (command palette) |
| `q` or `Esc` | Back one level; q quits at the root, Esc never does |
| `:` or `Space` `Space` | Open the command palette |
| `L` | Open debug logs when LAZYHUB_DEBUG=1 |
| `Ctrl+D` | Write a local debug-state dump |
| `Space` | Start a leader-key chord |
| `g` `h` | Go to the Home (Focus) pane |
| `g` `p` | Go to Pull Requests |
| `g` `i` | Go to Issues |
| `g` `b` | Go to Branches |
| `g` `a` | Go to Actions |
| `g` `n` | Go to Notifications |
| `g` `q` | Open the review queue: PRs that need your attention, each with why |
| `Ctrl+W` `h` | Move focus to the explorer's left column |
| `Ctrl+W` `l` | Move focus to the explorer's right column |
| `Ctrl+W` `<` | Shrink the explorer column |
| `Ctrl+W` `>` | Grow the explorer column |

## Review queue

Open it with g q. Each row shows why the PR is there and a local review time estimate. Pause on a large PR to finish loading its files.

|  |  |
| --- | --- |
| `Enter` | Open the selected pull request |
| `o` | Open the selected pull request in the browser |
| `S` | Review story of the selected pull request: a guided walkthrough of the diff |
| `]` | Next status group |
| `[` | Previous status group |
| `s` | Cycle the queue scope: this repo, account, an org, a repository set |
| `+` | Load the next page of review requests and your PRs |
| `f` | Why is CI red? Failing check, log excerpt and the PR lines that likely caused it |
| `K` | Show open PRs that overlap this one and a suggested merge order |

## Focus and custom tabs

The Focus dashboard and any tab declared in your config.

|  |  |
| --- | --- |
| `Enter` | Open the selected item |
| `o` | Open the selected item in the browser |
| `]` | Next section |
| `[` | Previous section |

## Lists

Movement and search in every list.

|  |  |
| --- | --- |
| `j` or `Down` | Move the cursor down |
| `k` or `Up` | Move the cursor up |
| `g` `g` | Jump to the top |
| `G` | Jump to the bottom |
| `r` | Refresh the active list |
| `/` | Search the active list |

## Pull request list

|  |  |
| --- | --- |
| `Enter` | Open PR detail |
| `d` | Open PR diff |
| `m` | Merge selected PR |
| no default key (command palette) | Toggle auto-merge for selected PR (merge picker m, or command palette) |
| `a` | Approve selected PR |
| `x` | Request changes on selected PR |
| `c` | Comment on the selected PR without opening it |
| `X` | Close selected PR |
| `l` | Edit PR labels |
| `A` | Edit PR assignees |
| `R` | Request PR reviewers |
| `b` | Checkout PR branch locally |
| `y` | Copy PR URL to clipboard |
| `v` | Mark or unmark the selected PR; y then copies the links of every marked PR |
| `o` | Open PR in browser |
| `f` | Cycle PR filter state |
| `O` | Toggle open PRs |
| `C` | Toggle closed PRs |
| `M` | Toggle merged PRs |
| `s` | Cycle PR list scope |
| `@` | Filter PRs by author |
| `p` | Show or hide the PR preview panel |
| `n` | Create a new PR |

## Pull request detail

Includes the read-only evidence, claims, collisions, story and why-red views.

|  |  |
| --- | --- |
| `d` | Open PR diff |
| `m` | Merge selected PR |
| no default key (command palette) | Toggle auto-merge for selected PR (merge picker m, or command palette) |
| `a` | Approve selected PR |
| `x` | Request changes on selected PR |
| `X` | Close selected PR |
| `l` | Edit PR labels |
| `A` | Edit PR assignees |
| `R` | Request PR reviewers |
| `o` | Open PR in browser |
| `c` | Enter checks navigation mode |
| `f` | Why is CI red? Failing check, log excerpt and the PR lines that likely caused it |
| `C` | Resolve conflicts, or open Actions for this branch |
| `D` | Toggle draft / ready for review |
| `B` | Change the base branch |
| `K` | Show open PRs that overlap this one and a suggested merge order |
| `v` | Open the comments view |
| `V` | Check the claims in the PR description against the diff |
| `e` | Read-only review evidence: facts, sources, freshness and the inspected head |
| `w` | Expand or fold the list of what blocks this PR from merging |
| `E` | Open the first changed file, or the cursor line in the diff, in $EDITOR |
| `s` | Review story: a guided step-by-step walkthrough of the diff |

## Review evidence

Opened with e from a pull request or Enter in the review queue. Read-only: d opens the read-only diff, Esc goes back.

|  |  |
| --- | --- |
| `1` to `4` | Jump to an evidence section: 1 Conversation, 2 Commits, 3 Checks, 4 Files changed |

## Review story

Opened with s from a pull request.

|  |  |
| --- | --- |
| `n` | Next step of the review story |
| `p` | Previous step of the review story |
| `Enter` | Open the diff at the selected file |
| `Space` | Expand or collapse the noise step |

## CI checks

|  |  |
| --- | --- |
| `f` | Why is CI red? Failing check, log excerpt and the PR lines that likely caused it |
| `Enter` | Show the selected check log |
| `o` | Open the selected check in the browser |
| `Ctrl+R` | Re-run the selected check |
| `Esc` | Leave checks mode |

## Diff

|  |  |
| --- | --- |
| `m` | Merge selected PR |
| `a` | Approve selected PR |
| `x` | Request changes on selected PR |
| `o` | Open PR in browser |
| `v` | Open the comments view |
| `E` | Open the first changed file, or the cursor line in the diff, in $EDITOR |
| `t` | Jump to a file in the diff |
| `T` | Toggle the file tree |
| `Tab` | Switch focus between the file tree and the patch |
| `Enter` or `l` | In the tree: open the file, or expand the folder |
| `h` | In the tree: fold the folder, or move to its parent |
| `Space` | In the tree: fold or unfold the folder |
| `z` | In the tree: fold every folder |
| `Z` | In the tree: unfold every folder |
| `]` | Jump to the next file |
| `[` | Jump to the previous file |
| `]e` | Jump to the next CI annotation |
| `[e` | Jump to the previous CI annotation |
| `}` | Jump to the next comment thread |
| `{` | Jump to the previous comment thread |
| `n` | Next search match |
| `N` | Previous search match |
| `w` | Toggle split / unified view |
| `g` `l` | Jump to a line number |
| `g` `v` | Mark the file viewed or not viewed on GitHub (private to you; works in the read-only review diff) |
| `c` | Add a local review draft on the cursor line (nothing is sent to GitHub) |
| `g` `c` | Post a comment on the cursor line now, or reply when the line has a thread |
| `g` `d` | List the local review drafts of this PR: jump, edit, delete |
| `e` | Edit your comment on the cursor line |
| `Ctrl+X` | Delete your comment on the cursor line (confirms) |
| `A` | Run an AI code review of the diff |

## PR comments

|  |  |
| --- | --- |
| `c` | Reply to the selected comment |
| `e` | Edit the selected comment |
| `Ctrl+X` | Delete the selected comment (confirms) |
| `z` | Resolve the selected thread |
| `f` | Cycle all / open / resolved |
| `J` | Jump to this line in the diff |

## Issue list

|  |  |
| --- | --- |
| `Enter` | Open issue detail |
| `n` | Create an issue |
| `X` | Close selected issue |
| `l` | Edit issue labels |
| `A` | Edit issue assignees |
| `y` | Copy issue URL |
| `v` | Mark or unmark the selected issue; y then copies the links of every marked issue |
| `o` | Open issue in browser |
| `f` | Cycle issue filter state |
| `O` | Toggle open issues |
| `C` | Toggle closed issues |
| `S` | Cycle issue sort order |

## Issue detail

|  |  |
| --- | --- |
| `l` | Edit issue labels |
| `A` | Edit issue assignees |
| `o` | Open issue in browser |
| `c` | Comment on the issue |
| `Q` | Quote-reply to the selected comment |
| `e` | Edit your selected comment |
| `Ctrl+X` | Delete your selected comment (confirms) |
| `n` | Load comments that arrived while you were reading |

## Branches

|  |  |
| --- | --- |
| `Enter` | Checkout selected branch |
| `n` | Create a new branch |
| `Ctrl+X` | Delete selected branch |
| `p` | Push current branch |

## Actions (workflow runs)

|  |  |
| --- | --- |
| `Enter` or `l` | Open workflow run logs |
| `Ctrl+R` | Re-run selected workflow run |
| `X` | Cancel selected workflow run |
| `F` | Clear workflow branch filter |

## Notifications

|  |  |
| --- | --- |
| `Enter` | Open selected notification target |
| `u` | Mark selected notification as read |
| `U` | Mark all notifications as read |

## Leader (Space)

Press Space, then one of these.

|  |  |
| --- | --- |
| `t` | Open theme controls from leader mode |
| `a` | Open AI assistant from leader mode |
| `?` | Open help from leader mode |

## Dialogs and pickers

|  |  |
| --- | --- |
| `/` | Filter log output |
| `f` | Switch between the failure excerpt and the full log |
| `Esc` | Cancel or close the active dialog |
| `Enter` | Confirm the current dialog action |
| `j` or `Down` | Move down in a dialog list |
| `k` or `Up` | Move up in a dialog list |
| `g` | Jump to the top of a dialog list |
| `G` | Jump to the bottom of a dialog list |
| `Space` | Toggle current selection |
| `Ctrl+G` | Submit composed form content |
| `Ctrl+E` | Open the current field in $EDITOR |
| *type* | Type to filter in real time |
| `Tab` | Move to the next form field |
| `Shift+Tab` | Move to the previous form field |
| `y` | Confirm a prompt |
| `n` or `Esc` | Cancel a prompt |
| `Up` or `Ctrl+K` | Move up while typing in a filter dialog |
| `Down` or `Ctrl+J` | Move down while typing in a filter dialog |
| `Ctrl+T` | Jump to top while typing in a filter dialog |
| `Ctrl+B` | Jump to bottom while typing in a filter dialog |

## Command palette

Opened with : or Space Space. Enter runs the highlighted action, Esc closes.

|  |  |
| --- | --- |
| `Up` or `Ctrl+P` | Move up in the command palette |
| `Down` or `Ctrl+N` | Move down in the command palette |
| `Tab` | Fill the query with the highlighted action |

## Settings

Opened with a comma. Movement and Esc use the shared list and back keys.

|  |  |
| --- | --- |
| `r` | Reset the selected setting to its default (removes it from lazyhub.toml) |
| `e` | Open lazyhub.toml in your editor at the selected setting |
| `/` | Filter the settings list |
| `n` | Jump to the first setting of the next group |
| `p` | Jump to the first setting of the previous group |

## Resolve conflicts

Opened with C from a conflicting pull request.

|  |  |
| --- | --- |
| `s` | Prepare the local merge so conflicts can be resolved |
| `e` | Open the selected conflicted file in the editor |
| `Space` | Stage or unstage the selected file |
| `c` | Commit and push once every file is staged |
| `X` | Abort the merge (confirms) |

## New pull request

Push prompts shown before the form.

|  |  |
| --- | --- |
| `p` | Push the head branch to origin |

## Collisions radar

Opened with K from a pull request.

|  |  |
| --- | --- |
| `Tab` or `Shift+Tab` or `K` | Switch between this PR and the whole repo |

## Debug logs

Available with LAZYHUB_DEBUG=1.

|  |  |
| --- | --- |
| `y` | Copy the selected log entry |
| `f` | Cycle the log level filter |

## AI review and assistant

|  |  |
| --- | --- |
| `s` | Post this AI review comment |
| `n` or `Space` | Skip this AI review comment |
| `i` | Edit the comment inline |
| `e` | Edit the comment in $EDITOR |
| `1` to `4` | On the review error panel, run this review once with the numbered ready provider (the config is not changed) |
| `,` | On the review error panel, open settings to set up [ai.review] |
| `PageUp` | Scroll the assistant transcript to the top |
| `PageDown` or `Ctrl+Shift+G` | Scroll the assistant transcript to the end |

## Custom panes

Panes declared with [panes.\<name>] in your config.

|  |  |
| --- | --- |
| `y` | Copy the selected item URL in a custom pane |

## First-run setup

|  |  |
| --- | --- |
| `q` | Leave first-run setup without writing anything |
| `r` | Retry loading your repositories |

---

Canonical page: https://lazyhub.dev/docs/keybindings.html
