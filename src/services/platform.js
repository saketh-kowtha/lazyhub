/**
 * src/services/platform.js — the only place UI code reaches the host OS.
 *
 * Browser, clipboard and external-editor launches live here (#470, #479) so
 * every caller shares one implementation, one URL allow-list, and one seam that
 * tests can mock (`vi.mock('../services/platform.js')`) instead of launching a
 * real browser or editor. Arguments are always arrays; nothing goes through a shell.
 */

import { execa } from 'execa'
import { spawnSync } from 'child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

export { openInEditor, editorLabel } from '../editor.js'

/**
 * True for an absolute http(s) URL. Anything else (file:, javascript:, a bare
 * path, an option-looking string) is refused before a process is spawned.
 * @param {unknown} url
 * @returns {url is string}
 */
export function isOpenableUrl(url) {
  if (typeof url !== 'string' || !url || /[\0\r\n]/.test(url)) return false
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * Open a URL in the default browser.
 * @param {string} url
 * @returns {Promise<boolean>} true when the opener was launched; false when the URL was refused or the opener failed
 */
export async function openUrl(url) {
  if (!isOpenableUrl(url)) return false
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
  try {
    await execa(cmd, [url])
    return true
  } catch {
    return false
  }
}

/**
 * Run a command the user configured for a custom pane (`[[panes]] command`).
 * `args` is an already-split argv array; it is never passed through a shell.
 * @param {string[]} args argv, program first
 * @returns {Promise<{ exitCode: number, stdout: string, stderr: string }>}
 */
export async function runConfiguredCommand(args) {
  const [bin, ...rest] = args
  const r = await execa(bin, rest, { reject: false })
  return { exitCode: r.exitCode ?? 1, stdout: String(r.stdout ?? ''), stderr: String(r.stderr ?? '') }
}

/**
 * Clipboard commands to try, in order, for this platform.
 * @returns {Array<[string, string[]]>}
 */
function clipboardCommands() {
  if (process.platform === 'darwin') return [['pbcopy', []]]
  if (process.platform === 'win32') return [['clip', []]]
  return [['xclip', ['-selection', 'clipboard']], ['xsel', ['--clipboard', '--input']]]
}

/**
 * Copy text to the system clipboard with the platform's native tool.
 * @param {string} text
 * @returns {Promise<boolean>} true when a clipboard tool accepted the text
 */
export async function copyToClipboard(text) {
  for (const [cmd, args] of clipboardCommands()) {
    try {
      await execa(cmd, args, { input: String(text) })
      return true
    } catch { /* try the next tool */ }
  }
  return false
}

/**
 * Round-trip `initial` through $EDITOR/$VISUAL in a private temp file and wait
 * for the editor to exit. Blocking on purpose: a terminal editor takes over the
 * tty, so Ink must not be reading stdin meanwhile.
 *
 * @param {string} initial
 * @param {{ filename?: string, altScreen?: boolean }} [opts] altScreen (default true) leaves and re-enters the alternate screen around the editor
 * @returns {{ ok: boolean, text: string }} ok=false (text = initial) when the editor is unusable or exits non-zero
 */
export function editTextInEditor(initial, { filename = 'compose.md', altScreen = true } = {}) {
  const raw = process.env.EDITOR || process.env.VISUAL || 'vi'
  if (!raw || /[\0\n\r]/.test(raw)) return { ok: false, text: initial }
  const [editorBin, ...editorArgs] = raw.split(/\s+/).filter(Boolean)
  let tmpDir
  try {
    tmpDir = mkdtempSync(join(tmpdir(), 'lazyhub-'))
    const tmp = join(tmpDir, filename)
    writeFileSync(tmp, initial || '', { mode: 0o600 })
    if (altScreen) process.stdout.write('\x1b[?1049l')
    const result = spawnSync(editorBin, [...editorArgs, tmp], { stdio: 'inherit' })
    if (altScreen) process.stdout.write('\x1b[?1049h\x1b[H')
    if (result.status !== 0) return { ok: false, text: initial }
    return { ok: true, text: readFileSync(tmp, 'utf8') }
  } catch {
    return { ok: false, text: initial }
  } finally {
    try { if (tmpDir) rmSync(tmpDir, { recursive: true, force: true }) } catch { /* best effort */ }
  }
}

/**
 * Run an editor on a file the user owns and wait for it to exit. Same terminal hand-over as
 * `editTextInEditor` (leave and re-enter the alternate screen, inherited stdio), but the file is
 * edited in place and nothing is copied. `cmd` and `args` are an argument array; no shell.
 * @param {string} cmd editor program
 * @param {string[]} args its arguments, ending with the file
 * @returns {{ ok: boolean, error?: string }} ok=false when the editor could not start or exited non-zero
 */
export function runEditorBlocking(cmd, args) {
  process.stdout.write('\x1b[?1049l')
  try {
    const result = spawnSync(cmd, args, { stdio: 'inherit' })
    if (result.error) return { ok: false, error: result.error.message }
    return result.status === 0 ? { ok: true } : { ok: false, error: `${cmd} exited with status ${result.status ?? result.signal}` }
  } catch (err) {
    return { ok: false, error: /** @type {Error} */ (err).message }
  } finally {
    process.stdout.write('\x1b[?1049h\x1b[H')
  }
}

/**
 * Run a package-manager command with the terminal's stdio, as an argument array (never a shell), and
 * resolve with its exit code. Throws when the program cannot be started (for example not installed).
 * Used only by `lazyhub update`, for a command chosen from a fixed list (#892).
 * @param {string} cmd
 * @param {string[]} args
 * @returns {Promise<{exitCode: number}>}
 */
export async function runInherited(cmd, args) {
  const result = await execa(cmd, args, { stdio: 'inherit', reject: false })
  if (typeof result.exitCode !== 'number') throw new Error(result.shortMessage || result.message || `could not run ${cmd}`)
  return { exitCode: result.exitCode }
}
