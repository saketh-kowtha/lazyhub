/**
 * src/theme/sync-output.js — synchronized terminal output, DEC private mode 2026 (#618).
 *
 * Ink writes each frame as one stdout write, but the terminal may still paint it in pieces (tearing,
 * a flash of a half-drawn screen). Wrapping the write in begin (BSU) and end (ESU) lets a terminal
 * that supports mode 2026 present the frame at once.
 *
 * Safety rules:
 *   - Begin and end travel in the same write as the frame, so a frame can never leave the terminal
 *     in sync mode, whatever happens after it (crash, signal, resize, exit).
 *   - restoreTerminal() (src/crash.js) still writes ESU on exit, crash and SIGINT/SIGTERM once sync
 *     output was turned on, as a belt-and-braces reset.
 *   - Off when stdout is not a TTY, and off unless the terminal is on a conservative allowlist (no
 *     DECRQM probe: its reply would race Ink's stdin reader). Inside tmux or screen it stays off.
 *   - LAZYHUB_SYNC_OUTPUT=0 turns it off; LAZYHUB_SYNC_OUTPUT=1 turns it on for an unlisted terminal.
 *
 * No imports, so crash.js can read the state without loading the theme or config layer.
 */

export const BSU = '\x1b[?2026h'
export const ESU = '\x1b[?2026l'

const BSU_BUF = Buffer.from(BSU)
const ESU_BUF = Buffer.from(ESU)

/** TERM values of terminals known to implement mode 2026. */
const SYNC_TERMS = new Set(['xterm-kitty', 'xterm-ghostty', 'ghostty', 'foot', 'foot-extra', 'alacritty', 'wezterm', 'contour'])
/** TERM_PROGRAM values of terminals known to implement mode 2026. */
const SYNC_PROGRAMS = new Set(['WezTerm', 'ghostty', 'iTerm.app', 'contour'])

let active = false

/**
 * True when frames should be wrapped in BSU/ESU.
 * @param {NodeJS.ProcessEnv} [env]
 * @param {boolean} [isTTY] whether the stream that receives frames is a terminal
 * @returns {boolean}
 */
export function syncOutputSupported(env = process.env, isTTY = Boolean(process.stdout.isTTY)) {
  if (!isTTY) return false
  const flag = (env.LAZYHUB_SYNC_OUTPUT || '').trim()
  if (flag === '0') return false
  if (flag === '1') return true
  const term = env.TERM || ''
  if (term === 'dumb' || env.TMUX || env.STY || /^(screen|tmux)/.test(term)) return false
  return SYNC_TERMS.has(term) || SYNC_PROGRAMS.has(env.TERM_PROGRAM || '')
}

/**
 * Wrap a stream so every non-empty write is framed by BSU/ESU in the same write call. Returns the
 * stream itself when sync output is off for it.
 * @template {import('stream').Writable} T
 * @param {T} stdout
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {T}
 */
export function wrapSyncOutput(stdout, env = process.env) {
  if (!syncOutputSupported(env, Boolean(/** @type {any} */ (stdout).isTTY))) return stdout
  active = true
  return new Proxy(stdout, {
    get(target, prop) {
      if (prop === 'write') {
        return (chunk, ...rest) => {
          if (typeof chunk === 'string' && chunk.length > 0) return target.write(BSU + chunk + ESU, ...rest)
          if (Buffer.isBuffer(chunk) && chunk.length > 0) return target.write(Buffer.concat([BSU_BUF, chunk, ESU_BUF]), ...rest)
          return target.write(chunk, ...rest)
        }
      }
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/** True once a stream was wrapped this process: restoreTerminal() then ends sync mode on the way out. */
export function syncOutputActive() {
  return active
}

/** Test hook: forget that a stream was wrapped. */
export function resetSyncOutputForTests() {
  active = false
}
