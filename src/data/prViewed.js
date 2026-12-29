// @ts-nocheck
/**
 * src/data/prViewed.js — the viewer's per-file "Viewed" marks of a PR as a cached read (#795).
 *
 * The data is stored as a plain, JSON-safe `{ pullRequestId, states: [[path, state], ...] }` (a Map
 * would not survive the disk cache); `viewedMap` turns it into a Map for lookups. The optimistic
 * patch of a toggle lives here so the declared write and the tests share one definition.
 */
import { listPRFileViewedStates } from '../executor.js'
import { ghQueryKey } from './ghKeys.js'
import { scopedCacheKey, cacheIdentity, writeCache } from '../cache.js'

/**
 * Read every file's viewed state (all pages), at low priority so it never queues ahead of the diff.
 * @param {string} repo
 * @param {number} number
 * @returns {Promise<{ pullRequestId: string|null, states: Array<[string, string]> }>}
 */
export async function loadPRViewed(repo, number) {
  const { pullRequestId, states } = await listPRFileViewedStates(repo, number, { priority: 'low' })
  return { pullRequestId, states: [...states] }
}

/**
 * @param {string} repo
 * @param {number} number
 */
export const prViewedKey = (repo, number) => ghQueryKey(loadPRViewed, [repo, number])

/**
 * @param {{ states?: Array<[string, string]> }|undefined|null} data
 * @returns {Map<string, string>}
 */
export function viewedMap(data) { return new Map(data?.states || []) }

/**
 * A copy of the cached read with one file's state replaced.
 * @param {{ pullRequestId: string|null, states: Array<[string, string]> }} prev
 * @param {string} path
 * @param {string} state
 */
export function withViewedState(prev, path, state) {
  const states = prev.states.some(([p]) => p === path)
    ? prev.states.map(entry => (entry[0] === path ? [path, state] : entry))
    : [...prev.states, [path, state]]
  return { ...prev, states }
}

/**
 * Write the marks now in the memory cache to the disk cache (a confirmed toggle), under the key
 * `useGh(loadPRViewed, [repo, number])` reads.
 * @param {string} repo
 * @param {number} number
 * @param {unknown} data
 */
export function persistViewed(repo, number, data) {
  if (!data) return
  writeCache(scopedCacheKey([repo, loadPRViewed.name, [repo, number]]), data, { repo, host: cacheIdentity().host, op: loadPRViewed.name })
}
