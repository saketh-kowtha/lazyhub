/**
 * drafts-view.js - pure helpers for the drafts list (#801, part of #775). No React, no I/O.
 *
 * A draft names a file, a line and a side. The diff it was written against may have changed since
 * (new push, rebase), so each draft is placed against the diff on screen and is never dropped:
 *   ok        the row is in the loaded patch (index into `rows`)
 *   loading   the file is listed but its patch is not loaded yet (or the file list is still paging)
 *   unplaced  the file is in the diff but GitHub shows no patch for it, so a line cannot be placed
 *   outdated  the file or the line is no longer in the diff
 */

import { NOTES } from './files.js'
import { sanitizeRaw, sanitizePath, stripAnsi } from '../../../utils.js'

/** Draft rows the sheet shows at once; the rest is reached by scrolling (D16, any count). */
export const LIST_ROWS = 3

const targetKey = (path, side, line) => `${path}\0${side}\0${line}`

/**
 * Index the loaded rows that carry a draft's target, in one pass over `rows`.
 * @param {object[]} rows diff rows
 * @param {Set<string>} paths files that have drafts
 * @returns {Map<string, number>} target key -> first row index
 */
export function indexTargets(rows, paths) {
  const map = new Map()
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i]
    if (!r.filename || !paths.has(r.filename)) continue
    const line = r.type === 'del' ? r.oldLine : r.newLine
    if (line == null) continue
    const k = targetKey(r.filename, r.type === 'del' ? 'LEFT' : 'RIGHT', line)
    if (!map.has(k)) map.set(k, i)
  }
  return map
}

/**
 * Where each draft sits in the diff now.
 * @param {object[]} drafts
 * @param {{ rows: object[], files: object[], listComplete: boolean }} diff
 * @returns {{ draft: object, state: 'ok'|'loading'|'unplaced'|'outdated', index?: number }[]}
 */
export function placeDrafts(drafts, { rows, files, listComplete }) {
  const byPath = new Map(files.map(f => [f.filename, f]))
  const targets = indexTargets(rows, new Set(drafts.map(d => d.path)))
  return drafts.map(draft => {
    const file = byPath.get(draft.path)
    if (!file) return { draft, state: listComplete ? 'outdated' : 'loading' }
    if (file.note) {
      if (file.note === NOTES.loading) return { draft, state: 'loading' }
      return { draft, state: file.note === NOTES.missing ? 'outdated' : 'unplaced' }
    }
    const index = targets.get(targetKey(draft.path, draft.side, draft.line))
    return index == null ? { draft, state: 'outdated' } : { draft, state: 'ok', index }
  })
}

/**
 * Index of the draft to select first: the first one on the cursor's line, else 0.
 * @param {object[]} drafts
 * @param {object|undefined} row the diff row under the cursor
 */
export function startIndex(drafts, row) {
  if (!row?.filename) return 0
  const line = row.type === 'del' ? row.oldLine : row.newLine
  const i = drafts.findIndex(d => d.path === row.filename && d.line === line)
  return i < 0 ? 0 : i
}

/**
 * "3m", "5h", "2d" since an ISO time; '' when unusable.
 * @param {string} iso
 * @param {number} [now]
 */
export function shortAge(iso, now = Date.now()) {
  const ms = now - Date.parse(iso)
  if (!Number.isFinite(ms) || ms < 0) return ''
  const s = Math.floor(ms / 1000)
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

/**
 * First non-empty line of a draft body, cleaned for display (control characters out, entities left alone).
 * @param {string} body
 */
export function firstLine(body) {
  const line = String(body ?? '').split('\n').find(l => l.trim()) || ''
  return sanitizeRaw(line) // no entity decoding: a draft is the user's own text, shown as typed
}

/**
 * The stored body for the editor: byte-identical except C0/C1 control characters other than newline and
 * tab, which the shared cleanup removes so stored text can never drive the terminal.
 * @param {string} body
 */
export function editableBody(body) {
  return stripAnsi(String(body ?? ''))
}

/** The GitHub host drafts are stored under. */
export function draftHost() {
  return process.env.GH_HOST || 'github.com'
}

/**
 * `path:line L|R`, the path cut from the left so the file name survives.
 * @param {object} draft
 * @param {number} [maxPath] columns the path may take
 */
export function draftLocation(draft, maxPath = 28) {
  const p = sanitizePath(draft.path)
  const path = p.length > maxPath ? `…${p.slice(p.length - maxPath + 1)}` : p
  return `${path}:${draft.line} ${draft.side === 'LEFT' ? 'L' : 'R'}`
}
