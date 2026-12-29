# `lazyhub owner/name` was rejected as a bad reference (no issue number)

- **Area:** cli
- **Symptom:** `lazyhub cli/cli` exited 2 with `not a PR or issue reference: "cli/cli"`. Only `lazyhub --repo cli/cli` worked, though the bare form was what users typed (and a launch post showed it).
- **Root cause:** `parseCliArgs` (`src/cli/usage.js`) treated every positional as a PR/issue reference. A bare `owner/name` has no `#number`, so `parseItemReference` failed it.
- **Fix:** a single positional that is not a valid reference but passes `isOwnerName` is taken as `--repo` for that launch (`{ref: null, repo}`). Combined with `--repo` it errors (`repository may be given only once`); with `--onboarding` it gets the same "cannot be combined" error as `--repo`. References (`owner/repo#123`, `#123`, `123`, URLs) parse as before. Subcommands are unaffected: `bin/lazyhub.js` dispatches them on `argv[2]` before `parseCliArgs`, and subcommand names contain no `/`. USAGE and `site/docs/cli.html` list the new form.
- **Regression test:** `src/cli/usage.test.js` (the three `cli-bare-repo` cases).
- **Sibling sweep:** the other subcommands take `--repo` themselves and were not changed.
