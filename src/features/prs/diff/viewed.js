// @ts-nocheck
/**
 * src/features/prs/diff/viewed.js — the viewer's Viewed marks inside the diff (#795).
 *
 * The marks ride on the file-list pages the diff already reads (`viewerViewedState`), so there is no read of
 * their own. `edits` holds the marks this visit changed (pending or confirmed) and wins over the pages, so a
 * page landing late cannot undo a toggle; a refresh or a new head starts from what the pages say.
 */
import { useState, useEffect, useMemo, useCallback } from 'react'
import { queryClient } from '../../../data/queryClient.js'
import { ghQueryKey } from '../../../data/ghKeys.js'
import { scopedCacheKey, cacheIdentity, writeCache } from '../../../cache.js'
import { listPRDiffFiles } from './keys.js'

/**
 * @param {object} args
 * @param {string} args.repo
 * @param {number} args.prNumber
 * @param {string} args.sha head the pages are keyed by
 * @param {Array<{ path: string, viewed?: string }>} args.metas every file row read so far
 * @param {{ current: Map<string, [Function, any[]]> }} args.touched the immutable keys this visit read (`page:<cursor>` = later pages)
 * @param {string|null} args.pullRequestId GraphQL node id from page 1
 * @param {boolean} args.hasList page 1 has landed
 */
export function useViewedMarks({ repo, prNumber, sha, metas, touched, pullRequestId, hasList }) {
  const [edits, setEdits] = useState(() => new Map())
  useEffect(() => { setEdits(prev => (prev.size ? new Map() : prev)) }, [repo, prNumber, sha])
  const states = useMemo(() => {
    const map = new Map()
    for (const f of metas) if (f.viewed) map.set(f.path, f.viewed)
    for (const [path, state] of edits) map.set(path, state)
    return map
  }, [metas, edits])
  const setEdit = useCallback((path, state) => {
    setEdits(prev => { const next = new Map(prev); if (state == null) next.delete(path); else next.set(path, state); return next })
  }, [])
  const reset = useCallback(() => setEdits(new Map()), [])
  /**
   * A write was confirmed: put the mark into the cached file-list pages of this head too, so reopening the
   * diff shows it without a read (the pages are immutable, so they would otherwise keep the old mark).
   * @param {string} path
   * @param {string} state
   */
  const confirm = useCallback((path, state) => {
    const pages = [[listPRDiffFiles, [repo, prNumber, sha]], ...[...touched.current.entries()].filter(([k]) => k.startsWith('page:')).map(([, v]) => v)]
    for (const [fn, deps] of pages) {
      queryClient.updateQueryData(ghQueryKey(fn, deps), page => ({ ...page, files: (page.files || []).map(f => (f.path === path ? { ...f, viewed: state } : f)) }))
    }
    const cached = queryClient.getQueryData(ghQueryKey(listPRDiffFiles, [repo, prNumber, sha]))
    if (cached) writeCache(scopedCacheKey([repo, listPRDiffFiles.name, [repo, prNumber, sha]]), cached, { repo, host: cacheIdentity().host, op: listPRDiffFiles.name })
  }, [repo, prNumber, sha, touched])
  return { marks: { pullRequestId, states, ready: hasList && Boolean(pullRequestId) }, setEdit, reset, confirm }
}
