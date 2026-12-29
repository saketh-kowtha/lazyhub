// File-tree model budget (#789): build, window and fold the 3,000-file perf fixture diff.
// Pure CPU, no gh and no PTY, so test/perf/run.js runs it before the terminal journey.
import { createTreeModel } from '../../src/features/prs/diff/tree-model.js'
import { SIZES, filePath } from '../support/gh-shim/perf.mjs'

/** @returns {{ files: number, rows: number, buildMs: number, windowMs: number, toggleMs: number }} windowMs is per 40-row window, toggleMs one fold + one window. */
export function measureTree() {
  const files = Array.from({ length: SIZES.files }, (_, i) => ({ path: filePath(i), additions: 20, deletions: 13, changeType: 'MODIFIED' }))
  const t0 = performance.now()
  const model = createTreeModel(files)
  const buildMs = performance.now() - t0
  const total = model.total
  const t1 = performance.now()
  const windows = 100
  for (let i = 0; i < windows; i++) model.window(Math.floor((i / windows) * total), 40)
  const windowMs = (performance.now() - t1) / windows
  const t2 = performance.now()
  model.toggle('src/perf')
  model.window(0, 40)
  const toggleMs = performance.now() - t2
  return { files: SIZES.files, rows: total, buildMs, windowMs, toggleMs }
}
