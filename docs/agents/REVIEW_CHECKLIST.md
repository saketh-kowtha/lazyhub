# Known bug classes — self-review checklist (run before every PR)

Every item below is a bug class that has actually shipped in this repo (full
log: `docs/bugs/` and, up to B-91, `docs/ARCHITECTURE.md` §21). Check each one that's relevant to your diff:

- [ ] Every component using theme tokens has `const { t } = useTheme()` (or
  `const { scheme } = useTheme()`) actually imported and in scope — not just
  referenced.
- [ ] No placeholder functions/comments (`// ... implement X`) left where a real
  implementation was promised.
- [ ] GraphQL variables: integers passed with `-F`, strings with `-f`.
- [ ] `FuzzySearch` / `MultiSelect` / `OptionPicker` always receive objects with
  the fields named in `searchFields` — never bare strings.
- [ ] Every key advertised in the Help overlay / footer hints has a real handler
  wired in the corresponding component, and vice versa (no orphaned handlers).
- [ ] Every string sourced from GitHub is cleaned with the shared text helpers in
  `src/utils-core.js` before it is drawn or put in dialog text: `sanitize()` (prose
  line), `sanitizeBlock()` (bodies, comments), `sanitizeRaw()` (raw one-liners such as
  commit subjects and errors), `sanitizeLog()` (logs, annotations), `sanitizeCode()`
  (diff lines) and `sanitizePath()` (paths, branch and ref names). Prose is cleaned once, at
  render; the executor and state keep raw values (they feed writes and hashes). A new
  view that shows GitHub fields is added to the table in
  `src/render-checks/terminal-text.test.jsx`. Do not add control-character regexes elsewhere.
- [ ] Mutating dialogs (assignees/labels/reviewers) diff current vs. desired
  state and call both add *and* remove endpoints — not add-only.
- [ ] No `execa`/`execFile` calls outside `src/executor/core.js`'s `runGh()` —
  confirm no dialog/component reached around the executor.
- [ ] `gg`/`G` handlers guard against empty lists (`items.length > 0` before
  `length - 1`) and clean up any `setTimeout` ref in a `useEffect` unmount.
- [ ] `useMemo`/`useCallback` dependency arrays list every value read inside,
  especially `t`/theme.
- [ ] Env-conditioned behavior (`GH_HOST`, `NO_COLOR`, `LAZYHUB_*`) is honored at
  every call site for that surface, not just the first one you touched.
- [ ] Bulk operations over N items use a single bulk API call where GitHub
  offers one, instead of N concurrent calls (secondary rate-limit risk).
- [ ] Any new `gh api` list call sets explicit pagination (`per_page`) — don't
  rely on GitHub's default page size.
- [ ] Destructive/irreversible actions (merge, delete branch, admin bypass) have
  an explicit confirm step whose copy states exactly what happens (e.g. "remote
  branch" vs. local).
- [ ] Any new docs/UI text describes config as TOML — the runtime source of
  truth is `~/.config/lazyhub/lazyhub.toml`; never document JSON config as
  current behavior.
