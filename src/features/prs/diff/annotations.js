import { flattenFiles } from '../diff-parser.js'
import { sanitizeRaw, sanitizePath, truncateEllipsis } from '../../../utils.js'

/**
 * @param {any} item
 * @param {number} width
 */
export function annotationText(item, width = 80) {
  const path = truncateEllipsis(sanitizePath(item.path), Math.floor(width / 2))
  return `${path}:${Number(item.line) || '?'} · ${sanitizeRaw(item.message || item.title || item.level)}`
}

/**
 * Match only new-side coordinates. Keep the original cached patch objects clean.
 * @param {any[]} files
 * @param {any[]} items
 * @param {boolean} complete
 */
export function annotatedDiff(files, items = [], complete = true) {
  const targets = []
  const counts = new Map()
  if (!items.length) return { rows: flattenFiles(files), targets, counts }
  const byFile = new Map()
  for (const item of items) {
    const list = byFile.get(item.path) || []
    list.push(item)
    byFile.set(item.path, list)
    counts.set(item.path, list.length)
  }
  const rows = []
  const note = (item, reason) => {
    targets.push(rows.length)
    rows.push({ type: 'file-note', annotation: item, text: `${sanitizePath(item.path)}:${Number(item.line) || '?'} ${reason} · ${sanitizeRaw(item.message || item.title || item.level)}` })
  }
  for (const file of files) {
    const list = byFile.get(file.filename)
    const pending = new Map()
    const extra = []
    for (const item of list || []) {
      if (pending.has(item.line)) extra.push(item)
      else pending.set(item.line, item)
    }
    for (const row of flattenFiles([file])) {
      const item = row.newLine != null && pending.get(row.newLine)
      if (item) {
        pending.delete(row.newLine)
        targets.push(rows.length)
        rows.push({ ...row, annotation: item })
      } else rows.push(row)
    }
    for (const item of pending.values()) note(item, file.note ? 'patch unavailable' : 'outside patch')
    for (const item of extra) note(item, 'additional annotation')
    byFile.delete(file.filename)
  }
  if (complete) for (const list of byFile.values()) for (const item of list) note(item, 'outside patch')
  return { rows, targets, counts }
}

/**
 * Binary search keeps a jump independent of patch size, including wraparound.
 * @param {number[]} targets
 * @param {number} cursor
 * @param {number} direction
 */
export function nextAnnotation(targets, cursor, direction) {
  if (!targets.length) return null
  let lo = 0, hi = targets.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (targets[mid] < cursor || (direction > 0 && targets[mid] === cursor)) lo = mid + 1
    else hi = mid
  }
  return direction > 0 ? targets[lo] ?? targets[0] : targets[lo - 1] ?? targets.at(-1)
}
