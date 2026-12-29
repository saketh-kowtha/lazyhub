// @ts-nocheck
/**
 * src/features/prs/diff/tree-model.js — pure file-tree model for the review explorer (#789).
 *
 * Built once from the PR file list; folding state is a set of folder paths that the caller hands to
 * the next model, so it survives a refresh that rebuilds the tree. Single-child folder chains
 * compact (`src/features/prs/`). Every node keeps the number of rows it shows, so a fold updates
 * its ancestors only (O(depth)) and `window()` walks straight to the offset instead of flattening
 * thousands of files. No React, no I/O; names are raw GitHub strings (sanitize at render).
 */

const CHANGE_LETTER = {
  added: 'A', add: 'A', modified: 'M', changed: 'M', deleted: 'D', removed: 'D',
  renamed: 'R', copied: 'R',
}

/** Change type A/M/D/R from GraphQL (`MODIFIED`) or REST (`modified`) spelling; M when unknown.
 * @param {string} value change type or status
 * @returns {string} A, M, D or R
 */
export function changeLetter(value) {
  return CHANGE_LETTER[String(value || '').toLowerCase()] || 'M'
}

function normalize(file) {
  const path = file.path ?? file.filename
  const previous = file.oldPath ?? file.previousPath ?? file.previous_filename ?? null
  const oldPath = previous && previous !== path ? previous : null
  const letter = changeLetter(file.changeType ?? file.status)
  return {
    path,
    oldPath,
    changeType: oldPath && letter === 'M' ? 'R' : letter,
    addCount: Number(file.additions ?? file.addCount) || 0,
    delCount: Number(file.deletions ?? file.delCount) || 0,
    threadCount: Number(file.threadCount) || 0,
  }
}

const newDir = (name, path, parent) => ({ dir: true, name, path, parent, children: [], index: new Map(), count: 0, fileCount: 0, addCount: 0, delCount: 0 })

/**
 * @param {Array} files `{ path|filename, additions|addCount, deletions|delCount, changeType|status, oldPath?, threadCount? }`
 * @param {{ collapsed?: Iterable<string>, compact?: boolean }} [options] `collapsed`: folder paths to start folded
 */
export function createTreeModel(files, options = {}) {
  const compact = options.compact !== false
  const collapsed = new Set(options.collapsed || [])
  const root = newDir('', '', null)

  for (const raw of files) {
    const file = normalize(raw)
    if (typeof file.path !== 'string' || !file.path) continue
    const parts = file.path.split('/')
    let node = root
    for (let i = 0; i < parts.length; i++) {
      const isFile = i === parts.length - 1
      // A file and a folder can share a name (delete `docs`, add `docs/x.md`): key them apart.
      const key = (isFile ? 'f:' : 'd:') + parts[i]
      let child = node.index.get(key)
      if (!child) {
        child = isFile
          ? { dir: false, name: parts[i], parent: node, count: 1, ...file }
          : newDir(parts[i], parts.slice(0, i + 1).join('/'), node)
        node.index.set(key, child)
        node.children.push(child)
      }
      node = child
    }
  }

  // Merge single-folder chains into one node named `a/b/c`, keyed by its deepest path.
  function squash(node) {
    for (let i = 0; i < node.children.length; i++) {
      let child = node.children[i]
      while (compact && child.dir && child.children.length === 1 && child.children[0].dir) {
        const only = child.children[0]
        only.name = `${child.name}/${only.name}`
        only.parent = node
        node.children[i] = only
        child = only
      }
      if (child.dir) squash(child)
    }
  }
  squash(root)

  const byPath = new Map()
  const fileNodes = new Map()
  // Post-order: total each folder and count the rows it shows.
  function finish(node) {
    for (const child of node.children) {
      if (child.dir) finish(child)
      node.fileCount += child.dir ? child.fileCount : 1
      if (!child.dir) fileNodes.set(child.path, child)
      node.addCount += child.addCount
      node.delCount += child.delCount
    }
    node.index = null
    if (node !== root) byPath.set(node.path, node)
    const rows = collapsed.has(node.path) ? 0 : node.children.reduce((sum, c) => sum + c.count, 0)
    node.count = node === root ? rows : 1 + rows
  }
  finish(root)

  function recount(node) {
    const next = 1 + node.children.reduce((sum, c) => sum + c.count, 0) * (collapsed.has(node.path) ? 0 : 1)
    const delta = next - node.count
    node.count = next
    for (let p = node.parent; delta !== 0 && p; p = p.parent) p.count += delta
  }

  const toRow = (node, depth, prefix, index) => node.dir
    ? {
        type: 'dir', name: node.name, depth, prefix, index, path: node.path, filename: null,
        addCount: node.addCount, delCount: node.delCount, fileCount: node.fileCount,
        collapsed: collapsed.has(node.path),
      }
    : {
        type: 'file', name: node.name, depth, prefix, index, path: node.path, filename: node.path,
        oldPath: node.oldPath, changeType: node.changeType, addCount: node.addCount, delCount: node.delCount,
        threadCount: node.threadCount,
        // Filled by later lanes: viewed (#795), drafts, checks.
        viewed: null, drafts: null, checks: null,
      }

  return {
    /** Visible rows: every file plus every folder, minus what a fold hides. */
    get total() { return root.count },
    get fileCount() { return root.fileCount },
    /** Folded folder paths; pass to `createTreeModel(next, { collapsed })` after a refresh. */
    get collapsed() { return new Set(collapsed) },
    isCollapsed: path => collapsed.has(path),
    /** Every folder path (compacted), for fold-all. */
    get dirPaths() { return [...byPath.keys()] },
    /** Folders that contain a file or folder, outermost first; [] for an unknown path.
     * @param {string} path file or folder path
     * @param {boolean} [dir] true when `path` is a folder
     * @returns {string[]} folder paths
     */
    ancestors(path, dir = false) {
      const out = []
      for (let n = (dir ? byPath : fileNodes).get(path)?.parent; n && n.parent; n = n.parent) out.unshift(n.path)
      return out
    },
    /** Visible row index of a file or folder; -1 when unknown or hidden inside a folded folder.
     * @param {string} path file or folder path
     * @param {boolean} [dir] true when `path` is a folder
     * @returns {number} row index
     */
    indexOf(path, dir = false) {
      const node = (dir ? byPath : fileNodes).get(path)
      if (!node) return -1
      let index = 0
      for (let n = node; n.parent; n = n.parent) {
        for (const sibling of n.parent.children) { if (sibling === n) break; index += sibling.count }
        if (n.parent.parent) { if (collapsed.has(n.parent.path)) return -1; index += 1 }
      }
      return index
    },
    /** Fold or unfold a folder by its (compacted) path.
     * @param {string} path folder path
     * @param {boolean} [force] true folds, false unfolds, omitted flips
     * @returns {boolean} false when there is no such folder
     */
    toggle(path, force) {
      const node = byPath.get(path)
      if (!node) return false
      const fold = force ?? !collapsed.has(path)
      if (fold === collapsed.has(path)) return true
      if (fold) collapsed.add(path); else collapsed.delete(path)
      recount(node)
      return true
    },
    /** The `height` rows starting at visible row `offset`; costs O(depth x fan-out), not O(files).
     * @param {number} offset first visible row
     * @param {number} height rows wanted
     * @returns {{ total: number, offset: number, rows: Array }} the window
     */
    window(offset, height) {
      const start = Math.min(Math.max(0, Math.floor(offset) || 0), root.count)
      const limit = Math.max(0, Math.min(height, root.count - start))
      const rows = []
      let skip = start
      function walk(children, depth, lead) {
        for (let i = 0; i < children.length && rows.length < limit; i++) {
          const child = children[i]
          if (skip >= child.count) { skip -= child.count; continue }
          const last = i === children.length - 1
          if (skip > 0) skip -= 1
          else rows.push(toRow(child, depth, lead + (last ? '└──' : '├──'), start + rows.length))
          if (child.dir && !collapsed.has(child.path)) walk(child.children, depth + 1, lead + (last ? '   ' : '│  '))
        }
      }
      walk(root.children, 0, '')
      return { total: root.count, offset: start, rows }
    },
  }
}
