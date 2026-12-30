/**
 * src/ai/detect.js — Provider auto-detection and selection.
 *
 * Phase 1 priority: claude-code → anthropic-api
 * (codex → gemini-cli added in Phase 2)
 *
 * Override mechanisms (in order of precedence):
 *  1. LAZYHUB_AI_PROVIDER env var — hardest override, useful for CI
 *  2. [ai.review].provider, then the legacy [defaults].ai_provider (#900)
 *  3. Default priority list below ("auto")
 *
 * Detection results are cached in-module for the session lifetime.
 * Call clearDetectionCache() in tests to reset.
 */

import * as claudeCode   from './providers/claude-code.js'
import * as codex        from './providers/codex.js'
import * as geminiCli    from './providers/gemini-cli.js'
import * as anthropicApi from './providers/anthropic-api.js'
import * as openaiCompatible from './providers/openai-compatible.js'
import { AIError } from './error.js'
import { loadConfig } from '../config/loader.js'

// ── Phase 2 priority list ─────────────────────────────────────────────────────
// Ordered: first available wins. CLI providers beat key-based so users with the
// CLI logged in get zero-config behaviour.

const PROVIDERS = [claudeCode, codex, geminiCli, anthropicApi, openaiCompatible]
const PROVIDER_FAMILY = {
  'claude-code': 'claude',
  'anthropic-api': 'claude',
  codex: 'codex',
  'gemini-cli': 'gemini',
  'openai-compatible': 'openai',
}

/**
 * @type {Array<{provider: object, result: {available: boolean, version?: string, reason?: string, authMode?: string}}>|null}
 */
let _detectionCache = null

/**
 * Clear the in-memory detection cache (primarily for tests).
 */
export function clearDetectionCache() {
  _detectionCache = null
}

/**
 * Infer an AI/coding-agent family from a PR author hint.
 *
 * @param {object|string} authorHint
 * @returns {string|null}
 */
export function detectAuthorFamily(authorHint) {
  const login = String(authorHint?.login || authorHint || '').toLowerCase()
  if (!login) return null
  if (login.includes('copilot')) return 'copilot'
  if (login.startsWith('claude') || login.includes('anthropic')) return 'claude'
  if (login.startsWith('codex') || login.includes('openai')) return 'codex'
  if (login.startsWith('gemini') || login.includes('google-labs')) return 'gemini'
  return null
}

/**
 * Return the model family for a provider module.
 *
 * @param {object} provider
 * @returns {string|null}
 */
function familyForProvider(provider) {
  return PROVIDER_FAMILY[provider?.id] || provider?.id || null
}

async function selectMappedSecondOpinion(config, authorFamily, fallbackProvider) {
  const secondOpinion = config.ai?.second_opinion || {}
  if (secondOpinion.enabled === false || !authorFamily) return { provider: fallbackProvider, secondOpinion: null }
  const mappedId = secondOpinion.map?.[authorFamily]
  const allResults = await detectAll()
  const mapped = mappedId ? allResults.find(({ provider }) => provider.id === mappedId) : null
  const differentAvailable = allResults.find(({ provider, result }) =>
    result.available &&
    provider.id !== 'openai-compatible' &&
    familyForProvider(provider) !== authorFamily
  )
  const picked = mapped?.result?.available ? mapped : differentAvailable
  if (!picked) {
    return {
      provider: fallbackProvider,
      secondOpinion: {
        authorFamily,
        selected: fallbackProvider.id,
        fallback: true,
        note: 'second opinion fallback: no different configured provider available',
      },
    }
  }
  return {
    provider: picked.provider,
    secondOpinion: {
      authorFamily,
      selected: picked.provider.id,
      fallback: false,
    },
  }
}

/**
 * Run detection on all providers and return results.
 * Results are cached for the session after the first call.
 *
 * @returns {Promise<Array<{provider: object, result: object}>>}
 */
async function detectAll() {
  if (_detectionCache) return _detectionCache

  const results = await Promise.all(
    PROVIDERS.map(async p => {
      const result = await p.detect()
      return { provider: p, result }
    })
  )

  _detectionCache = results
  return results
}

// Choices the settings schema accepts that this build has no provider module for yet.
const NOT_BUILT_IN = { agy: 'agy is not supported by this lazyhub build yet' }

// One fixed next step per provider; CLI output never reaches these strings.
const NEXT_STEP = {
  'claude-code': 'Run `claude setup-token` and export CLAUDE_CODE_OAUTH_TOKEN, or set ANTHROPIC_API_KEY',
  codex: 'Set CODEX_API_KEY, or run `lazyhub ai login enable codex` after `codex login`',
  'gemini-cli': 'Set GEMINI_API_KEY, or run `lazyhub ai login enable gemini-cli`',
  'anthropic-api': 'Save a key in [ai].anthropic_api_key or set ANTHROPIC_API_KEY',
  'openai-compatible': 'Fill in [ai.openai_compatible] base_url and model',
  agy: 'Pick another provider for now',
}

/**
 * Which provider the user asked for.
 * Precedence: LAZYHUB_AI_PROVIDER, `[ai.review].provider`, then the legacy `[defaults].ai_provider`
 * (set by the user's file; the old shipped value "claude-code" is not a choice, it is what auto picks).
 *
 * @param {Record<string, any>} config
 * @returns {{id: string|null, fallback: boolean}} id is null for "auto"
 */
function requestedReviewProvider(config) {
  const review = config.ai?.review || {}
  const fallback = review.fallback === true
  if (process.env.LAZYHUB_AI_PROVIDER) return { id: process.env.LAZYHUB_AI_PROVIDER, fallback }
  if (review.provider && review.provider !== 'auto') return { id: review.provider, fallback }
  const legacy = config.defaults?.ai_provider
  if (legacy && legacy !== 'claude-code') return { id: legacy, fallback }
  return { id: null, fallback }
}

/**
 * Providers that are ready now, for the "use X instead" part of an unavailable error.
 * @returns {Promise<Array<{provider: string, displayName: string}>>}
 */
async function readyAlternatives() {
  const all = await detectAll()
  return all
    .filter(({ provider, result }) => provider.id !== 'openai-compatible' && result.available)
    .map(({ provider }) => ({ provider: provider.id, displayName: provider.displayName }))
}

/**
 * The structured error for an explicit choice that cannot run.
 * @param {string} id
 * @param {string} displayName
 * @param {string} reason
 * @returns {Promise<AIError>}
 */
async function unavailable(id, displayName, reason) {
  const alternatives = await readyAlternatives()
  const ready = alternatives.length ? ` (ready now: ${alternatives.map(a => a.provider).join(', ')})` : ''
  const nextStep = `${NEXT_STEP[id] || 'Fix it'}, or set [ai.review].provider = "auto"${ready}`
  return new AIError(
    `${displayName} is not ready: ${reason}. ${nextStep}`,
    { code: 'provider-unavailable', provider: id, reason, nextStep, alternatives }
  )
}

/**
 * Select the provider for a review.
 *
 * An explicit choice (env, `[ai.review].provider`, legacy alias) is honoured or fails with the
 * reason: no silent switch to another provider unless `[ai.review].fallback = true`. Only "auto"
 * walks the priority list and applies second-opinion routing.
 *
 * @param {object} [root0]
 * @param {object|string} [root0.authorHint]
 * @param {string} [root0.useProvider] one-off choice ("use X once"): that provider if it is ready now,
 *   else the same structured error; the config is never read for it or written
 * @returns {Promise<{provider: object, secondOpinion: object|null}>}
 * @throws {AIError} code 'no-provider' (nothing ready, or unknown id) or 'provider-unavailable'
 *   (with reason, nextStep and alternatives)
 */
export async function selectProvider({ authorHint, useProvider } = {}) {
  if (useProvider) {
    const p = PROVIDERS.find(p => p.id === useProvider && p.id !== 'openai-compatible')
    if (!p) throw new AIError(`AI provider "${useProvider}" is not known`, { code: 'no-provider' })
    const detection = await p.detect()
    if (!detection.available) throw await unavailable(p.id, p.displayName, detection.reason || 'unknown reason')
    return { provider: p, secondOpinion: null }
  }
  const config = loadConfig()
  const { id: forced, fallback } = requestedReviewProvider(config)
  if (forced) {
    const p = PROVIDERS.find(p => p.id === forced)
    if (!p && !NOT_BUILT_IN[forced]) {
      throw new AIError(
        `AI provider "${forced}" is not known (supported: ${PROVIDERS.map(p => p.id).join(', ')})`,
        { code: 'no-provider' }
      )
    }
    const detection = p ? await p.detect() : { available: false, reason: NOT_BUILT_IN[forced] }
    if (p && detection.available) return { provider: p, secondOpinion: null }
    if (!fallback) {
      throw await unavailable(forced, p?.displayName || forced, detection.reason || 'unknown reason')
    }
  }


  const allResults = await detectAll()
  const winner = allResults.find(({ provider, result }) => provider.id !== 'openai-compatible' && result.available)
  if (!winner) {
    throw new AIError(
      'No AI provider available. Install Claude Code, Codex, or Gemini CLI — or set ANTHROPIC_API_KEY.',
      { code: 'no-provider' }
    )
  }

  return selectMappedSecondOpinion(config, detectAuthorFamily(authorHint), winner.provider)
}

/**
 * The plain state of a provider for the review error panel, from its detection result.
 * @param {{available: boolean, reason?: string}} status
 * @returns {'ready'|'not installed'|'not logged in'|'disabled'}
 */
export function providerState({ available, reason }) {
  if (available) return 'ready'
  const r = String(reason || '')
  if (/not found on PATH/i.test(r)) return 'not installed'
  if (/is empty|not enabled|disabled/i.test(r)) return 'disabled'
  return 'not logged in'
}

/**
 * Return a summary of all providers and their detection status.
 * Useful for the settings UI and `listProviders()` in index.js.
 *
 * @returns {Promise<Array<{id: string, displayName: string, available: boolean, version?: string, reason?: string, authMode?: string}>>}
 */
export async function listProviderStatus() {
  const allResults = await detectAll()
  return allResults.map(({ provider, result }) => ({
    id:          provider.id,
    displayName: provider.displayName,
    available:   result.available,
    version:     result.version,
    reason:      result.reason,
    authMode:    result.authMode,
    state:       providerState(result),
  }))
}
