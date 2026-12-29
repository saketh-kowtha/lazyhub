import { describe, it, expect, afterEach } from 'vitest'
import React from 'react'
import { cleanup } from 'ink-testing-library'
import { renderWithProviders } from '../test/test-helpers.jsx'
import { Brand, brandParts } from './Brand.jsx'
import { Sidebar } from './Sidebar.jsx'
import { toAscii } from '../theme/terminal.js'

afterEach(cleanup)

const frame = ui => renderWithProviders(ui).lastFrame()

describe('Brand', () => {
  it('draws the mark and wordmark in Unicode', () => {
    expect(frame(<Brand width={40} />)).toContain('o‿o lazyhub')
  })

  it('becomes o_o lazyhub through the ASCII downgrade, at the same width', () => {
    const ascii = toAscii(frame(<Brand width={40} />))
    expect(ascii).toContain('o_o lazyhub')
    expect(ascii).not.toMatch(/[^\x00-\x7f]/)
  })

  it('drops the glyph first when narrow, then truncates', () => {
    expect(brandParts(11).mark).toBe('o‿o ')
    expect(brandParts(10).mark).toBe('')
    expect(frame(<Brand width={10} />).trim()).toBe('lazyhub')
    expect(frame(<Brand width={5} />).trim().length).toBeLessThanOrEqual(5)
  })
})

describe('Sidebar header brand', () => {
  const PANES = ['focus', 'prs']
  const header = (width, ascii) => {
    const out = frame(<Sidebar currentPane="focus" visiblePanes={PANES} paneLabels={{ focus: 'Focus', prs: 'PRs' }}
      paneIcons={{ focus: '▣', prs: '⎇' }} repo="acme/rocket" width={width} height={10} paneCounts={{}} />)
    return (ascii ? toAscii(out) : out).split('\n')[1].replace(/[│┃|]/g, '').trim()
  }
  it('shows the brand at the 80-column sidebar width (18)', () => {
    expect(header(18)).toBe('o‿o lazyhub')
    expect(header(18, true)).toBe('o_o lazyhub')
  })
  it('shows the brand at the 120-column sidebar width (22)', () => {
    expect(header(22)).toBe('o‿o lazyhub')
    expect(header(22, true)).toBe('o_o lazyhub')
  })
})
