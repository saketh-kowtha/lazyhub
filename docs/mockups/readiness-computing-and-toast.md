# PR readiness while GitHub computes, and the update toast (27.0.5 PRD-3, N3)

Merge status unknown is its own neutral state. It is not Blocked, and `w` has nothing to expand:

```text
 ● #142 Add widget
 alice · feat → main · +12 -3 2 files · 1 day ago
 ◌ Merge status: GitHub is still computing
────────────────────────────────────────────────────────
```

The update toast stays one cell inside the frame (never on its border or corner), and the command is
styled text without backticks:

```text
│ ? help · , settings   │                                  │
│                       │ ┌──────────────────────────────┐ │
│                       │ │ ℹ lazyhub 27.1.0 is out · run lazyhub update │ │
│                       │ └──────────────────────────────┘ │
╰───────────────────────┴──────────────────────────────────╯
```
