# Strategy

Locked 2026-12-28 by the maintainer. This is the product direction. `docs/ARCHITECT_DECISIONS.md` still wins on technical rules, and `docs/ROADMAP.md` holds the execution order. Change this file only with the maintainer's decision, and record the date.

## The shift

Agents write a large and growing share of pull requests. Writing code is no longer the bottleneck. Human review and trust are. Existing tools solve older problems:

| Tool | What it is | Blind spot |
|---|---|---|
| `gh` / `gh api` | Raw access | Gives an agent every power of the token, and no judgment |
| gh-dash | A list of PRs | Does not rank or explain what matters |
| tuicr, hunk, lumen | A person reading one diff | No GitHub context: CI, other PRs, review history |
| Hosted AI reviewers | An AI writing comments | More text to read; decides for you |

Nobody owns the layer between agents and GitHub where the human stays in charge.

## Position

**lazyhub is the review control plane for the agent era.** One local engine gives agents the evidence they need, gives humans the final say, and keeps a record of who decided what.

One line for the README and launch posts: "tuicr reviews a diff. lazyhub runs your review workload: what to review, why CI is red, what conflicts, and the diff, for you and your agent."

## Five pillars

Each pillar must be provable. Claims on the site quote measurements (the #777 benchmark) or are left out.

1. **Know what to review, and how much to trust it.** The queue ranks by verifiability (claims vs diff, tests touched, risky paths, collisions, CI) as well as by age. Ask (#786) answers evidence questions in plain words, with every fact cited.
2. **Close the review loop with your agent.** You review with viewed marks and drafts (#766, #774, #775). Drafts go to your agent as structured fix requests. lazyhub then shows only what changed since your review, and whether each comment was addressed.
3. **Agents act on GitHub safely, with you approving.** Agents propose writes (comment, approve, merge, re-run) through the gateway. Proposals land in an approval inbox in the TUI or Neovim, with evidence, and are executed and audited only on the human's yes. Reads stay free, and the default stays read-only.
4. **One warm shared engine for every agent.** The local daemon serves the TUI, Neovim, CLI and MCP from one paged, deduplicated cache, so N parallel agents cost about one agent's API budget.
5. **Review receipts.** An approval can carry a local record: files viewed, evidence green, claims verified, and changes since the last review. This is for teams that must show informed approval.

## Will not do

- Build our own AI reviewer to compete with hosted ones. lazyhub uses any of them and keeps the human deciding.
- Chase local uncommitted-diff review (tuicr's and hunk's ground).
- Add telemetry, analytics or a hosted service. Local-first is the trust story (invariant 6).
- Run user-written or imported plugin or widget code next to the user's token (#780 out of scope).

## Order

1. **Now:** the review loop (#766, #774, #775) and the agent benchmark (#777). This makes pillars 1 and 4 real and measurable.
2. **Next:** the agent loop epic (pillar 2), Ask (#786), CI on diff lines (#776) and the comparison page (#778).
3. **Then:** the approval inbox (pillar 3), built on the existing gateway, after checking what the gateway already ships.
4. **Later, on demand:** review receipts (pillar 5), personalization (#780), and review context (#770 C2–C4).

## Gates before investing in pillars 3 and 5

- The #777 benchmark shows a clear win over raw `gh` for agents.
- 5–10 real users outside the maintainer's circle use the review loop each week, judged by issues and feedback (there is no telemetry).
- At least one user asks for the approval inbox or receipts unprompted.

If these do not happen, the review loop still stands on its own as a product.

## Risks

- **GitHub builds it in.** Stay cross-agent (Claude, Codex, Cursor and others), keyboard- and Neovim-native, local and private, and GitHub Enterprise Server friendly. Ship faster.
- **Too broad for one maintainer.** Build in order, and hold pillars 3 and 5 behind the gates above.
- **The terminal audience is a niche.** The agent surface (MCP and CLI) is not, so the TUI does not carry the project alone.
- **The claims do not hold.** The benchmark tests them early. Publish losses as well as wins.

## North star

Time and tool calls from "PR opened" to "informed decision", for a human with lazyhub and for an agent with lazyhub, against every alternative. It is measured by the benchmark, never by telemetry.

## Epics

#769 review mode · #770 review context · #773 lazyhub for agents · #780 personalize · #786 Ask.
