/**
 * pressure.js — heap pressure, checked only where work already happens (#621, D16).
 *
 * Never on a timer (#620 zero idle). A caller reads the level at a cache insert, a fetch
 * completion or a page append. At "trim" (>= 70 % of V8's heap limit) registered caches drop
 * entries that are not on screen; at "stop" (>= 85 %) list paging stops and the footer says so
 * ("Stopped at N of M (memory limit)"). Rows already shown are never dropped.
 */
import v8 from 'node:v8'

export const TRIM_AT = 0.7
export const STOP_AT = 0.85

/**
 * @param {number} used heap bytes in use
 * @param {number} limit V8 heap size limit in bytes
 * @returns {'ok'|'trim'|'stop'}
 */
export function pressureLevel(used, limit) {
  if (!(limit > 0) || !(used >= 0)) return 'ok'
  const ratio = used / limit
  if (ratio >= STOP_AT) return 'stop'
  if (ratio >= TRIM_AT) return 'trim'
  return 'ok'
}

/** @type {() => { used: number, limit: number }} */
let probe = () => {
  const h = v8.getHeapStatistics()
  return { used: h.used_heap_size, limit: h.heap_size_limit }
}

/**
 * Test hook: replace the heap reading; returns a restore function.
 * @param {() => { used: number, limit: number }} fn
 */
export function setPressureProbe(fn) {
  const prev = probe
  probe = fn
  return () => { probe = prev }
}

/** @type {Set<() => void>} */
const trimmers = new Set()

/**
 * Register a cache that can drop its entries under pressure.
 * @param {() => void} trim
 * @returns {() => void} unregister
 */
export function registerTrimmer(trim) {
  trimmers.add(trim)
  return () => { trimmers.delete(trim) }
}

/**
 * Read the pressure level. At "trim" or above every registered cache is trimmed.
 * @returns {'ok'|'trim'|'stop'}
 */
export function checkPressure() {
  const { used, limit } = probe()
  const level = pressureLevel(used, limit)
  if (level !== 'ok') for (const trim of trimmers) { try { trim() } catch { /* a cache must never break the caller */ } }
  return level
}
