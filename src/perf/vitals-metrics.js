/**
 * vitals-metrics.js - pure metric math for the TUI vitals (#597, V0). No I/O: the PTY harness
 * (test/perf/vitals.js) and the in-process tests feed it recorded events and screen states.
 */

/** Threshold bands from the decision doc: [good, needsWork]; above needsWork is poor. */
export const BANDS = {
  'FMF-cold': [1200, 2000],
  'FMF-warm': [100, 250],
  'KTF-nav': [50, 100],
  'KTF-open': [100, 200],
  'OPT-FB': [100, 250],
}

/**
 * @param {string} metric key of BANDS
 * @param {number} value ms
 * @returns {'good' | 'needs-work' | 'poor'}
 */
export function band(metric, value) {
  const [good, ok] = BANDS[metric]
  return value <= good ? 'good' : value <= ok ? 'needs-work' : 'poor'
}

/**
 * Nearest-rank percentile.
 * @param {number[]} values
 * @param {number} p 0-100
 * @returns {number} NaN for an empty list
 */
export function percentile(values, p) {
  if (!values.length) return NaN
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]
}

/**
 * CLEAR: frames carrying a full-terminal clear after first paint.
 * @param {{type: string, clear?: boolean}[]} events recorder events, in order
 * @returns {number}
 */
export function clearFrames(events) {
  let seen = false
  let n = 0
  for (const e of events) {
    if (e.type !== 'frame') continue
    if (seen && e.clear) n += 1
    seen = true
  }
  return n
}

/**
 * FLASH: transitions from data rows to a placeholder for the same view. Screens that are neither
 * (another view, an overlay) are skipped, so "list -> overlay -> list skeleton" counts one flash.
 * @param {string[]} screens screen texts in order
 * @param {(text: string) => 'data' | 'placeholder' | null} classify
 * @returns {number}
 */
export function flashCount(screens, classify) {
  let n = 0
  let prev = null
  for (const text of screens) {
    const kind = classify(text)
    if (!kind) continue
    if (prev === 'data' && kind === 'placeholder') n += 1
    prev = kind
  }
  return n
}

/**
 * REMOUNT: mounts of `view` beyond the first one.
 * @param {{type: string, view?: string}[]} events
 * @param {string} view
 * @returns {number}
 */
export function extraMounts(events, view) {
  return Math.max(0, events.filter(e => e.type === 'mount' && e.view === view).length - 1)
}

/**
 * WARM-GH: gh calls logged at or after `sinceMs` (same clock as the log's `t`).
 * @param {{t: number}[]} calls
 * @param {number} sinceMs
 * @returns {number}
 */
export function ghCallsSince(calls, sinceMs) {
  return calls.filter(c => c.t >= sinceMs).length
}

/**
 * Parse a recorder JSONL file's text.
 * @param {string} text
 * @returns {object[]}
 */
export function parseEvents(text) {
  return text.split('\n').filter(Boolean).map(line => JSON.parse(line))
}

/**
 * IDLE-WAKEUPS (#620): timer wakeups recorded in [from, to) (recorder clock), counted the way an OS
 * counts them: callbacks less than `gapMs` apart are one wakeup (a timer that renders is followed by
 * Ink's 32 ms render-throttle timer; that is the same wakeup). Each wakeup is named after its first
 * tagged callback.
 * @param {{type: string, t: number, tag?: string}[]} events recorder events
 * @param {number} from
 * @param {number} to
 * @param {number} [gapMs]
 * @returns {{ total: number, clock: number, other: number, tags: Record<string, number> }}
 */
export function idleWakeups(events, from, to, gapMs = 100) {
  const wakes = events.filter(e => e.type === 'wake' && e.t >= from && e.t < to)
  /** @type {string[][]} */
  const clusters = []
  let last = -Infinity
  for (const e of wakes) {
    if (e.t - last > gapMs) clusters.push([])
    clusters[clusters.length - 1].push(e.tag ?? '?')
    last = e.t
  }
  /** @type {Record<string, number>} */
  const tags = {}
  let clock = 0
  for (const c of clusters) {
    const name = c.find(t => t !== '?') ?? '?'
    tags[name] = (tags[name] ?? 0) + 1
    if (name === 'clock') clock += 1
  }
  return { total: clusters.length, clock, other: clusters.length - clock, tags }
}

/**
 * Total increase of a cumulative counter across ordered samples. A value that drops is a restart
 * (the counter began again at 0), so the new value is the increase since the restart. Non-finite
 * values are dropped from the series (an unreadable counter).
 * @param {Record<string, number>[]} samples
 * @param {string} key
 * @returns {number}
 */
function counterIncrease(samples, key) {
  const values = samples.map(s => s[key]).filter(Number.isFinite)
  let total = 0
  for (let i = 1; i < values.length; i += 1) {
    const step = values[i] - values[i - 1]
    total += step >= 0 ? step : values[i]
  }
  return total
}

/**
 * Per-action cost of a cumulative counter (#624): its increase over the increase in actions.
 * @param {Record<string, number>[]} samples ordered; each has `actions` and the counter under `key`
 * @param {string} key
 * @returns {number} NaN with no samples, no actions, or no finite counter
 */
function perAction(samples, key) {
  const usable = samples.filter(s => Number.isFinite(s.actions) && Number.isFinite(s[key]))
  const actions = counterIncrease(usable, 'actions')
  return actions > 0 ? counterIncrease(usable, key) / actions : NaN
}

/**
 * CPU-MS/action (#624, reported only): CPU milliseconds the app used per action.
 * @param {{cpuMs: number, actions: number}[]} samples cumulative CPU ms and actions, in order
 * @returns {number}
 */
export function cpuMsPerAction(samples) {
  return perAction(samples, 'cpuMs')
}

/**
 * BYTES/action (#624, reported only): bytes the app wrote to the terminal per action.
 * @param {{bytes: number, actions: number}[]} samples cumulative bytes and actions, in order
 * @returns {number}
 */
export function bytesPerAction(samples) {
  return perAction(samples, 'bytes')
}

/**
 * WAKEUPS/min (#624, reported only): timer wakeups per minute of elapsed time.
 * @param {{wakeups: number, t: number}[]} samples cumulative wakeups and elapsed ms, in order
 * @returns {number} NaN with fewer than two samples or no elapsed time
 */
export function wakeupsPerMinute(samples) {
  const elapsed = samples.length < 2 ? 0 : samples[samples.length - 1].t - samples[0].t
  return elapsed > 0 ? (counterIncrease(samples, 'wakeups') * 60_000) / elapsed : NaN
}
