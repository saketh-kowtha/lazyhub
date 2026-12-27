/**
 * src/ipc/errors.js — the closed set of IPC error codes and the one error response shape (#716, D2).
 *
 * Every failure the registry dispatcher produces is `{ id, ok: false, error: { code, message } }`. Messages are
 * fixed text chosen here: they never carry a secret, a param value or raw gh stderr.
 *
 * Two older shapes stay where they are for compatibility: auth/version/frame denials come from
 * `src/daemon/wire.js` as `{ id, ok:false, code:'E_*', error }` (shared with the daemon), and a refused write keeps
 * `error: 'writes-disabled'` so existing editors still match it (the uniform `code` rides along).
 */

/** @type {Readonly<Record<string, string>>} */
export const IPC_ERR = Object.freeze({
  UNKNOWN_METHOD: 'unknown_method',
  BAD_PARAMS: 'bad_params',
  UNAUTHORIZED: 'unauthorized',
  WRITES_DISABLED: 'writes_disabled',
  NOT_FOUND: 'not_found',
  RATE_LIMITED: 'rate_limited',
  STALE: 'stale',
  UPSTREAM: 'upstream',
  INTERNAL: 'internal',
})

export const ERROR_CODES = Object.freeze(Object.values(IPC_ERR))

/**
 * @param {string|number|null|undefined} id
 * @param {string} code one of IPC_ERR
 * @param {string} message
 */
export function errorResponse(id, code, message) {
  return { id: id ?? null, ok: false, error: { code, message } }
}

/**
 * The legacy refused-write answer, plus the uniform code.
 * @param {string|number|null|undefined} id
 */
export function writesDisabledResponse(id) {
  return {
    id: id ?? null,
    ok: false,
    error: 'writes-disabled',
    code: IPC_ERR.WRITES_DISABLED,
    message: 'Set [ipc] allow_writes = true in lazyhub.toml to reply/resolve from your editor',
  }
}
