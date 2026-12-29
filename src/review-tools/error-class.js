/**
 * src/review-tools/error-class.js - the one place that maps a failure to `error.class` (#825),
 * the stable agent-facing classifier of every `--json` error:
 *
 *   invalid_args | auth | forbidden | not_found | rate_limited | network | internal
 *
 * `error.code` keeps the finer, older vocabulary (INVALID_*, GITHUB_ERROR, SETUP, ...). The class
 * comes from the `kind` executor/classify.js already assigns to a failed gh call, or, without a
 * kind, from the code. There is no second classifier: unknown input is `internal`.
 */

import { classifyGhFailure } from '../executor.js'
import { sanitizeRaw } from '../utils-core.js'

export const ERROR_CLASSES = Object.freeze(['invalid_args', 'auth', 'forbidden', 'not_found', 'rate_limited', 'network', 'internal'])

/** classifyGhFailure() kind -> class. */
const KIND_CLASS = Object.freeze({
  not_signed_in: 'auth',
  sso: 'auth',
  scope: 'forbidden',
  forbidden: 'forbidden',
  repo_not_found: 'not_found',
  not_found: 'not_found',
  rate_limit: 'rate_limited',
  secondary_limit: 'rate_limited',
  offline: 'network',
  wrong_host: 'invalid_args',
  gh_missing: 'internal',
  gh_too_old: 'internal',
  schema: 'internal',
  unknown: 'internal',
})

/**
 * @param {string} code an error code (ERROR_CODES)
 * @param {string} [kind] the classifyGhFailure() kind, when there is one
 * @returns {string} one of ERROR_CLASSES
 */
export function errorClass(code, kind) {
  if (kind && Object.hasOwn(KIND_CLASS, kind)) return KIND_CLASS[/** @type {keyof typeof KIND_CLASS} */ (kind)]
  if (code === 'SETUP') return 'auth'
  if (code === 'UNKNOWN_TOOL' || String(code).startsWith('INVALID_')) return 'invalid_args'
  return 'internal'
}

/**
 * The error part of a failure from a command that has no ReviewToolError: `{code, class, message}`
 * plus `kind` / `fix` / `hint` for a failed gh call.
 * @param {any} err
 * @returns {Record<string, any>}
 */
export function githubFailureError(err) {
  const f = classifyGhFailure(err)
  return {
    code: 'GITHUB_ERROR',
    class: errorClass('GITHUB_ERROR', f.kind),
    message: sanitizeRaw(f.cause),
    kind: f.kind,
    ...(f.fix ? { fix: sanitizeRaw(f.fix) } : {}),
    ...(f.fixHint ? { hint: sanitizeRaw(f.fixHint) } : {}),
  }
}

/**
 * One JSON error document line for a non-review `--json` command.
 * @param {string} code
 * @param {string} message
 * @param {Record<string, any>} [extra] a prebuilt error (githubFailureError) wins
 * @returns {string}
 */
export function jsonErrorLine(code, message, extra) {
  const error = extra ?? { code, class: errorClass(code), message: sanitizeRaw(message) }
  return `${JSON.stringify({ schema_version: 1, error })}\n`
}
