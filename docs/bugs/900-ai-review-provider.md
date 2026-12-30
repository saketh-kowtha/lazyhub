# #900 T1: AI review ignored the chosen provider, the saved key and the timeout

## Symptom

Setting `[defaults].ai_provider = "codex"` (or any value but `openai-compatible`) in lazyhub.toml had
no effect: review always used the first ready provider (`claude-code` first). A key saved in
`[ai].anthropic_api_key` was used by chat but not by review. No timeout setting reached the review
call. A diff over 16,000 characters was cut without telling the user. An explicit provider that was
not ready failed with a bare "not available" line.

## Root cause

- `selectProvider()` in `src/ai/detect.js` read only `LAZYHUB_AI_PROVIDER` and the single value
  `[defaults].ai_provider = "openai-compatible"`; every other value fell through to auto order.
- `src/ai/providers/anthropic-api.js` read `process.env.ANTHROPIC_API_KEY` only (detect and complete).
- `getAICodeReview()` forwarded `timeoutMs` only when a caller passed one (none did); the Anthropic
  provider ignored it.
- `buildUserPrompt()` sliced the diff to `MAX_DIFF_CHARS` and returned a bare string.

## Fix

- New `[ai.review]` table: `provider` (auto | claude-code | codex | agy | gemini-cli | anthropic-api |
  openai-compatible), `timeout_ms` (10000..300000, default 120000), `fallback` (default false).
- Precedence: `LAZYHUB_AI_PROVIDER`, `[ai.review].provider`, legacy `[defaults].ai_provider` (only when
  the user file sets it: the shipped default line is removed; the old shipped value `claude-code` is
  treated as "auto", which picks it first anyway), then auto.
- An explicit choice that is not ready throws `AIError` `provider-unavailable` with `provider`, `reason`,
  `nextStep` and `alternatives[]`; no silent fallback unless `fallback = true`. Second opinion
  routing applies only under auto. `agy` is accepted in the schema and reports "not supported by this
  build yet" until its provider lands (T7).
- Review reads `[ai].anthropic_api_key` first, then the env; `timeout_ms` is passed (clamped) to every
  provider, and the Anthropic provider now enforces it.
- `getAICodeReview()` returns `coverage: {truncated, shownChars, totalChars}`; the diff view flashes it.

## Tests

`src/ai/review-provider.test.js`, `src/ai/providers/anthropic-api.test.js`; each failed before the fix.
