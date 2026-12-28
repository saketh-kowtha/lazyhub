import { expect, it } from 'vitest'
import { estimateReview, estimateText } from './estimate.js'

const file = (path, additions = 0, deletions = 0) => ({ path, additions, deletions })

it('weights additions, deletions and files, rounding once', () => {
  const files = Array.from({ length: 18 }, (_, i) => file('src/' + i, 10, i ? 0 : 232))
  expect(estimateText(estimateReview(files), 78)).toBe('estimate 412 lines · 18 files · ~25 min')
  expect(estimateReview([file('a')]).minutes).toBe(1)
})

it('counts lockfiles once even inside generated output and respects extra globs', () => {
  const stats = estimateReview([file('dist/yarn.lock', 900), file('a.pb.go', 800), file('schema/cache.json', 700)], ['schema/**'])
  expect(stats).toEqual({ lines: 0, files: 0, generated: 2, locks: 1, minutes: 0 })
  expect(estimateText(stats, 48)).toContain('2 gen · 1 lock')
})

it('rejects missing counts instead of guessing zero', () => {
  expect(estimateReview([{ path: 'x', additions: 1 }])).toBeNull()
})
