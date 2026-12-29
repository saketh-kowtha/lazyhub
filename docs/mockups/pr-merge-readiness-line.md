# Merge readiness line (#838, Part of #786)

Extends the [PR header](pr-detail-github-layout.md). One compact line under the branch line, one
new key (`w`, action `pr.blockers`, scope `pr-detail`) that expands it in place. No dialog, so no
key scope. Colors come from `useTheme()`: ready = `t.ci.pass`, blocked = `t.ci.pending`
(a draft, conflict or failing check = `t.ci.fail`), quiet text = `t.ui.dim`.

## 80 x 24, header excerpt

```text
 ● #42 Fix retries
 ada · retry → main · +600 -12 20 files · 2h ago
 estimate 412 lines · 18 files · ~25 min
 ✓ Ready to merge
──────────────────────────────────────────────────────────────────────────────
```

```text
 ✗ Blocked by: 1 required check is failing. · A reviewer requested changes. +1
```

Expanded (press `w` again to fold):

```text
 ✗ Blocked by 3 (w to fold)
   • 1 required check is failing.
       build, lint
   • A reviewer requested changes.
       Requested by bob.
   • The branch is behind main.
```

## States

- Loading: the line is absent (the first frame never waits on it).
- Error: ` merge status unavailable` in dim text. Never thrown into the view.
- Not open (merged, closed): nothing is fetched or shown.

## 48 columns

```text
 ✗ Blocked by: 1 required check is failing. · A…
```

The line is one row and its tail is cut, never wrapped (#464).
