import { describe, it, expect } from 'vitest'
import { CHROME_ROWS, bodyRows, overlayRows, contentRows, draftNotesHeight, threadHeight, fitWindow } from './rows-budget.js'

const none = { ciRow: false, annotationRow: false, evidenceRow: false }

describe('contentRows: the body takes every row nothing else uses', () => {
  it('holds nothing back for a composer that is not open', () => {
    expect(contentRows({ terminalRows: 24, ...none, overlay: overlayRows({}) })).toBe(24 - CHROME_ROWS)
    expect(contentRows({ terminalRows: 40, ...none, overlay: 0 })).toBe(40 - CHROME_ROWS)
  })

  it('gives the composer its rows only while it is open, and they come back when it closes', () => {
    const open = overlayRows({ compose: { mode: 'draft', body: '' } })
    expect(open).toBe(5)
    expect(contentRows({ terminalRows: 24, ...none, overlay: open })).toBe(24 - CHROME_ROWS - 5)
    expect(contentRows({ terminalRows: 24, ...none, overlay: overlayRows({ compose: null }) })).toBe(24 - CHROME_ROWS)
  })

  it('a longer body grows the composer by its lines, up to the cap', () => {
    expect(overlayRows({ compose: { mode: 'draft', body: 'a\nb\nc' } })).toBe(overlayRows({ compose: { mode: 'draft', body: '' } }) + 2)
    expect(bodyRows('1\n2\n3\n4\n5\n6\n7\n8\n9')).toBe(6)
  })

  it('counts the strips and the other prompts, and never drops below three rows', () => {
    expect(contentRows({ terminalRows: 30, ciRow: true, annotationRow: true, evidenceRow: true, overlay: 0 })).toBe(30 - CHROME_ROWS - 3)
    expect(overlayRows({ findActive: true })).toBe(3)
    expect(overlayRows({ findQuery: 'x' })).toBe(1)
    expect(overlayRows({ gotoActive: true })).toBe(3)
    expect(contentRows({ terminalRows: 8, ...none, overlay: 20 })).toBe(3)
  })
})

describe('fitWindow: rows with boxes under them still leave the cursor on screen', () => {
  const plain = () => 0

  it('is the plain slice when no row has a box', () => {
    expect(fitWindow(100, 10, 12, 20, plain)).toEqual({ start: 10, end: 30 })
  })

  it('ends the slice where the boxes use up the height', () => {
    const extra = i => (i === 11 ? 5 : 0)
    expect(fitWindow(100, 10, 10, 10, extra)).toEqual({ start: 10, end: 15 })
  })

  it('moves the start down when the boxes would push the cursor row off the bottom', () => {
    const extra = i => (i === 11 ? 5 : 0)
    const { start, end } = fitWindow(100, 10, 18, 10, extra)
    expect(start).toBeGreaterThan(10)
    expect(end).toBeGreaterThan(18)
    let used = 0
    for (let i = start; i < end; i += 1) used += 1 + extra(i)
    expect(used).toBeLessThanOrEqual(10)
  })

  it('always draws one row, even one taller than the height', () => {
    expect(fitWindow(5, 2, 2, 3, () => 10)).toEqual({ start: 2, end: 3 })
    expect(fitWindow(0, 0, 0, 3, plain)).toEqual({ start: 0, end: 0 })
  })
})

describe('box heights', () => {
  it('draft notes: border, a title and up to four body lines per draft, three drafts, a more row', () => {
    expect(draftNotesHeight(null)).toBe(0)
    expect(draftNotesHeight([{ body: 'one' }])).toBe(2 + 1 + 1)
    expect(draftNotesHeight([{ body: 'a\nb\nc\nd\ne\nf' }])).toBe(2 + 1 + 4 + 1)
    expect(draftNotesHeight([{ body: 'x' }, { body: 'x' }, { body: 'x' }, { body: 'x' }])).toBe(2 + 3 * 2 + 1)
  })

  it('a thread: border, then per comment a header, its lines and a spacer; a reply has no spacer', () => {
    expect(threadHeight([])).toBe(0)
    expect(threadHeight([{ id: 1, body: 'hi' }])).toBe(2 + 1 + 1 + 1)
    expect(threadHeight([{ id: 1, body: 'hi' }, { id: 2, inReplyToId: 1, body: 'a\nb' }])).toBe(2 + 3 + 3)
  })
})
