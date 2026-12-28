# Review estimate (#770 C5)

Extends the [PR header](pr-detail-github-layout.md) and the
[Start here queue](review-queue-start-here.md). No new keys, focus or dialogs.

## 80 × 24, header and list excerpts

```text
 ● #42 Fix retries
 ada · retry → main · +600 -12 20 files · 2h ago
 estimate 412 lines · 18 files · ~25 min · 1 generated · 1 lockfile
──────────────────────────────────────────────────────────────────────────────

  NEEDS YOU 2
▶ web#42      Fix retries             M         review requested of you    2h
  estimate 412 lines · 18 files · ~25 min · 1 generated · 1 lockfile
  api#51      Regenerate schema       XL        via team @acme/core        3h
  estimate incomplete · focus to load more files
```

## 120 × 40, queue excerpt with sidebar

```text
▶ ◆ Start here          3     NEEDS YOU 2
STATUS                      ▶ acme/web#42     Fix retries             ✓ 4/4    M        review requested of you   2h
  Review requested      2     estimate 412 lines · 18 files · ~25 min · 1 generated · 1 lockfile
                              acme/api#51     Regenerate schema       ✓ 3/3    XL       via team @acme/core       3h
                              estimate loading more files…
```

The header keeps its third line at both widths. Keep queue items together in the
window, with the estimate directly below the title. Use a compact line on narrow
terminals. Keep the raw GitHub totals, size badge and ranking unchanged.

Count additions plus deletions at 20 lines/minute plus 15 seconds per included
file. Round once to the nearest minute, minimum one for any included file, zero
when none remain. Show excluded generated files and lockfiles separately when
present. Keep the calculation local. Never estimate from a partial list.
Show “estimate incomplete” for a cap, failed read or changed head.
