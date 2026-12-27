/**
 * src/ipc/ratelimit.js — pure token bucket for IPC writes (#716 P4b, D3.4).
 *
 * Data in, data out over an injected clock: no timers, no Date.now(). The shell (src/ipc.js) keeps one bucket per
 * connection and passes `now`. A bucket holds up to `limit` tokens and refills continuously at `limit` per window.
 */

export const DEFAULT_WRITES_PER_MINUTE = 30
export const WINDOW_MS = 60_000

/** @typedef {{ tokens: number, at: number }} Bucket */

/**
 * A full bucket.
 * @param {number} now ms
 * @param {number} [limit]
 * @returns {Bucket}
 */
export const newBucket = (now, limit = DEFAULT_WRITES_PER_MINUTE) => ({ tokens: limit, at: now })

/**
 * Try to spend one token. Never mutates `bucket`. A clock that moves backwards refills nothing.
 * @param {Bucket} bucket
 * @param {number} now ms
 * @param {{ limit?: number, windowMs?: number }} [o]
 * @returns {{ allowed: boolean, bucket: Bucket, retryAfterMs: number }}
 */
export function take(bucket, now, { limit = DEFAULT_WRITES_PER_MINUTE, windowMs = WINDOW_MS } = {}) {
  const perMs = limit / windowMs
  const elapsed = Math.max(0, now - bucket.at)
  const tokens = Math.min(limit, bucket.tokens + elapsed * perMs)
  const at = Math.max(now, bucket.at)
  if (tokens >= 1) return { allowed: true, bucket: { tokens: tokens - 1, at }, retryAfterMs: 0 }
  return { allowed: false, bucket: { tokens, at }, retryAfterMs: Math.ceil((1 - tokens) / perMs) }
}
