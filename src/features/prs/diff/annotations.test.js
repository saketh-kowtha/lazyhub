import { expect, it } from 'vitest'
import { annotatedDiff, annotationText, nextAnnotation } from './annotations.js'

it('keeps duplicate and out-of-diff annotations without marking deleted lines', () => {
  const file = { filename: 'a', lines: [{ type: 'del', oldLine: 1 }, { type: 'add', newLine: 1 }] }
  const items = [{ path: 'a', line: 1, message: 'one' }, { path: 'a', line: 1, message: 'two' }, { path: 'missing', line: 9, message: 'three' }]
  const { rows, targets } = annotatedDiff([file], items, true)
  expect(rows[1].annotation).toBeUndefined()
  expect(rows[2].annotation).toBe(items[0])
  expect(targets.map(i => rows[i].annotation.message)).toEqual(['one', 'two', 'three'])
  expect(rows.at(-1).text).toContain('missing:9')
  expect(file.lines[1].annotation).toBeUndefined()
})

it('reserves message space on long paths and keeps log entities literal', () => {
  const text = annotationText({ path: 'a/'.repeat(70), line: 7, message: 'expected &amp;lt;' }, 60)
  expect(text).toContain('expected &amp;lt;')
  expect(text.length).toBeLessThanOrEqual(60)
})

it('budgets 1,000 jumps across 100,000 targets at 50 ms', () => {
  const targets = Array.from({ length: 100000 }, (_, i) => i * 2)
  const start = performance.now()
  let sum = 0
  for (let i = 0; i < 1000; i++) sum += nextAnnotation(targets, i * 200, 1)
  expect(sum).toBe(99902000)
  expect(performance.now() - start).toBeLessThan(50)
})
