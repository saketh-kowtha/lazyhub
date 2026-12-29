# Threat Model

## Purpose

Lazyhub helps a maintainer observe agent activity and record approval for a
GitHub-enforced required check. It does not make arbitrary same-user processes
safe, and Alpha does not execute merges or other GitHub mutations.

The design goals are:

1. no silent failure;
2. no security claim without evidence;
3. bounded credential and repository blast radius.

## Alpha boundaries

Alpha is for solo maintainers and pilot repositories. As of 2026-10-21 (D12) the
delivery stages are review Alpha (read-only, no App), optional approval, and
demand-gated expansion. Model-proposed GitHub writes are disabled for review
Alpha even when a human confirms them; human-typed management actions stay
outside the read-only review context. Below, "Slice 1" is the containment and
observation work and "Slice 2" is the optional approval stage; D1-D11 and the
mitigations here apply unchanged to optional approval.

- Slice 1 observes GitHub-side activity, disables unsafe agent write paths,
  hardens shipped local surfaces, reports coverage, and establishes a verifiable
  npm release path.
- Slice 2 stores exact approval records and updates the App-pinned
  `lazyhub/approval` check. It never executes a merge.
- Team availability and an always-on verifier are Beta work.
- Native payload-bound human-presence signing is post-Alpha work.

## Coverage vocabulary

| State | Meaning |
|---|---|
| `github_enforced` | GitHub itself blocks the operation unless the required App-sourced condition is satisfied. |
| `managed_gateway` | Lazyhub mediates the operation, but a same-user or alternate credential path can bypass it. |
| `advisory` | Lazyhub observes and reports; it does not block. |
| `ungoverned` | Lazyhub has neither reliable observation nor enforcement evidence. |

Coverage is per operation, never a blanket repository badge. Missing evidence,
stale observation, alternate credentials, ruleset bypass actors, or partial API
results downgrade the state.

## Check integrity: who can turn it green

The protected branch requires `lazyhub/approval`, pinned to the repository's
user-owned Lazyhub App integration. A same-name status from another actor does
not satisfy the rule.

Only the minimal credential helper holds access to the App private key. For one
approval it:

1. validates the canonical approval record;
2. mints a fresh installation token restricted to one repository and
   `checks:write`;
3. updates one check bound to the approved commit and request ID;
4. discards the token without returning, caching, persisting, logging, or
   exporting it.

The helper has a narrow HTTPS exception for allowlisted GitHub App
authentication, token, and check endpoints. It ignores inherited proxy
variables and uses a proxy only when explicitly configured by Lazyhub.

Alpha does not claim that a generic keychain prompt binds human intent to the
displayed payload. A local agent running as the same OS user may influence or
invoke local software, so local-agent merge approval is `managed_gateway`.
Eligible cloud agents cannot reach the local helper and may be
`github_enforced` after App-source, ruleset, and alternate-path verification.

Native macOS confirmation will be evaluated separately. It must display and
cryptographically bind the exact repository, PR, operation, head SHA, observed
base SHA, policy/evidence versions, expiry, and nonce to one user-presence event.
Until that proof exists, it does not upgrade the local-agent coverage claim.

## Trust assumptions

- GitHub correctly enforces the configured ruleset and App source.
- The maintainer controls repository administration and reviews bypass actors.
- Cloud agents do not have access to the maintainer's local credential helper.
- A fully compromised OS, kernel, GitHub account, App owner account, or release
  signing identity is outside Alpha's prevention boundary, but recovery and
  blast-radius controls still apply.
- Classification of work as human or agent is never trusted for authorization.

## Threat checklist

### T1 - False sense of safety

Mitigation: operation-level coverage states, downgrade reasons, and explicit
Alpha limitations. Residual risk: users may still ignore warnings or weaken
other repository controls.

### T2 - Credential and release honeypot

Mitigation: user-owned Apps, checks-only permission, one-repository tokens,
trusted npm publishing, provenance, and no central private-key store. Residual
risk: a compromised release can target each local installation.

### T3 - Approval fatigue and persuasion

Mitigation: exact requests, no batch approval, computed facts before untrusted
agent prose, and revocable records. Residual risk: humans can still approve a
harmful request.

### T4 - Targeted prompt injection

Mitigation: repository content and agent intent never resolve authority; agent
writes are disabled in Slice 1. Residual risk: untrusted text can still persuade
the human or exploit an external tool.

### T5 - Harmful composition

Mitigation: canonical operation identity, policy/evidence versions, budgets,
and no Alpha execution. Residual risk moves to Beta execution and plan policy.

### T6 - Exfiltration through allowed writes

Mitigation: non-merge writes remain disabled in Alpha; approval UI exposes
hidden Markdown/HTML and never fetches remote media. Residual risk returns when
Beta enables operation-specific writes.

### T7 - Alternate and unobserved paths

Mitigation: every protected-branch PR is gated; doctor reports SSH, credential
helpers, direct clients, other MCP servers, bypass actors, and unknown paths.
Residual risk: local operations that never reach GitHub cannot be observed.

The IDE socket (`src/ipc.js`) is a same-user human integration, protected from
other users by a 0700 directory and 0600 socket, and from other same-user
processes that cannot read the per-run session token file beside it (the same
token model as the daemon). It is not an agent-containment
boundary. Its GitHub writes (`reply-thread`, `resolve-thread`) are disabled by
default (`[ipc].allow_writes`, local-only) and, when enabled, are equivalent to
the user's own `gh` access.

### T8 - Governance erosion

Mitigation: read-only defaults, explicit coverage downgrades, no human-PR
exemption, and separate team availability work. Residual risk: repository
administrators can weaken or remove the ruleset.

### T9 - Audit data liability

Mitigation: store hashes, identities, state transitions, and links rather than
full prompts/diffs; permission-restricted files and retention limits. Residual
risk: metadata can still reveal private repository activity.

### T10 - Accountability confusion

Mitigation: separate App, agent/session, and human identities; correlate the
check `external_id` with the request ID. Residual risk: GitHub's audit log shows
the shared App for Alpha check operations.

### T11 - Time of check to time of use

Mitigation: bind head/base SHAs and policy/evidence versions; invalidate stale
approval; Alpha performs no merge. Residual risk: future execution needs
immediate revalidation and reconciliation. In the optional-approval stage a
passing check does not expire on GitHub: expiry and revocation reach GitHub
only when Lazyhub publishes a failing check, so they are Lazyhub-mediated
(`managed_gateway` at best) and depend on Lazyhub running and reaching GitHub.

### T12 - Identity spoofing

Mitigation: self-declared client data and PR classification are metadata only;
authority comes from server-side session and approval state. Residual risk:
same-user compromise can attack local enrollment and remains managed.

### T13 - Resource-type confusion

Mitigation: typed resources and node IDs; all current agent mutations are
disabled pending runtime validation. Residual risk: future GitHub APIs can add
new overlapping resource forms.

### T14 - Name normalization and redirects

Mitigation: bind host and GitHub node IDs, not display names alone. Residual
risk: incomplete API responses must downgrade or block decisions.

### T15 - Workflow reruns with secrets

Mitigation: workflow execution is outside approval-only Alpha and remains
disabled for agents. Residual risk: users and other GitHub integrations retain
their existing workflow authority.

### T16 - Missing idempotency

Mitigation: Alpha only updates a commit-bound check from an exact request ID.
Mutation markers, crash recovery, and reconciliation are Beta requirements.
Residual risk: a network loss during check publication requires authoritative
read-back before another update. In the optional-approval stage a publication
whose outcome is unknown is never resent until a read-back resolves it, and
a revocation that could not be published leaves a passing check on GitHub;
the only independent kill switches are turning off auto-merge or removing the
App's repository access.

### T17 - Rate limits and account safety

Mitigation: watch-only reports truncation/rate-limit gaps and Alpha disables
agent comment bursts. Residual risk: other clients share the account quota.

### T18 - Deep links and notifications

Mitigation: links may open but never decide a request; no private content leaves
the machine through telemetry or notifications by default. Residual risk:
GitHub itself delivers repository notifications according to user settings.

### T19 - Supply chain compromise

Mitigation: trusted npm publishing, provenance, package-content inspection,
checks-only App permissions, and minimal helper scope. Residual risk: dependency,
maintainer-device, and build-runner compromise still require monitoring.

### T20 - Text and terminal spoofing

Mitigation: escape ANSI/OSC, C0/C1 controls, bidi and zero-width characters;
surface hidden Markdown/HTML and confusable identifiers. Residual risk: visual
confusables cannot be eliminated completely.

### T21 - Cross-agent data leakage

Mitigation: typed cache keys include host, account, repository node ID, session,
and operation class; sensitive payloads are not cached. Residual risk: shared
OS resources and logs remain defense-in-depth boundaries.

## Update notice and `lazyhub update` (#892)

The one allowed network read that is not a repository operation (AGENTS.md invariant 6): at most
once a day lazyhub reads GitHub's public latest-release info for lazyhub through the user's own `gh`
login (`runGh`, host forced to github.com; it first requires a github.com login with `gh auth status`, so GHES-only users make no call). It sends nothing about the user, is off in CI, non-TTY,
JSON, MCP and daemon modes and with `[updates].check = false` or `LAZYHUB_NO_UPDATE_CHECK=1`, and
never installs anything by itself. `lazyhub update` is user-initiated and ignores the off switches and the interval, but still needs that login. T-items:

- **T2 (release honeypot) and T19 (supply chain):** the upgrade command is one of two fixed argument
  arrays (`brew upgrade lazyhub`, `npm install -g lazyhub@latest`) chosen from the install path, never
  from GitHub data. `lazyhub update` runs it only after the user answers yes or passes `--yes`, with no
  shell and inherited stdio; it refuses without a terminal and without `--yes`. Nothing is downloaded or
  executed by lazyhub itself. Residual risk: a compromised release still reaches users who run the command.
- **T20 (text and terminal spoofing) and T12 (spoofing):** the version string from GitHub must be strict
  `x.y.z` semver (a prerelease or draft is ignored) before it is cached or shown; the release link is
  built locally from that version, never taken from the response. Residual risk: GitHub itself could
  report a wrong, valid version, which only produces a notice.
- **T17 (rate limits):** one low-priority read a day; a failed read records its timestamp, so there is
  no retry storm. Residual risk: none beyond the shared gh quota.
- **T18 (no private content leaves):** the request carries no user, repository or usage data. The cache
  (`update-check.json`, 0600 in the private state dir) holds public data only. Residual: GitHub sees which logged-in user polled the public release endpoint.
- **Release workflow (`promote.yml`):** a new step marks the GitHub release as non-prerelease and
  Latest after the npm dist-tag moves, so the notice cannot fire for `next` builds. The promote job gains
  `contents: write` (that job only, still behind the `npm-publish` environment approval), and checkout no
  longer persists the token in `.git/config`. Residual risk: a compromised promote run could edit
  releases; it could already move the npm `latest` tag.

## AI login mode (#364)

Threats: T2, T4, T6, T7, T9, T19, T20, T21.

Login mode (opt-in per CLI) runs the CLI with the user's real HOME so its own
subscription login works. Controls: explicit consent; capability manifest from
`--help` (fail closed); tools off by flags; empty 0700 working directory; strict
env allowlist (no `GH_TOKEN`, API keys, proxies, `NODE_OPTIONS`, `SSH_AUTH_SOCK`);
prompt on stdin only; credentials used in place and never read or copied; stdout
256KB cap, stderr capped and never shown or logged; process-group kill on timeout;
output sanitised, labelled as AI and never posted or used for authority.

Residual risk (stated, not mitigated): lazyhub does not sandbox the network or the
filesystem. The real HOME holds the `gh` hosts file, SSH keys and more. A
same-user CLI that ignored its own no-tools flags could read them; prompt
injection is lowered by framing, not prevented (T4). A compromised or buggy CLI
release is T19 and outside the prevention boundary. Use the API-key sandbox mode
when this residual is not acceptable.

## Reporting and response

Do not publish working exploit instructions, tokens, private repository data, or
patch-sensitive bypass details in issues. Use GitHub private vulnerability
reporting or a draft repository security advisory. Rotate exposed credentials
first, then preserve evidence, contain the affected App/ruleset, patch, verify,
and only then coordinate public disclosure.
