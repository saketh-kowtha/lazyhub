import { describe, it, expect } from 'vitest'
import { scanToml, locateSetting } from './locate.js'

const FILE = [
  '# my config',                    // 1
  'schema = 1',                     // 2
  '',                               // 3
  '[layout]',                       // 4
  'sidebar_width = 30   # wide',    // 5
  '',                               // 6
  '[ui]',                           // 7
  'icons = "ascii"',                // 8
  'note = """',                     // 9
  '[fake]',                         // 10
  'sidebar_width = 1',              // 11
  '"""',                            // 12
  'list = [',                       // 13
  '  "[nope]",',                    // 14
  ']',                              // 15
  '[features.prs]',                 // 16
  'generated_files = ["a"]',        // 17
  '[theme]',                        // 18
  'overrides.accent = "red"',       // 19
  '[actions."app.help"]',           // 20
  'keys = ["?"]',                   // 21
  '[[tabs]]',                       // 22
  'id = "mine"',                    // 23
  '[[tabs]]',                       // 24
  "id = 'review'",                  // 25
  '',
].join('\n')

describe('locateSetting', () => {
  it('finds a key under its section', () => {
    expect(locateSetting(FILE, 'layout.sidebar_width')).toEqual({ line: 5, found: 'key', message: '' })
    expect(locateSetting(FILE, 'features.prs.generated_files').line).toBe(17)
  })

  it('finds a dotted key written under its parent table', () => {
    expect(locateSetting(FILE, 'theme.overrides.accent').line).toBe(19)
  })

  it('finds keys of a quoted table name that holds dots', () => {
    expect(locateSetting(FILE, 'actions.app.help.keys').line).toBe(21)
    expect(locateSetting(FILE, 'actions.app.help').line).toBe(20)
  })

  it('finds an array-of-tables block by its id', () => {
    expect(locateSetting(FILE, 'tabs.mine').line).toBe(22)
    expect(locateSetting(FILE, 'tabs.review').line).toBe(24)
  })

  it('is not fooled by headers or keys inside multi-line strings and arrays', () => {
    expect(scanToml(FILE).some(e => e.name === 'fake' || e.name === 'fake.sidebar_width' || e.name === 'nope')).toBe(false)
    expect(locateSetting(FILE, 'ui.list').line).toBe(13)
  })

  it('opens at the section header and says so when only the key is missing', () => {
    const r = locateSetting(FILE, 'layout.sidebar')
    expect(r.found).toBe('section')
    expect(r.line).toBe(4)
    expect(r.message).toBe('[layout] has no sidebar yet; add `sidebar = …`')
  })

  it('opens at the end of the file when the table is missing too', () => {
    const r = locateSetting('a = 1\n', 'diff.context')
    expect(r).toEqual({ line: 2, found: 'eof', message: '[diff] not in your file yet; add `context = …`' })
  })

  it('does not match a longer key that only starts the same', () => {
    expect(locateSetting('[layout]\nsidebar_width_extra = 1\n', 'layout.sidebar_width').found).toBe('section')
  })

  it('copes with CRLF line endings and an empty file', () => {
    expect(locateSetting('[layout]\r\nsidebar_width = 3\r\n', 'layout.sidebar_width').line).toBe(2)
    expect(locateSetting('', 'layout.sidebar_width').found).toBe('eof')
  })
})
