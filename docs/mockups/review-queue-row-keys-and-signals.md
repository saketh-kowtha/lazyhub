# Mockup: review queue row keys, review signals and the queue as start view

Issue #177, the last open items of phase 2 (merged from #363). Protocol B step 1. Builds on
`review-queue-start-here.md` (variant A, sections inside Start here) and
`review-queue-find-and-states.md` (variant A, find box on the notes line). The chrome, the
groups and the ranking keys are unchanged.

Maintainer decisions, 2026-12-26:

1. **Start view.** `[app].default_pane = "queue"` makes plain `lazyhub` open the queue. Focus stays
   the default. A reference (`owner/repo#123`, `#123`), `--repo` or an in-app repository switch
   keeps opening that repository's pane. `q`/`Esc` from a queue opened at startup goes to Focus
   (or the first active pane).
2. **Row keys.** From a queue row: Review Story, Why is CI red? and Collisions for that PR.
   Existing bindings are reused where they do not collide; Esc returns to the queue with group,
   row and find filter intact.
3. **Signals.** "Changed since your review" and "blocking someone", from data the queue's one
   GraphQL read already returns. Missing data hides the signal.

## Keys

| Key | Action id | Opens | Why this key |
|---|---|---|---|
| `f` | `pr.why-red` (scope now `pr-detail,pr-checks,queue-list`) | Why is CI red? for the row | Same key as PR detail. Free in the queue. |
| `K` | `pr.collisions` (scope now `pr-detail,queue-list`) | Collision radar for the row | Same key as PR detail. Free in the queue. |
| `S` | `queue.story` (new, `queue-list`) | Review story for the row | `s` opens the story in PR detail, but `s` already cycles the queue scope. Reusing it would collide, so the queue uses `S`. `S` is bound nowhere else. |

- All three views are read-only. Why-red is opened without its `d` diff key. The story's `Enter`
  opens the **read-only** diff (the same mode as the evidence diff, #127). No write key can be
  reached from any of them.
- `f` on a row whose CI is known green or reports no CI opens nothing. The notes line says
  `CI is not red on acme/platform#412: nothing for why-red to explain`. The footer and `?` help
  offer `f` only while the cursor row is red or its CI is unknown, the same rule as PR detail.
- `Esc` from any of the three returns to the queue. It is the same covered layer, so the group,
  the cursor row and a kept find filter are still there and no gh call is made.
- The footer keeps its order and adds `S story`, `f why red` and `K collisions` at the end, so at
  80 columns they are the first to give way. `?` lists all three.

## Signals

Two new badges, placed after `✗CI` and `⚠conf` and before the collision radar's `⑂#N`:

| Badge | Shown when (all facts known) | `sig` line words |
|---|---|---|
| `blk` | The PR is open, it is not yours, and either your latest approve/request-changes review is "changes requested", or GitHub lists you (by name, not a team) as a requested reviewer | `blocking @alice: your request for changes is still your latest review` / `blocking @alice: GitHub lists you as a requested reviewer` |
| `↻rev` | Your latest approve/request-changes review was given on a commit other than the head the queue read | `changed since your review: you approved 1a2b3c4, head is now 3fa91c2` |

- The facts come from fields the queue already reads: `latestOpinionatedReviews { state author { login } commit { oid } }`,
  `headRefOid`, `reviewRequests`, `state` and `author`. No field and no call is added. The evidence
  record now keeps the commit of your latest review (`facts.reviews.value.mine_commit`) next to
  `mine`.
- Hidden, never guessed: unknown account, unreadable reviews or requests, the review list cut
  before your review, a team-only request, a review without a commit, or your own PR.
- The queue searches review requests and your own PRs only. A PR you reviewed but that no longer
  asks for your review is not in the queue, so its `↻rev` cannot show. That boundary is the
  queue's, not new, and the scope row already says what the queue covers.
- The ranking is unchanged. A row can only be `blk` when it is in Needs you already (a review is
  requested of you), so "blocking others first" holds through the tier order.

### At 80 columns (Start here, cursor on a re-requested PR)

```
 Review queue  account @octocat · github.com                       ⟳ updated 2m ago
 scope: account · read-only · s: org acme
 [◆ Start 7]  ◔ Review 2   ✗ CI 1   ▲ Changes 1   … Waiting 1   ✓ Ready 1   ? Unknown 1
   NEEDS YOU 5
 ▶ platform#412 Retry in webhook send… XS +2    review requested of you    1d
   ledger#88    New form lib           XS       via team @acme/core        2d
   hello#9      Bump dependencies      S        approved, CI passing, mer… 2d
   mailer#57    Upgrade to Node 22     M ⚠conf  changes requested          2d
   platform#409 Shard the worker queue XS ✗CI   1 of 2 checks failing      2d
   WAITING ON OTHERS 1
   docs#31      Docs sweep             XS bot   waiting for a review       2d
   STALE 1  no update in more than 14d
   odd#5        No data PR             ?        CI status unavailable +1   3w

 1 of 7 in Start here
 ──────────────────────────────────────────────────────────────────────────────
 rank 1 of 7: Needs you > review of you > clear > 1d old > XS
 sig  size XS (+3/-1 in 2 files) · blocking @alice: GitHub lists you as a reques…
 why  review requested of you · head 3fa91c2 · CI 2/2 passed · mergeable · seen
      2m ago
 j/k move  Enter open  o browser  ]/[ group  s scope  / search  + more  r ref…  ? help
```

The badge cell has room for the size and `+2`; the `sig` line names both signals, in order.

### At 120 columns

```
 ▶ ◆ Start here           7    NEEDS YOU 5
 STATUS                      ▶ acme/platform#412 Retry in webhook sender      ✓ 2/2   XS blk +1 review requested of you  1d
   ◔ Needs my review      2    acme/ledger#88    New form lib                 ✓ 2/2   XS ⑂#405  via team @acme/core      2d
 ...
 sig  size XS (+3/-1 in 2 files) · blocking @alice: GitHub lists you as a requested reviewer · changed since your review: you approved 1a2b3c4, head is now 3fa91c2
 ... j/k move  Enter open  o browser  ]/[ group  s scope  / search  + more  r refresh  q back  S story  f why red  K collisions  ? help
```

### `f` on a green row (notes line)

```
 CI is not red on acme/platform#412: nothing for why-red to explain
```

### Why-red opened from the queue while the checks load

```
 ┌──────────────────────────────────────────────────────────────────────────────┐
 │ Why is CI red? #409                                                          │
 └──────────────────────────────────────────────────────────────────────────────┘
  Loading the checks…

 ┌──────────────────────────────────────────────────────────────────────────────┐
 │ Esc back                                                                     │
 └──────────────────────────────────────────────────────────────────────────────┘
```

Once the checks arrive it is the existing why-red view, without `d diff`.

## Start view

With `default_pane = "queue"` the first frame is the queue's loading state (`Loading the review
queue…` with the header and scope row), and the rows replace it when the one GraphQL read
returns. There is no disk cache for the queue (its rows are kept in memory for the session
only), so a cached first paint at a cold start is not possible yet; it stays an open item of
#177. Reopening the queue in the same session shows the remembered rows at once, as today.

## Variants

- **A (chosen): signals as badges plus `sig` words.** Same place and rules as the existing
  badges; the row's "why" cell keeps the reason that decided the group.
- **B: signals as attention reasons** (in the evidence record's `attention[]`, so the `why` line
  and the row's `+N` count them). Rejected: `attention[]` is the evidence contract shared with
  the evidence view and the `--json` commands, and "blocking" through a request would repeat
  the `review_requested` reason word for word.
- **C: a "blocking" tier at the top of Needs you.** Rejected for now: in the loaded rows a
  blocking PR is always review-requested already, so the tier would change no order and add a
  ranking key to explain.

Picked in an unattended run against DESIGN_REFERENCES (status is glyph or word plus colour,
never colour alone; secondary metadata gives way before the title).
