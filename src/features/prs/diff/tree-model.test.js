import { describe, expect, it } from 'vitest'
import { changeLetter, createTreeModel } from './tree-model.js'
import { buildTreeRows } from './tree.js'

const file = (path, extra = {}) => ({ path, additions: 1, deletions: 0, changeType: 'MODIFIED', ...extra })
const names = model => model.window(0, model.total).rows.map(r => r.name)

describe('tree model', () => {
  it('compacts single-folder chains and keeps file order', () => {
    const model = createTreeModel([file('src/features/prs/a.js'), file('src/features/prs/b.js'), file('README.md')])
    expect(model.window(0, 10).rows.map(r => [r.type, r.name, r.depth, r.prefix])).toEqual([
      ['dir', 'src/features/prs', 0, '├──'],
      ['file', 'a.js', 1, '│  ├──'],
      ['file', 'b.js', 1, '│  └──'],
      ['file', 'README.md', 0, '└──'],
    ])
    // A folder with two children is not merged into its parent.
    expect(names(createTreeModel([file('src/a/x.js'), file('src/b/y.js')]))).toEqual(['src', 'a', 'x.js', 'b', 'y.js'])
  })

  it('folds a folder and counts only the rows still shown', () => {
    const model = createTreeModel([file('a/x.js'), file('a/y.js'), file('b/z.js'), file('b/w.js')])
    expect(model.total).toBe(6)
    expect(model.toggle('a')).toBe(true)
    expect(model.total).toBe(4)
    expect(names(model)).toEqual(['a', 'b', 'z.js', 'w.js'])
    expect(model.window(0, 1).rows[0]).toMatchObject({ name: 'a', collapsed: true, fileCount: 2 })
    model.toggle('a')
    expect(model.total).toBe(6)
    expect(model.toggle('missing')).toBe(false)
  })

  it('folding an inner folder updates every ancestor', () => {
    const model = createTreeModel([file('a/b/x.js'), file('a/b/y.js'), file('a/c.js'), file('a/b2/z.js'), file('a/b2/q.js')])
    const before = model.total
    model.toggle('a/b')
    expect(model.total).toBe(before - 2)
    model.toggle('a')
    expect(names(model)).toEqual(['a'])
    model.toggle('a')
    expect(names(model)).toEqual(['a', 'b', 'c.js', 'b2', 'z.js', 'q.js'])
  })

  it('folding state survives a rebuild from a refreshed file list', () => {
    const model = createTreeModel([file('a/x.js'), file('a/y.js'), file('b/z.js'), file('b/w.js')])
    model.toggle('b')
    const next = createTreeModel([file('a/x.js'), file('a/y.js'), file('b/z.js'), file('b/w.js'), file('b/v.js'), file('c/n.js'), file('c/m.js')], { collapsed: model.collapsed })
    expect(next.isCollapsed('b')).toBe(true)
    expect(names(next)).toEqual(['a', 'x.js', 'y.js', 'b', 'c', 'n.js', 'm.js'])
  })

  it('a fold keyed by the compacted path survives the chain splitting', () => {
    const first = createTreeModel([file('src/a/b/x.js')])
    first.toggle('src/a/b')
    const next = createTreeModel([file('src/a/b/x.js'), file('src/other.js')], { collapsed: first.collapsed })
    expect(names(next)).toEqual(['src', 'a/b', 'other.js'])
  })

  it('returns only the requested window, with absolute indexes and correct prefixes', () => {
    const all = createTreeModel([file('a/x.js'), file('a/y.js'), file('b/z.js'), file('b/w.js')])
    const full = all.window(0, all.total).rows
    for (let offset = 0; offset < full.length; offset++) {
      for (const height of [1, 2, 3, 20]) {
        expect(all.window(offset, height).rows).toEqual(full.slice(offset, offset + height))
      }
    }
    expect(full.map(r => r.index)).toEqual([0, 1, 2, 3, 4, 5])
    expect(all.window(99, 5)).toMatchObject({ rows: [], offset: 6, total: 6 })
    expect(all.window(-4, 2).rows.map(r => r.name)).toEqual(['a', 'x.js'])
    expect(all.window(2, 0).rows).toEqual([])
  })

  it('reports status fields, with placeholders for later lanes', () => {
    const model = createTreeModel([
      file('a.js', { additions: 4, deletions: 2, changeType: 'ADDED', threadCount: 3 }),
      file('b.js', { changeType: 'removed' }),
    ])
    expect(model.window(0, 2).rows[0]).toMatchObject({ type: 'file', changeType: 'A', addCount: 4, delCount: 2, threadCount: 3, viewed: null, drafts: null, checks: null, oldPath: null })
    expect(model.window(0, 2).rows[1].changeType).toBe('D')
    expect(changeLetter('whatever')).toBe('M')
  })

  it('folders total their files', () => {
    const model = createTreeModel([file('a/x.js', { additions: 3, deletions: 1 }), file('a/b/y.js', { additions: 2, deletions: 5 })])
    expect(model.window(0, 1).rows[0]).toMatchObject({ name: 'a', addCount: 5, delCount: 6, fileCount: 2 })
  })

  it('renames carry the old and the new path', () => {
    const model = createTreeModel([file('lib/new.js', { changeType: 'RENAMED', oldPath: 'old/name.js' }), file('lib/same.js', { status: 'renamed', previous_filename: 'lib/same.js' })])
    const [, renamed, same] = model.window(0, 5).rows
    expect(renamed).toMatchObject({ name: 'new.js', path: 'lib/new.js', oldPath: 'old/name.js', changeType: 'R' })
    expect(same.oldPath).toBe(null)
  })

  it('shows both rows when a file and a folder share a name', () => {
    const model = createTreeModel([file('docs', { changeType: 'DELETED' }), file('docs/x.md', { changeType: 'ADDED' })])
    expect(model.window(0, 10).rows.map(r => [r.type, r.name, r.path])).toEqual([
      ['file', 'docs', 'docs'],
      ['dir', 'docs', 'docs'],
      ['file', 'x.md', 'docs/x.md'],
    ])
    const rows = buildTreeRows([{ filename: 'docs', addCount: 0, delCount: 3 }, { filename: 'docs/x.md', addCount: 3, delCount: 0 }])
    expect(rows.map(r => [r.type, r.name])).toEqual([['file', 'docs'], ['dir', 'docs'], ['file', 'x.md']])
  })

  it('handles an empty list', () => {
    const model = createTreeModel([])
    expect(model.total).toBe(0)
    expect(model.window(0, 10).rows).toEqual([])
  })

  it('buildTreeRows still returns the uncompacted rows the diff screen draws', () => {
    expect(buildTreeRows([{ filename: 'a/b/c.js', addCount: 2, delCount: 1 }])).toEqual([
      { type: 'dir', name: 'a', depth: 0, prefix: '└──', filename: null, addCount: 0, delCount: 0 },
      { type: 'dir', name: 'b', depth: 1, prefix: '   └──', filename: null, addCount: 0, delCount: 0 },
      { type: 'file', name: 'c.js', depth: 2, prefix: '      └──', filename: 'a/b/c.js', addCount: 2, delCount: 1 },
    ])
  })
})

describe('tree model at 3,000 files', () => {
  const files = Array.from({ length: 3000 }, (_, i) => file(`src/pkg${i % 40}/sub${i % 7}/file${String(i).padStart(4, '0')}.js`, { additions: 3, deletions: 2 }))

  it('windows and folds without flattening everything', () => {
    const model = createTreeModel(files)
    const total = model.total
    expect(model.fileCount).toBe(3000)
    expect(model.window(total - 5, 100).rows).toHaveLength(5)
    const middle = model.window(1500, 40)
    expect(middle.rows).toHaveLength(40)
    expect(middle.rows[0].index).toBe(1500)
    model.toggle('src')
    expect(model.total).toBe(1)
    model.toggle('src')
    expect(model.total).toBe(total)
  })

  it('builds, windows and folds fast enough (budget in test/perf/run.js)', () => {
    const t0 = performance.now()
    const model = createTreeModel(files)
    const build = performance.now() - t0
    const t1 = performance.now()
    for (let i = 0; i < 50; i++) model.window(i * 40, 40)
    const windowAvg = (performance.now() - t1) / 50
    const t2 = performance.now()
    model.toggle('src/pkg3')
    const toggle = performance.now() - t2
    // Loose ceilings for a loaded CI runner; the tight budget lives in the perf suite.
    expect(build).toBeLessThan(250)
    expect(windowAvg).toBeLessThan(25)
    expect(toggle).toBeLessThan(25)
  })
})

describe('tree model lookups (#790)', () => {
  it('finds a row by path, lists ancestors and hides rows inside a fold', () => {
    const model = createTreeModel([file('a/b/x.js'), file('a/b/y.js'), file('a/c.js'), file('d.js')])
    const rows = model.window(0, model.total).rows
    for (const row of rows) expect(model.indexOf(row.path, row.type === 'dir')).toBe(row.index)
    expect(model.ancestors('a/b/y.js')).toEqual(['a', 'a/b'])
    expect(model.ancestors('a/b', true)).toEqual(['a'])
    expect([...model.dirPaths].sort()).toEqual(['a', 'a/b'])
    model.toggle('a/b')
    expect(model.indexOf('a/b/x.js')).toBe(-1)
    expect(model.indexOf('a/b', true)).toBe(1)
    expect(model.indexOf('nope')).toBe(-1)
  })
})
