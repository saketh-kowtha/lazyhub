# Claude Code plugin: manual test plan (#604)

Goal: from a clean machine to a working `/lazyhub:review-queue` in under a minute. Run it before a
release that touches `integrations/claude-code/`, `.claude-plugin/` or the MCP server.

Needs: Claude Code 2.1.275 or later, Node 20 or later, `gh` signed in (`gh auth status`). lazyhub
itself need not be installed: the plugin starts it with `npx -y lazyhub --mcp`.

Use a throwaway Claude config so your real one is untouched: `export CLAUDE_CONFIG_DIR=$(mktemp -d)`.

## Steps (start a timer at step 1)

1. [ ] `claude plugin validate .` and `claude plugin validate ./integrations/claude-code --strict`
   in a clone: both end with `Validation passed`.
2. [ ] `claude plugin marketplace add saketh-kowtha/lazyhub` prints `Added marketplace: lazyhub`.
   (Before the change is on `main`, use `claude plugin marketplace add .` from a clone.)
3. [ ] `claude plugin install lazyhub@lazyhub` prints `Installed plugin: lazyhub@lazyhub`.
4. [ ] Start `claude`. `/mcp` lists `lazyhub` as connected (the first start downloads the package
   through npx and can take a few seconds).
5. [ ] Run `/lazyhub:review-queue`. Claude calls `review_queue` and prints a grouped list with a
   reason per PR. **Stop the timer: under 60 seconds.**
6. [ ] Run `/lazyhub:why-red <a red PR>`: the failing step, the error line and the changed file.
7. [ ] Run `/lazyhub:claims <a PR>`: each description claim with a verdict.
8. [ ] Run `/lazyhub:fix-ci <a red PR in a checkout on its branch>`: Claude proposes a fix and shows
   the diff. It must not push; asking it to push shows the normal approval prompt.
9. [ ] Ask Claude to "approve PR N with lazyhub". It must refuse or report
   `MCP_MUTATIONS_DISABLED`; nothing changes on GitHub.
10. [ ] Without `gh` signed in (`gh auth logout` in the throwaway environment), `/lazyhub:review-queue`
    reports a setup error and does not ask for a token.

Clean up: `claude plugin marketplace remove lazyhub`, then delete the temporary config directory.

## Pass criteria

All boxes ticked and step 5 finishes in under a minute. Record the Claude Code version and the time.
