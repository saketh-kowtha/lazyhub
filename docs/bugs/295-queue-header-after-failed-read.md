# Review queue header said "loading" after the first read failed (#295)

- **Area:** app (review queue header)
- **Symptom:** when the queue's first read failed (not signed in, SAML SSO not authorized, rate limit, no login for the Enterprise host), the body showed the cause and the fix, but the header next to `Review queue` still said `loading`. Nothing was loading, so the header contradicted the body. Found while adding the SSO and GHES flows to the Alpha journey PTY gate.
- **Root cause:** the header shows the scope and host from the reading's `meta`. With no reading it fell back to `loading`, whether the read was still in flight or had already failed.
- **Fix:** with no reading and a classified failure (and no read in flight), the header says `not read`. `loading` is kept for the first read that is still in flight. `src/features/queue/view.jsx`, one expression.
- **Regression test:** `src/features/queue/view.test.jsx` > "does not say \"loading\" in the header once the first load has failed (#295)" (failed before the fix); `test/pty/alpha-journey.js` asserts `Review queue  not read` in the auth, rate-limit, SSO and GHES flows.
- **Sibling sweep:** the evidence view keeps its rows and labels a failed refresh (#661); the queue with rows already showed `⚠ not refreshed`/`⊘ offline` in the freshness cell. Only the no-rows header had the stale word.
