# Dev advisories in the Vitest 3 tool chain: move to Vitest 4.1 (#388)

- **Area:** ci (dev tooling; nothing here ships in the npm package)
- **Symptom:** the full `npm audit` and Dependabot kept five dev-only alerts open: tinypool critical (GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr), vitest moderate (GHSA-82fw-gwwq-j7x9) and @vitest/mocker moderate (GHSA-82fw-gwwq-j7x9, GHSA-qxg6-89mg-rqv8). Vitest 3.2.7, the last 3.x, has no fix. Dependabot's Vitest 5 PRs (#569, #570) failed CI on the `^3` pin in `src/dev-audit.test.js`.
- **Root cause:** Vitest was pinned to `^3` (AGENTS.md invariant 13) because coverage-v8 4 changes V8 coverage remapping enough to break the coverage floors. Vitest 5 is not an option yet: every 5.x release requires Node `^22.12 || ^24 || >=26`, while lazyhub supports Node 20 (`engines`, CI's Test (Node 20) job).
- **Fix:** `vitest` and `@vitest/coverage-v8` moved to `^4.1.12`. Vitest 4.1.12 supports Node 20, no longer depends on tinypool and pins `@vitest/mocker` 4.1.12, so it closes all five alerts. The lockfile was regenerated with npm 11. Other changes:
  - **`test-exclude` override removed:** coverage-v8 4 no longer depends on `test-exclude` (it uses ast-v8-to-istanbul). The only glob and minimatch left are 7.2.3 and 3.1.5, below the vulnerable ranges.
  - **`coverage.all` removed:** Vitest 4 dropped it; the existing `coverage.include` now reports files that no test loads (same 291 files).
  - **`vi.restoreAllMocks()` change:** it no longer resets `vi.fn()` module mocks, so a call leaked between tests in `src/features/notifications/notifications.test.jsx`. That file's `afterEach` now also calls `vi.resetAllMocks()`, which matches the v3 behaviour.
  - **Coverage floors kept, not lowered.** The same tests measured lower under coverage-v8 4 (statements / branches / functions / lines):

    | Scope | Floor | 3.2.7 | 4.1.12, before the new tests | 4.1.12, with them |
    |---|---|---|---|---|
    | overall | 69 / 70 / 69 / 69 | 92.7 / 84.6 / 91.4 / 92.7 | 86.0 / 79.4 / 87.2 / 89.8 | 86.2 / 79.5 / 87.4 / 90.0 |
    | `src/cli/**` | 85 / 78 / 84 / 85 | 88.7 / 85.1 / 87.1 / 88.7 | 84.6 / 77.7 / 82.0 / 85.8 (fails) | 92.4 / 85.2 / 91.9 / 94.3 |
    | `src/daemon/**` | 82 / 78 / 82 / 82 | 90.6 / 88.6 / 91.6 / 90.6 | 82.8 / 82.6 / 87.4 / 84.1 | 85.9 / 84.9 / 90.6 / 87.4 |

    New behaviour tests, with gh, AI detection, readline and the repo lookup stubbed, under the hermetic temp HOME:
    - `src/cli/doctor/ai.test.js` (new): provider modes, reasons, consent tag, the OAuth token is never printed, control characters are cleaned.
    - `src/cli/doctor/index.test.js`: default, `--config`, `--json`, `--coverage` with `--repo`, `--repo=` and the current-directory fallback, invalid `--repo`, the error path, and both reports together.
    - `src/cli/ai-login.test.js`: `status`, usage and exit codes, unknown commands, and the interactive prompt (typed yes, closed prompt).
    - `src/cli/doctor/config.test.js`: invalid TOML with line and column, schema warnings, key-binding counting, the text report.
    - `src/daemon/lifecycle.test.js`: a `requestDaemon` round trip (version, id, chunking, session secret, error code, timeout) and `isEndpointLive`.
  - **Ratchet:** `src/dev-audit.test.js` now requires vitest and `@vitest/mocker` ≥ 4.1.12, either no tinypool or tinypool ≥ 2.1.2, both packages declared on `^4` at ≥ 4.1.12 and resolving to the same version, and keeps the glob and minimatch floors.
  - **Dependabot:** `.github/dependabot.yml` keeps ignoring Vitest majors; the comment now gives the Node 22 reason.
- **Regression test:** `src/dev-audit.test.js` › `dev dependency audit (#388)`.
- **Sibling sweep:** not applicable (tool-chain change). Every `vi.restoreAllMocks()` user still passes under Vitest 4; only the notifications test depended on the old reset.
