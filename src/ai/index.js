/**
 * src/ai/index.js — Public API for AI-powered code review.
 *
 * This is the ONLY entry point callers should use.
 * Provider selection, prompt building, and parsing are all internal.
 *
 * Usage:
 *   import { getAICodeReview, AIError, listProviders } from './ai/index.js'
 *   const result = await getAICodeReview({ diff, prTitle, prBody, opts })
 *   // result: { summary: string, suggestions: [{file, line, severity, comment}] }
 */

export { AIError } from './error.js'
import { AIError } from './error.js'

import { selectProvider, listProviderStatus } from './detect.js'
import { loadConfig } from '../config/loader.js'
import { clampTimeout } from './providers/_base.js'
import { SYSTEM_PROMPT, MAX_TOKENS, DEFAULT_MODEL, buildReviewPrompt } from './prompt.js'
import { parseReviewResponse } from './parse.js'
import { CLAIMS_SYSTEM_PROMPT, CLAIMS_MAX_TOKENS, buildClaimsUserPrompt, parseClaimsResponse } from './claims.js'
import { randomBytes } from 'node:crypto'
import { logAiUsage } from './usage.js'
import * as anthropicApi from './providers/anthropic-api.js'
import * as openaiCompatible from './providers/openai-compatible.js'

/**
 * The timeout for a review or claims call: the caller's value, else `[ai.review].timeout_ms`.
 * @param {number} [explicit]
 * @returns {number}
 */
function reviewTimeout(explicit) {
  return clampTimeout(explicit || loadConfig().ai?.review?.timeout_ms)
}

// ── getAICodeReview ───────────────────────────────────────────────────────────

/**
 * Send a unified diff to an AI provider and get structured code review feedback.
 *
 * Signature is backward-compatible with the old src/ai.js function.
 * `apiKey` is accepted but ignored — the provider reads it from env directly.
 *
 * @param {object} opts
 * @param {string} opts.diff       - Unified diff text
 * @param {string} opts.prTitle    - PR title for context
 * @param {string} opts.prBody     - PR description (most impactful context — +72% F1)
 * @param {string} [opts.apiKey]   - Ignored (kept for backward compat); provider reads ANTHROPIC_API_KEY
 * @param {string} [opts.model]    - Model override
 * @param {number} [opts.timeoutMs] - Timeout override; default is [ai.review].timeout_ms
 * @param {object|string} [opts.authorHint] - Optional PR author hint for cross-model review routing
 * @param {AbortSignal} [opts.signal] - Abort cancels the call (CLI providers kill their process group); rejects with AIError 'cancelled'
 * @param {string} [opts.useProvider] - Run this review with that ready provider once; config is not changed
 * @param {(p: {id: string, displayName: string}) => void} [opts.onProvider] - Called once the provider is chosen
 * @returns {Promise<{ summary: string, suggestions: Array, coverage: { truncated: boolean, shownChars: number, totalChars: number }, secondOpinion?: { authorFamily: string, selected: string, fallback: boolean, note?: string } }>}
 *   `coverage` says how much of the diff was sent to the reviewer (the prompt is capped).
 */
export async function getAICodeReview({ diff, prTitle, prBody, apiKey: _apiKey, model, timeoutMs, authorHint, signal, useProvider, onProvider }) {
  const cancelled = () => new AIError('Review cancelled', { code: 'cancelled' })
  if (signal?.aborted) throw cancelled()
  const { provider, secondOpinion } = await selectProvider({ authorHint, useProvider })
  if (signal?.aborted) throw cancelled()
  onProvider?.({ id: provider.id, displayName: provider.displayName })

  const system = SYSTEM_PROMPT
  const { text: user, coverage } = buildReviewPrompt({ diff, prTitle, prBody })

  const startMs = Date.now()
  let result, tokensIn = null, tokensOut = null, success = false

  try {
    result = await provider.complete({
      system,
      user,
      maxTokens:  MAX_TOKENS,
      model,
      timeoutMs: reviewTimeout(timeoutMs),
      signal,
    })
    tokensIn  = result.tokensIn
    tokensOut = result.tokensOut
    success   = true
  } catch (err) {
    if (signal?.aborted) throw new AIError('Review cancelled', { code: 'cancelled', provider: provider.id, cause: err })
    throw err
  } finally {
    logAiUsage({
      provider:  provider.id,
      model:     result?.modelUsed || model || DEFAULT_MODEL,
      tokensIn,
      tokensOut,
      latencyMs: Date.now() - startMs,
      success,
    })
  }

  const parsed = parseReviewResponse(result.text)
  return { ...parsed, coverage, secondOpinion: secondOpinion || undefined }
}

// ── getAIClaims ───────────────────────────────────────────────────────────────

/**
 * Optional AI pass of the claims check (#361): ask the selected provider which claims a PR
 * title and description make. The result is only proposals; the caller anchors each one to
 * the description and checks it deterministically (src/features/prs/claims.js). Nothing the
 * model says can mark a claim verified. Usage is logged here.
 *
 * @param {object} opts
 * @param {string} opts.text        - Visible title and description lines (claimsPromptText())
 * @param {string} [opts.model]     - Model override
 * @param {number} [opts.timeoutMs] - Timeout override for CLI providers
 * @param {object|string} [opts.authorHint] - PR author hint for second-opinion routing
 * @returns {Promise<Array<{kind: string, quote: string, issue: number|null, scope: string|null, version: string|null}>>}
 */
export async function getAIClaims({ text, model, timeoutMs, authorHint }) {
  const { provider } = await selectProvider({ authorHint })
  const user = buildClaimsUserPrompt({ text, nonce: randomBytes(8).toString('hex') })

  const startMs = Date.now()
  let result, success = false
  try {
    result = await provider.complete({ system: CLAIMS_SYSTEM_PROMPT, user, maxTokens: CLAIMS_MAX_TOKENS, model, timeoutMs: reviewTimeout(timeoutMs) })
    success = true
  } finally {
    logAiUsage({
      provider:  provider.id,
      model:     result?.modelUsed || model || DEFAULT_MODEL,
      tokensIn:  result?.tokensIn ?? null,
      tokensOut: result?.tokensOut ?? null,
      latencyMs: Date.now() - startMs,
      success,
    })
  }
  return parseClaimsResponse(result.text)
}

// ── runAIChat ─────────────────────────────────────────────────────────────────

const CHAT_TIMEOUT_MS = 60_000

/**
 * Map the user's `[ai]` settings to the HTTP provider that serves tool-use
 * chat plus its connection details. Chat honours the explicit `ai.provider`
 * choice (CLI providers cannot do tool use, so auto-detection does not apply).
 * @param {object} aiConfig
 * @returns {{provider: object, conn: object}}
 */
function resolveChatProvider(aiConfig = {}) {
  const compat = aiConfig.openai_compatible || aiConfig.openaiCompatible
  switch (aiConfig.provider) {
    case 'openai':
      return { provider: openaiCompatible, conn: {
        baseUrl: (aiConfig.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/$/, ''),
        apiKey:  aiConfig.openaiApiKey,
        model:   aiConfig.model || 'gpt-4o',
      } }
    case 'ollama':
      return { provider: openaiCompatible, conn: {
        baseUrl: (aiConfig.openaiBaseUrl || 'http://localhost:11434/v1').replace(/\/$/, ''),
        apiKey:  aiConfig.openaiApiKey,
        model:   aiConfig.model || 'llama3',
      } }
    case 'openai-compatible':
      return { provider: openaiCompatible, conn: {
        baseUrl: compat?.base_url,
        apiKey:  compat?.api_key,
        model:   compat?.model,
      } }
    default:
      return { provider: anthropicApi, conn: { apiKey: aiConfig.anthropicApiKey, model: aiConfig.model || undefined } }
  }
}

/**
 * Run ONE round of a tool-capable conversation (the in-TUI assistant) through
 * the configured HTTP provider and record its usage. The caller owns the loop,
 * history and tool execution; this never executes tools. Usage is logged here,
 * once per round, and callers must not log it again. Prompts, tool payloads and
 * credentials are never logged.
 *
 * @param {object} opts
 * @param {object} opts.aiConfig   - The `[ai]` settings (provider, keys, model, ...)
 * @param {string} opts.system     - System prompt
 * @param {Array}  opts.messages   - Conversation in the selected provider's native format
 * @param {Array}  [opts.tools]    - Tool definitions ({name, description, input_schema})
 * @param {number} [opts.maxTokens]
 * @param {number} [opts.timeoutMs]
 * @param {AbortSignal} [opts.signal]
 * @returns {Promise<{message: object, text: string, toolCalls: Array<{id: string, name: string, input: object}>, toolResultMessages: (results: Array<{id: string, content: string}>) => object[]}>}
 */
export async function runAIChat({ aiConfig, system, messages, tools, maxTokens, timeoutMs, signal }) {
  const { provider, conn } = resolveChatProvider(aiConfig)
  const timeout = AbortSignal.timeout(timeoutMs || aiConfig?.openai_compatible?.timeout_ms || CHAT_TIMEOUT_MS)

  const startMs = Date.now()
  let result, success = false
  try {
    result = await provider.chat({
      ...conn,
      system,
      messages,
      tools,
      maxTokens,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    success = true
  } finally {
    logAiUsage({
      provider:  provider.id,
      model:     result?.modelUsed || conn.model || DEFAULT_MODEL,
      tokensIn:  result?.tokensIn ?? null,
      tokensOut: result?.tokensOut ?? null,
      latencyMs: Date.now() - startMs,
      success,
    })
  }
  return {
    message:   result.message,
    text:      result.text,
    toolCalls: result.toolCalls,
    toolResultMessages: provider.toolResultMessages,
  }
}

// ── listProviders ─────────────────────────────────────────────────────────────

/**
 * Return detection status for all known providers.
 * Useful for settings UI and diagnostics.
 *
 * @returns {Promise<Array<{id: string, displayName: string, available: boolean, version?: string, reason?: string, authMode?: string}>>}
 */
export async function listProviders() {
  return listProviderStatus()
}

// ── Backward-compat: re-export AIError so old code using AIError.code still works ──
// (AIError is already exported above; this comment is a marker for audit purposes)
