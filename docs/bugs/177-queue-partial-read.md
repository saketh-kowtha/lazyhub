# Review queue hid a partial read and offered "+ loads more" with nothing to load (#177)

- **Area:** app (review queue)
- **Symptom:** when GitHub answered the queue's read with errors for some PRs (for example SAML SSO on one
  organization), the queue said `not all loaded: review requests · + loads more`, but `+` did nothing: there
  was no next page. Why the rows were missing was not shown anywhere. Separately, the group counts were
  printed as exact numbers while a search still had unloaded pages, and a failed refresh with rows kept
  gave the cause but not the next step (fix command or GitHub's reset time). The header kept saying
  `⟳ updated 1m ago` after a failed refresh and never aged while the queue stayed open.
- **Root cause:** `fold()` in `src/features/queue/useReviewQueue.js` kept only `host`, `account` and
  `rate_limit` from `fetchReviewQueueEvidence()`, dropping its `partial` list. The notes line in
  `src/features/queue/view.jsx` appended `+ loads more` to any truncation without checking `hasMore`, and
  the counts and header did not read the truncation or the failure kind.
- **Fix:** the hook keeps `partial` in `meta` (pages add to it). The view says
  `⚠ partial: N parts of the read failed (<reason>)` and `+ loads more` only when a next page exists,
  otherwise `r retries`; `truncationSummary()` names unreadable PRs. Counts carry `+` while they are lower
  bounds. The header cell (`freshnessMark()`) says offline, rate limited, not refreshed, partial or stale with
  the age, and ticks while on screen (`useCoveredInterval`). A failed refresh names its next step
  (`failureNextStep()`), with the rate-limit reset time taken from the queue's own `rate_limit` reading.
  Mockup: `docs/mockups/review-queue-find-and-states.md`.
- **Regression test:** `src/features/queue/view.test.jsx` › `a partial read says how much failed and why, and
  points at r when there is no next page`, `counts are lower bounds while a search has more pages`,
  `offline: keeps the rows, marks them cached and names the cause`, `rate limited: keeps the rows and gives
  GitHub's reset time`; `src/features/queue/model.test.js` › `review queue model: find, freshness and partial reads`.
- **Sibling sweep:** the queue is the only view over `fetchReviewQueueEvidence`. The PR, issue, branch,
  actions and notification lists page through `useListController`/`usePagedQuery` with their own
  "more" notices and were not changed.
