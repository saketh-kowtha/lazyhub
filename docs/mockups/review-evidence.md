# Review evidence (#127, #175)

Reached from PR detail with `e`, or opened by the review queue (#177) with a return target.
Full-screen, read-only, like the claims check. Variant chosen in an unattended run because it
matches the variant A reading order of `pr-detail-github-layout.md` (revision first) and the
existing dialog views; rationale in the PR body. The maintainer confirmed the shipped layout, the
read-only diff and `[Enter] manage` on 2026-12-27 (#201, `review-journey.md` section 11).

```
 Evidence  acme/web#1031                                                 OPEN  read-only
 ✗ The head changed since you opened this. What you read earlier no longer applies.
 Revision
 > head               3fa91c2 on main
   changed         ✗  head moved since you opened this: 91ab0c4 -> 3fa91c2. Read the evidence again
   read               4s ago
 Attention
   ci_failing      ✗  from checks
 Checks
   rollup          ✗  FAILURE: 5 passed, 1 failed, 2 pending of 8
   required        ✗  2 required: 1 passing, 1 failing, 0 pending. A required check that has not reported is not visible here
 Review
   decision           APPROVED
   approvals       ◐  1 approval, 1 given on an earlier head (stale), 0 requesting changes
   requested of you   via a team (core); GitHub does not say which of your teams matched
   threads         ◐  1 unresolved of 1
 Merge
   mergeable       ✓  MERGEABLE
 Files
   changed            6 files  +142 -31
   by path            source 3, test 2, docs 1
   no_test_files_changed  none of the 6 files read
 Changed files
   modified           +12 -3  src/forms/Settings.tsx
 Written by the author (unverified)
   title              New form lib: settings
 why: The combined status of every check on the head commit. Passing checks show the checks ran
      green; they do not prove the change works.
 source github.graphql.pullRequest.commits.last.statusCheckRollup, read 2026-11-09T12:00:00.000Z (4s ago)
 Observation only. It does not approve, merge or authorize anything. No AI was used.
 j/k scroll  r refresh  d diff  Esc back to queue
```

Rules the layout keeps:
- unknown is written as `unknown (reason)`, never as a passing value; counts that cover only the
  fetched checks, threads or files say "lower bound" or "the first N are listed";
- status is a glyph plus words, never colour alone; colours come from `useTheme()`;
- author-written prose (title, description, thread excerpts, actor) sits under its own heading, cleaned;
- the selected row shows its source and read time on the line above the footer;
- `Esc` goes back to the caller's return target (queue position and filter) or closes.

## Freshness, explanations and the diff round trip (#175, #127 follow-up)

Banners under the header, at most one line each, most serious first:

```
 ✗ The head changed since you opened this. What you read earlier no longer applies.
 ◐ Read 3m ago, older than a minute: r reads it again before you rely on it.
 ✗ Refresh failed: <plain cause> Showing the reading from 3m ago.        (instead of the line above)
```

- the read age ticks while the view is on screen (paused while it is covered); past one minute the
  stale banner shows and the `read` row says STALE;
- `r` reads every fact again with the rows kept on screen (`reading…` beside `read-only`); a failed
  refresh keeps the rows, labelled with their age, instead of blanking them;
- a refresh never moves the inspected head: the head-changed banner stays until the view is left, so
  a refresh can never make new commits look already read;
- the cursor moves over rows only, never a heading, so the selected line always has a `why:`;
- `why:` (two lines, wrapped) explains the selected row in fixed plain words: what the fact means,
  where it comes from and what it does not mean. Never a verdict, never GitHub text;
- `d` opens the diff in read-only form (`PR #1031 Diff  read-only`): merge, approve, request
  changes, comment, AI review and the conversation view are not offered and do nothing but say where
  management lives. `Esc` comes back to the same row and inspected head; a reading that went stale
  while the diff was open is read again on return. `Esc` again returns to the queue row and scope.

## GitHub-named sections, a retargeted base and evidence beside the diff (#127 amendment 2026-10-22)

Extends the selected layout above; no new variant. Its section order, header and footer replace those
of the first frame (`Revision` is now `Commits`, `Review` and `Merge` are `Conversation`). The #127 amendment asks for evidence and diff
under GitHub's names (*Conversation · Commits · Checks · Files changed*), and the maintainer's #201
decision (2026-10-22) makes `1`-`4` switch those sections. In this full-screen view `1`-`4` move
the cursor to the first row of the section (digits jump panes only from list views). The header
carries the inspected head, so revision stays the first thing read even though Commits is second.

```
 Evidence  acme/web#1031  inspected 91ab0c4                              OPEN  read-only
 ✗ The head changed since you opened this. What you read earlier no longer applies.
 ✗ The base changed since you opened this (main -> release). The diff and checks are against the new base.
 Attention
 > ci_failing      ✗  from checks
 1 Conversation
   decision           APPROVED
   approvals       ◐  1 approval, 1 given on an earlier head (stale), 0 requesting changes
   requested of you   via a team (core); GitHub does not say which of your teams matched
   threads         ◐  1 unresolved of 1
   mergeable       ✓  MERGEABLE
   draft              false
 2 Commits
   head               3fa91c2 on release
   changed         ✗  head moved since you opened this: 91ab0c4 -> 3fa91c2. Read the evidence again
   base changed    ✗  retargeted since you opened this: main -> release. The diff and checks are now
   read               4s ago
 3 Checks
   rollup          ✗  FAILURE: 5 passed, 1 failed, 2 pending of 8
   required        ✗  2 required: 1 passing, 1 failing, 0 pending. A required check that has not
 4 Files changed
   changed            6 files  +142 -31
   by path            source 3, test 2, docs 1
   modified           +12 -3  src/forms/Settings.tsx
 Written by the author (unverified)
   title              New form lib: settings
 why: At least one check on the head commit failed. It does not say why; the checks and their logs do.
 source github.graphql, read 2026-11-09T12:00:00.000Z (4s ago)
 Observation only. It does not approve, merge or authorize anything. No AI was used.
 [j/k] scroll  [1-4] section  [r] refresh  [d] diff  [Enter] manage  Esc back to queue
```

- base: only a retarget (a different base branch) is flagged. The base branch moving forward does not
  change GitHub's PR diff (it is computed from the merge base), so it is not a reason to re-read;
- the footer is fitted to the width: at 80 columns `[j/k] scroll` goes first, then `[r] refresh`; the
  way back, the diff, the sections and `[Enter] manage` (the labelled way into the management PR
  detail, #201 reconciliation) are never cut.

### Evidence beside the read-only diff, 80 columns

The diff opened with `d` is titled with GitHub's tab name, `Files changed`, and carries what the evidence view read. One line under the diff header, warnings
first so a narrow terminal cuts facts and never a warning; it uses one of the rows the diff reserves
for the comment box, which the read-only diff never opens.

```
 PR #1031 Files changed  read-only                     file 1 of 6       1 / 412
 evidence  ✗ this diff is 3fa91c2, you inspected 91ab0c4 · ◐ unknown: required checks · ✗ chec…
```

```
 PR #1031 Files changed  read-only                     file 1 of 6       1 / 412
 evidence  ✗ checks 1 failed of 8 · review APPROVED · ◐ 1 stale approval · ◐ 1 unresolved · re…
```

- order: a diff of another head than the inspected one, a retargeted base, the facts that could not be
  read, a stale reading (`◐ read 3m ago, stale`), then checks, failing required checks, review
  decision, stale approvals, unresolved threads and the read age;
- `?` in this diff lists only what it runs: no merge, approve, request changes, comment, edit, delete,
  AI review or comments view (one list, `REVIEW_READ_ONLY_BLOCKED` in `src/ui/actions.js`, feeds
  the handler, the footer and the help). The command palette offers no write here.
