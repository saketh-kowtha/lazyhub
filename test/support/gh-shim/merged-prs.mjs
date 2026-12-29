// Merged-PR fixture set (#836): LAZYHUB_GH_MERGED_TOTAL PRs (default 120), numbered 1000, 999, ... newest first,
// served by GraphQL search pages whose cursor is "c<offset>".
//   PR i (0-based): every 3rd (i % 3 === 0) is APPROVED by alice (bob only COMMENTED); merged by "merger".
//   files: every PR touches src/f<i>.js; every 5th also touches src/executor/x.js; PR index 7 has 150 files
//   and only its 120th (second files page) is docs/deep.md.
// Env hooks (all optional):
//   LAZYHUB_GH_LOG                  the argv of every call, one JSON array per line
//   LAZYHUB_GH_MERGED_TOTAL         how many PRs exist
//   LAZYHUB_GH_MERGED_ISSUECOUNT    override the reported issueCount (e.g. 1500 to simulate the search cap)
//   LAZYHUB_GH_MERGED_STUCK=1       every page reports hasNextPage with the same cursor
import { appendFileSync } from 'node:fs'

const field = (args, key) => args.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1)
const numberOf = i => 1000 - i
const filesOf = i => {
  if (i === 7) return Array.from({ length: 150 }, (_, k) => (k === 119 ? 'docs/deep.md' : `big/f${k}.js`))
  return [`src/f${i}.js`, ...(i % 5 === 0 ? ['src/executor/x.js'] : [])]
}
const filesConn = (paths, offset) => {
  const slice = paths.slice(offset, offset + 100)
  const end = offset + slice.length
  return { pageInfo: { hasNextPage: end < paths.length, endCursor: end < paths.length ? `f${end}` : null }, nodes: slice.map(path => ({ path })) }
}
const prNode = (i, withFiles) => ({
  number: numberOf(i),
  title: `PR ${numberOf(i)}`,
  url: `https://github.com/o/r/pull/${numberOf(i)}`,
  mergedAt: '2026-12-01T00:00:00Z',
  mergedBy: { login: 'merger' },
  author: { login: 'author' },
  latestReviews: {
    pageInfo: { hasNextPage: false },
    nodes: i % 3 === 0
      ? [{ state: 'APPROVED', author: { login: 'alice' } }, { state: 'COMMENTED', author: { login: 'bob' } }]
      : [{ state: 'CHANGES_REQUESTED', author: { login: 'bob' } }],
  },
  ...(withFiles ? { id: `PR_${i}`, files: filesConn(filesOf(i), 0) } : {}),
})

/**
 * Answer the GraphQL calls the merged-PR executor makes.
 * @param {string[]} args gh argv
 * @param {(value: unknown) => void} out
 */
export default function handle(args, out) {
  if (process.env.LAZYHUB_GH_LOG) appendFileSync(process.env.LAZYHUB_GH_LOG, JSON.stringify(args) + '\n')
  if (args[0] !== 'api' || args[1] !== 'graphql') return
  const query = field(args, 'query') || ''
  const total = Number(process.env.LAZYHUB_GH_MERGED_TOTAL || 120)
  if (query.includes('node(id:')) {
    const i = Number(field(args, 'id').slice(3))
    out({ data: { node: { files: filesConn(filesOf(i), Number(field(args, 'after').slice(1))) } } })
  }
  if (!query.includes('search(')) return
  const after = field(args, 'after')
  const start = after ? Number(after.slice(1)) : 0
  const first = Number(field(args, 'first'))
  const end = Math.min(total, start + first)
  const stuck = process.env.LAZYHUB_GH_MERGED_STUCK === '1'
  const withFiles = query.includes('files(')
  out({ data: { search: {
    issueCount: Number(process.env.LAZYHUB_GH_MERGED_ISSUECOUNT || total),
    pageInfo: { hasNextPage: stuck || end < total, endCursor: stuck ? 'same' : `c${end}` },
    nodes: Array.from({ length: end - start }, (_, k) => prNode(start + k, withFiles)),
  } } })
}
