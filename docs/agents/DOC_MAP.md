# Doc map

| Doc | Purpose | Read when |
|---|---|---|
| `AGENTS.md` | Prompt router, hard invariants, gate | Every session, first |
| `CLAUDE.md` | Imports `AGENTS.md` for Claude Code | Claude sessions only |
| `docs/agents/PROTOCOLS.md` | Steps for bug, UI, feature and performance work; scope discipline | After classifying the item |
| `docs/agents/REVIEW_CHECKLIST.md` | Bug classes that have shipped here before | Before every PR; when reviewing |
| `docs/ARCHITECT_DECISIONS.md` | Locked cross-cutting decisions + spec discipline rules | Every session |
| `docs/THREAT_MODEL.md` | Security claims, T1-T21, check-integrity boundary | Security-sensitive work |
| `docs/ARCHITECTURE.md` | Layers, state ownership, key routing, data flow, process model, invariants (§1 to §6); frozen bug-fix log up to B-91 (§21) | Onboarding; any cross-cutting change |
| `docs/bugs/` | Bug-fix log, one file per bug (`<issue-number>.md`) | After any bug fix; before fixing a bug (has it been seen before?) |
| `docs/FILE_MAP.md` | Concept → owning file crosswalk | Before grepping; "where is X?" |
| `docs/GLOSSARY.md` | Authoritative term definitions | Whenever an unfamiliar term appears |
| `docs/ROADMAP.md` | Execution order / what to pick next | Picking the next item |
| `docs/STRATEGY.md` | Product direction: position, pillars, what we will not do, gates | Before proposing a feature or epic; when deciding priority |
| `docs/DESIGN_REVAMP.md` | Visual design system, theme tokens, screen layouts | Any UI / theme issue (Protocol B) |
| `docs/DESIGN_REFERENCES.md` | Per-screen mockup variants + consistency rules | Any UI / theme issue (Protocol B) |
| `docs/CI_SIMPLIFICATION.md` | CI/CD design | Touching `.github/workflows/` |
| `docs/TEST_PLAN.md` | Test strategy, current coverage state | Writing/extending tests |
| `docs/MANUAL_TEST_PLAN.md` | Pre-release smoke test steps | Before tagging a release |
| `docs/AI_PROVIDERS_SPEC.md` | Pluggable AI backend spec | Touching `src/ai/` |
| `docs/CONFIG_REFERENCE.md` | Generated TOML config reference | Touching config schema/docs |
| `docs/NVIM_INTEGRATION_SPEC.md` | Editor integration spec (IPC) | Touching `src/ipc.js` / `integrations/nvim/` |
| `docs/homebrew.md` | Homebrew tap details | Touching release/distribution |
| `docs/mockups/` | Committed ASCII mockups | Any UI change (Protocol B step 1) |
