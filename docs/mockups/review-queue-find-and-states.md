# Mockup: review queue find (`/`), freshness, partial and lower-bound counts

Issue #177. Protocol B step 1. Extends variant B of `review-queue-account-wide.md`
(maintainer pick, #335) with the parts that mockup names but no slice built yet: the
`/ find` footer key, the "Search rate limit, and offline" header markers, the "+" on
counts that are lower bounds, and a partial read. The chrome, tokens, the Start here
group (`review-queue-start-here.md`) and the scope row (`review-queue-scope.md`) are
unchanged; only the header's right cell, the notes line above the strip and the group
counts change.

## Behaviour

- `/` (`list.search`, the shared registry action) opens a find box on the notes line.
  Typing narrows every group at once, live. A row matches when every word of the query
  is in its `repo#number`, title, author login or the reason on the row (case-insensitive).
  `Enter` keeps the filter and closes the box; `Esc` in the box clears it.
- Find runs over the rows that are loaded. It never claims to have searched what was not
  loaded: while a search has more pages, the notes line says so and `+` loads more (D16).
  No gh call is made by finding.
- While a filter is kept, `Esc` (or `q`) clears it first; the next `Esc` leaves the queue
  as before. `/` reopens the box with the query in it.
- The filter, the group and the row survive opening a PR (evidence, diff, detail) and
  coming back, like the cursor already does (#279 hand-off).
- The rank line keeps the row's position in the whole queue ("3 of 7"), not in the
  filtered view: the order is explained, the filter only hides rows.
- Counts: when a search has more pages than are loaded, every group count is a lower
  bound and is printed with `+` (`◔ Review 4+`). Without a filter the counts equal the
  rows beneath them, as before.
- Header right cell, in order of precedence:
  - `⟳ updating` while a read is in flight;
  - `⊘ offline · cached 14m ago` when the last refresh could not reach the host;
  - `◷ rate limited · cached 4m ago` when GitHub refused for rate limit;
  - `⚠ not refreshed · cached 2m ago` for any other failed refresh with rows kept;
  - `⚠ partial · 2m ago` when GitHub answered part of the read with errors;
  - `◐ stale · updated 3m ago` once the rows are older than the 60 s freshness window;
  - `⟳ updated 20s ago` otherwise. The age ticks while the queue is on screen.
- Notes line, in order of precedence: the find box; a failed refresh (cause, then the
  exact next step: the fix command, else GitHub's reset time, else "r retries"); a partial
  read (how many parts failed and the first reason, "r retries"); what is not loaded
  ("+ loads more" only when a next page exists, else "r retries"); the find result; the
  rate-limit-low warning; the position.

## Variant A (chosen): find box on the notes line

80 columns, typing `retry`:

```
╭──────────────────────────────────────────────────────────────────────────────╮
│ Review queue  account @octocat · github.com               ⟳ updated 20s ago │
│ scope: account · read-only · s: org acme                                     │
│ [◆ Start 1]  ◔ Review 1  ✗ CI 0  ▲ Changes 0  … Waiting 0  ✓ Ready 0         │
│   NEEDS YOU 1                                                                │
│ ▶ platform#412  Retry in webhook sender   XS   review requested of y… 2d     │
│                                                                              │
│ / retry_  1 of 7 loaded match · Enter keeps · Esc clears                     │
│ ─────────────────────────────────────────────────────────────────────────────│
│ rank 1 of 7: Needs you > review of you > clear > 2d old > XS                 │
│ sig  XS (3+1 lines)                                                          │
│ why  review requested of you · head 3fa91c2 · CI 2/2 passed                  │
╰──────────────────────────────────────────────────────────────────────────────╯
 j/k move │ Enter open │ o browser │ ]/[ group │ s scope │ / search │ + more
```

After `Enter`, with more pages not loaded yet:

```
│ [◆ Start 1+]  ◔ Review 1+  ✗ CI 0+  ▲ Changes 0+  … Waiting 0+  ✓ Ready 0+   │
│ ...                                                                          │
│ find "retry": 1 of 7 loaded match · not all loaded, + loads more · Esc clears│
```

No match at all:

```
│ No loaded pull request matches "zzz". + loads more to look further; Esc clears. │
```

## Variant B: find box replaces the scope row

```
│ Review queue  account @octocat · github.com               ⟳ updated 20s ago │
│ / retry_  1 of 7 loaded match · Enter keeps · Esc clears                     │
│ [◆ Start 1]  ◔ Review 1  ✗ CI 0  ▲ Changes 0  … Waiting 0  ✓ Ready 0         │
```

## Why A

The scope row carries "read-only" and the scope name at every width (#649 bug 3); B
hides both while typing, so the user loses what is being searched. A uses the line that
already holds the queue's status messages and the position, so no row moves and the
list height stays the same (DESIGN_REFERENCES: focus never shifts layout). The pick was
made in an unattended run.

## States

Offline, rows kept (80 columns):

```
│ Review queue  account @octocat · github.com       ⊘ offline · cached 14m ago │
│ ...                                                                          │
│ ⚠ refresh failed: Cannot reach api.github.com. Check your network or githubs…│
```

Rate limited, rows kept:

```
│ Review queue  account @octocat · github.com     ◷ rate limited · cached 4m ago │
│ ...                                                                          │
│ ⚠ refresh failed: GitHub API rate limit reached: GraphQL… Resets at 14:32 …  │
```

Partial read (some PRs not readable, for example SAML SSO), nothing more to page:

```
│ Review queue  account @octocat · github.com                 ⚠ partial · 2m ago │
│ ...                                                                          │
│ ⚠ partial: 2 parts of the read failed (not readable (FORBIDDEN: …)) · r retries│
```

Stale (the queue stayed open past the freshness window):

```
│ Review queue  account @octocat · github.com         ◐ stale · updated 3m ago │
```
