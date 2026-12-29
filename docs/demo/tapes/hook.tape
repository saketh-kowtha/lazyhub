# Landing-page hook: the review queue says why each PR needs you, then one key says why CI is red.
# Read-only throughout. Fixture data only (acme/rocket). About 18 seconds.
Output docs/demo/out/hook.gif
Output docs/demo/out/hook.webm
Output docs/demo/out/hook.mp4
Set Width 1100
Set Height 620
Source docs/demo/tapes/_settings.tape
Set Framerate 15

Type "lazyhub"
Enter
Wait+Screen@30s /#142/
Sleep 800ms

# 1. The queue: each row says why the PR needs you.
Type "gq"
Wait+Screen@30s /#141/
Sleep 3s
Type "/"
Sleep 300ms
Type "141"
Sleep 500ms
Enter
Wait+Screen@30s /loaded match/
Sleep 1500ms

# 2. Open the PR with red CI.
Enter
Wait+Screen@30s /Evidence/
Sleep 800ms
Enter
Sleep 1500ms

# 3. One key: the failing step and the lines you changed.
Type "f"
Wait+Screen@30s /dedupe/
Sleep 4s
Screenshot docs/demo/out/hook.png
Sleep 1s

# 4. Esc back out, same row.
Escape
Sleep 700ms
Escape
Sleep 2500ms
