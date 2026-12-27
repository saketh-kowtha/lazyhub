/**
 * src/hooks/useGhPages.js — a cursor-paged gh read on the query layer (R2 #480, R9 #487).
 *
 * Page 1 is `useGh(fetchFn, deps)` itself: the same key, disk-cache seed, health report,
 * optimistic patches and write invalidation as any other read. The later pages come from
 * `useNextPages` (src/data/queryClient.js, the engine of `useInfiniteQuery`): each is
 * `fetchFn(...withCursor(deps, cursor))`, fetched once by cursor, appended, kept in the query
 * cache under `['infinite', ...key]` and never refetched (D16). A pane no longer pages by hand.
 *
 *   const pages = useGhPages(listIssuesPage, [repo, opts], { getNextCursor: p => p.hasNextPage ? p.endCursor : null })
 *   pages.items, pages.hasMore, pages.total, pages.loadingMore, pages.pageError, pages.fetchNextPage(), pages.reset()
 */

import { useGh } from './useGh.js'
import { ghQueryKey } from '../data/ghKeys.js'
import { useNextPages } from '../data/queryClient.js'

/**
 * Default page arguments: the cursor goes into the last (options) argument as `after`.
 * @param {Array} deps
 * @param {any} cursor
 */
export function afterCursor(deps, cursor) {
  const last = deps[deps.length - 1]
  return [...deps.slice(0, -1), { ...(last && typeof last === 'object' ? last : {}), after: cursor }]
}

/**
 * @param {Function} fetchFn
 * @param {Array} deps
 * @param {object} options
 * @param {(page: any) => any} options.getNextCursor
 * @param {(page: any) => unknown[]} [options.getItems]
 * @param {(page: any) => number | null | undefined} [options.getTotal]
 * @param {(page: any) => boolean} [options.getCapped]
 * @param {(deps: Array, cursor: any) => Array} [options.withCursor]
 * @param {number} [options.ttl]
 * @param {boolean} [options.enabled]
 * @param {boolean} [options.keepPreviousData]
 */
export function useGhPages(fetchFn, deps, { getNextCursor, getItems, getTotal, getCapped, withCursor = afterCursor, ...queryOptions }) {
  const first = useGh(fetchFn, deps, queryOptions)
  return useNextPages(ghQueryKey(fetchFn, deps), first, ({ cursor }) => fetchFn(...withCursor(deps, cursor)), {
    getNextCursor, getItems, getTotal, getCapped,
  })
}
