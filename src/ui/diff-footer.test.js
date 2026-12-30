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

  it('keeps `c draft` longer than find, find file, split, tree and next thread', () => {
    for (let width = 60; width <= 200; width++) {
      const shown = at(width)
      for (const id of ['list.search', 'diff.file-jump', 'diff.split', 'diff.tree', 'diff.next-thread']) {
        if (shown.includes(id)) expect(shown, `width ${width} has ${id}`).toContain('diff.comment')
      }
    }
    expect(at(80)).toContain('diff.comment')
  })

  it('lists the tree keys while the tree has focus, not the patch keys', () => {
    const tree = contextFooterHints('prs', 'diff', { treeFocus: true })
    const ids = tree.map(h => h.id)
    expect(ids).toEqual(expect.arrayContaining(['diff.tree-open', 'diff.tree-close', 'diff.viewed', 'diff.explorer-focus']))
    expect(ids).not.toContain('diff.comment')
    expect(ids).not.toContain('diff.next-file')
    expect(fitFooterKeys(tree, 78).regular.map(h => h.id)).toEqual(expect.arrayContaining(['diff.tree-open', 'diff.viewed', 'diff.explorer-focus']))
  })
})
