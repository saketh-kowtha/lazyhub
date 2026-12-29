// @ts-nocheck
/**
 * src/features/prs/diff/tree.js — file-tree rows derived from parsed diff files.
 */
import { createTreeModel } from './tree-model.js'

/** Every row of the tree, expanded and uncompacted, as the current diff screen draws it.
 * The explorer uses `createTreeModel` (./tree-model.js) for folding and windowing.
 * @param {Array} files parsed diff files
 * @returns {Array} directory and file rows
 */
export function buildTreeRows(files) {
  const model = createTreeModel(files.map(f => ({ path: f.filename, additions: f.addCount, deletions: f.delCount })), { compact: false })
  return model.window(0, model.total).rows.map(r => ({
    type: r.type, name: r.name, depth: r.depth, prefix: r.prefix, filename: r.filename,
    addCount: r.type === 'file' ? r.addCount : 0, delCount: r.type === 'file' ? r.delCount : 0,
  }))
}
