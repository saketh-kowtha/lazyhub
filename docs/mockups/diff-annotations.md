# CI annotations on the diff (#770 C1)

Extend the existing diff without changing its focus. At 80 columns:

```text
 PR #42 Files changed                                  file 1 of 2
 CI 3   ]e next   [e previous
 Files 2               ┃ ━━ src/a.js +1 / -1
 └──src                ┃ @@ -7 +7 @@
    ├──!2 a.js         ┃     7│     - old
    └──!1 b.js         ┃ !    │   7 + next
                       ┃ ! src/a.js:120 outside patch · lint failed
 CI ! src/a.js:7 · unexpected identifier
```

At 120 columns with split view, mark only the right-hand side:

```text
 PR #42 Files changed    [split]                                                            file 1 of 2
 CI 3   ]e next   [e previous
 ━━ src/a.js +1 / -1
     7│      - old                                      │ !    │   7 + next
 ! src/a.js:120 outside patch · lint failed
 CI ! src/a.js:7 · unexpected identifier
```

Show counts on tree leaves, a gutter ! on annotated head lines and the selected
message below the patch. List annotations outside the patch in file notes,
including omitted patches and paths absent from the complete file list.
Use the same controls from evidence. Navigate in file order, wrapping, and
load a pending file before locating its exact line. Bare brackets keep file
navigation. A two-key jump starts from the position before the bracket.
No CI data means no extra chrome. While loading, report progress. Failed or
capped reads show incomplete with refresh and a route to GitHub. No writes.
