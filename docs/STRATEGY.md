# Strategy

Locked 2026-12-28 by the maintainer. This is the product direction. `docs/ARCHITECT_DECISIONS.md` still wins on technical rules, and `docs/ROADMAP.md` holds the execution order. Change this file only with the maintainer's decision, and record the date.

## The shift

Agents write a large and growing share of pull requests. Writing code is no longer the bottleneck. Human review and trust are. The tools in this space are good at what they do:

| Tool | Best at |
|---|---|
| `gh` / `gh api` | Raw, scriptable access to everything |
| gh-dash | A configurable dashboard of PRs and issues |
| tuicr, hunk, lumen | Reading and commenting on one diff, including local and agent-authored changes |
| Hosted AI reviewers | Writing review comments for you |

What is missing is the layer between agents and GitHub where the human stays in charge: what to review and why, the evidence, a safe path for agents, and a record of decisions.

## Position

**lazyhub is the review control plane for the agent era.** One local engine gives agents the evidence they need, gives humans the final say, and keeps a record of who decided what.

One line for the README and launch posts: "tuicr reviews a diff. lazyhub runs your review workload: what to review, why CI is red, what conflicts, and the diff, for you and your agent."

## Five pillars

Each pillar must be provable. Claims on the site quote measurements (the #777 benchmark) or are left out.

1. **Know what to review, and how much to trust it.** The queue ranks by verifiability (claims vs diff, tests touched, risky paths, collisions, CI) as well as by age. Ask (#786) answers evidence questions in plain words, with every fact cited.
2. **Close the review loop with your agent.** You review with viewed marks and drafts (#766, #774, #775). Drafts go to your agent as structured fix requests. lazyhub then shows only what changed since your review, and whether each comment was addressed.
3. **Agents act on GitHub safely, with you approving.** Agents propose actions through the gateway, and proposals land in an approval inbox in the TUI or Neovim, with evidence and an audit record. Reads stay free, and the default stays read-only. What an approval may execute is bounded by ARCHITECT_DECISIONS D1–D11 (lazyhub does not execute merges); #846 reconciles this pillar with them before any work starts.
4. **One warm shared engine for every agent.** The local daemon serves the TUI, Neovim, CLI and MCP from one paged, deduplicated cache, so N parallel agents cost about one agent's API budget.
5. **Review receipts.** An approval can carry a local record: files viewed, evidence green, claims verified, and changes since the last review. This is for teams that must show informed approval.

## Will not do

- Build our own AI reviewer to compete with hosted ones. lazyhub uses any of them and keeps the human deciding.
- Chase local uncommitted-diff review (tuicr's and hunk's ground).
- Add telemetry, analytics or a hosted service. Local-first is the trust story (invariant 6).
- Run user-written or imported plugin or widget code next to the user's token (#780 out of scope).

## Order

1. **Now:** the review loop (#766, #774, #775) and the agent benchmark (#777). This makes pillars 1 and 4 real and measurable.
2. **Next:** Ask tools first (#834–#837), CI on diff lines (#776) and the comparison page (#778).
3. **Then:** the agent loop (#842), and the approval inbox (pillar 3) once #846 has reconciled it with the locked decisions.
4. **Later, on demand:** review receipts (pillar 5), personalization (#780), and review context (#770 C2–C4).

## North star

Time and tool calls from "PR opened" to "informed decision", for a human with lazyhub and for an agent with lazyhub, against every alternative. It is measured by the benchmark, never by telemetry.

## Epics

#769 review mode · #770 review context · #773 lazyhub for agents · #842 agent loop · #786 Ask · #780 personalize.
