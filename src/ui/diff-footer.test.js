import { describe, expect, it } from 'vitest'
import { contextFooterHints } from './actions.js'
import { fitFooterKeys } from '../components/FooterKeys.jsx'

describe('diff footer priority', () => {
  const hints = contextFooterHints('prs', 'diff', {})
  const at = width => fitFooterKeys(hints, width).regular.map(h => h.id)

  it('keeps back and next file at every narrow width, however many hints the diff gains', () => {
    for (let width = 60; width <= 120; width++) {
      expect(at(width), `width ${width}`).toContain('app.back')
      expect(at(width), `width ${width}`).toContain('diff.next-file')
    }
  })

  it('drops annotation, then find, then next thread before the tree and split hints', () => {
    for (let width = 60; width <= 200; width++) {
      const shown = at(width)
      if (shown.includes('diff.next-annotation')) expect(shown, `width ${width}`).toContain('list.search')
      if (shown.includes('list.search')) expect(shown, `width ${width}`).toContain('diff.next-thread')
      if (shown.includes('diff.next-thread')) expect(shown, `width ${width}`).toContain('diff.split')
      if (shown.includes('diff.split')) expect(shown, `width ${width}`).toContain('diff.tree')
    }
  })
})
