/**
 * src/ai/error.js — AIError class definition.
 *
 * Standalone module to avoid circular imports between index.js, parse.js,
 * detect.js, and the provider modules.
 */

/**
 * Error thrown when any AI provider call fails.
 *
 * @property {string}  code     - Stable error code (see list below)
 * @property {string}  provider - Provider id that threw
 * @property {number}  [status] - HTTP status code (anthropic-api only)
 * @property {string}  [reason]  - Why the chosen provider is unavailable (provider-unavailable)
 * @property {string}  [nextStep] - One fixed sentence saying what to do about it
 * @property {Array<{provider: string, displayName: string}>} [alternatives] - Providers that are ready now
 *
 * Error codes:
 *   'no-provider'          — no provider available
 *   'provider-unavailable' — chosen provider stopped working
 *   'auth-required'        — CLI exists but not logged in / no API key
 *   'timeout'              — subprocess or HTTP call timed out
 *   'rate-limited'         — provider returned 429-equivalent
 *   'malformed-response'   — response parse failed
 *   'spawn-failed'         — execFile error (ENOENT, EACCES)
 */
export class AIError extends Error {
  /**
   * @param {string} message
   * @param {object} [opts]
   * @param {string} [opts.code]      - Stable error code
   * @param {string} [opts.provider]  - Provider id
   * @param {number} [opts.status]    - HTTP status (API provider only)
   * @param {Error}  [opts.cause]     - Underlying error
   * @param {string} [opts.reason]    - Why the provider is unavailable
   * @param {string} [opts.nextStep]  - What to do about it
   * @param {Array<{provider: string, displayName: string}>} [opts.alternatives] - Ready providers
   */
  constructor(message, { code, provider, status, cause, reason, nextStep, alternatives } = {}) {
    super(message)
    this.name     = 'AIError'
    this.code     = code     || null
    this.provider = provider || null
    this.status   = status   || null
    if (cause) this.cause = cause
    if (reason) this.reason = reason
    if (nextStep) this.nextStep = nextStep
    if (alternatives) this.alternatives = alternatives
  }
}
