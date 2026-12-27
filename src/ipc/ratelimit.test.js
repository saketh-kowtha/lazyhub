import { describe, expect, it } from 'vitest'
import { DEFAULT_WRITES_PER_MINUTE, newBucket, take } from './ratelimit.js'

// Spend `n` tokens at one instant.
const spend = (bucket, now, n) => {
  let b = bucket
  let last
  for (let i = 0; i < n; i += 1) { last = take(b, now); b = last.bucket }
  return { bucket: b, last }
}

describe('token bucket (pure)', () => {
  it('allows the default 30 writes at once and refuses the 31st', () => {
    expect(DEFAULT_WRITES_PER_MINUTE).toBe(30)
    const { bucket, last } = spend(newBucket(0), 0, 30)
    expect(last.allowed).toBe(true)
    const next = take(bucket, 0)
    expect(next.allowed).toBe(false)
    expect(next.retryAfterMs).toBe(2000)
  })

  it('refills continuously: one token per two seconds at 30/min', () => {
    const { bucket } = spend(newBucket(0), 0, 30)
    expect(take(bucket, 1999).allowed).toBe(false)
    expect(take(bucket, 2000).allowed).toBe(true)
  })

  it('never exceeds the limit however long it idles', () => {
    const { bucket } = spend(newBucket(0), 0, 30)
    const idle = take(bucket, 10 * 60_000)
    expect(idle.bucket.tokens).toBe(29)
    expect(spend(newBucket(0), 10 * 60_000, 31).last.allowed).toBe(false)
  })

  it('does not mutate its input and ignores a clock that goes backwards', () => {
    const b = Object.freeze({ tokens: 0.5, at: 1000 })
    const r = take(b, 500)
    expect(b).toEqual({ tokens: 0.5, at: 1000 })
    expect(r.allowed).toBe(false)
    expect(r.bucket.at).toBe(1000)
  })

  it('honours a custom limit and window', () => {
    const o = { limit: 2, windowMs: 1000 }
    let b = newBucket(0, 2)
    for (let i = 0; i < 2; i += 1) b = take(b, 0, o).bucket
    expect(take(b, 0, o).allowed).toBe(false)
    expect(take(b, 500, o).allowed).toBe(true)
  })
})
