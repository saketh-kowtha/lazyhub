// Viewed-state fixture set (#794): one PR (node id PR_node7) whose five files span three cursor
// pages and every viewerViewedState, plus the markFileAsViewed / unmarkFileAsViewed mutations.
// Env hooks (all optional):
//   LAZYHUB_GH_LOG            the argv of every call, one JSON array per line
//   LAZYHUB_GH_VIEWED_FAIL    name of a GH_STDERR entry; the mutations fail with that stderr and exit code
//   LAZYHUB_GH_VIEWED_NOCURSOR=1 every page reports hasNextPage with a null endCursor
//   LAZYHUB_GH_VIEWED_STUCK=1 every page reports hasNextPage with the same cursor (a broken server)
import { appendFileSync } from 'node:fs'
import { GH_STDERR } from '../../../src/executor/gh-stderr-fixtures.js'

export const PR_NODE_ID = 'PR_node7'
export const PAGES = [
  { nodes: [{ path: 'a.js', viewerViewedState: 'VIEWED' }, { path: 'b.js', viewerViewedState: 'UNVIEWED' }], endCursor: 'c1' },
  { nodes: [{ path: 'c.js', viewerViewedState: 'DISMISSED' }, { path: 'd.js', viewerViewedState: 'VIEWED' }], endCursor: 'c2' },
  { nodes: [{ path: 'e.js', viewerViewedState: 'UNVIEWED' }], endCursor: null },
]

const field = (args, key) => args.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1)

export default function handle(args, out) {
  if (process.env.LAZYHUB_GH_LOG) appendFileSync(process.env.LAZYHUB_GH_LOG, JSON.stringify(args) + '\n')
  if (args[0] !== 'api' || args[1] !== 'graphql') return
  const query = field(args, 'query') || ''
  if (/\b(un)?markFileAsViewed\b/.test(query)) {
    const fail = GH_STDERR[process.env.LAZYHUB_GH_VIEWED_FAIL]
    if (fail) {
      process.stderr.write(fail.stderr)
      process.exit(fail.exitCode)
    }
    out({ data: { [/unmark/.test(query) ? 'unmarkFileAsViewed' : 'markFileAsViewed']: { pullRequest: { id: field(args, 'pullRequestId') } } } })
  }
  if (!query.includes('viewerViewedState')) return
  const after = field(args, 'after')
  const idx = after ? PAGES.findIndex(p => p.endCursor === after) + 1 : 0
  const page = PAGES[Math.max(0, idx)]
  const stuck = process.env.LAZYHUB_GH_VIEWED_STUCK === '1'
  const noCursor = process.env.LAZYHUB_GH_VIEWED_NOCURSOR === '1'
  out({ data: { repository: { pullRequest: {
    id: PR_NODE_ID,
    files: { nodes: page.nodes, pageInfo: { hasNextPage: stuck || noCursor || page.endCursor !== null, endCursor: noCursor ? null : stuck ? 'same' : page.endCursor } },
  } } } })
}
