// File-history fixture set (#835): path "src/app.jsx" has 5 commits (newest first), paged by the
// size asked for; "never.js" has none; expression "nope" does not exist. A `since` filter keeps
// commits on or after it. c3 has no associated PR; c4 has two; c2 has no linked account.
// Env: LAZYHUB_GH_LOG logs every argv, one JSON array per line.
import { appendFileSync } from 'node:fs'

export const COMMITS = [
  { oid: 'c1', committedDate: '2026-12-20T10:00:00Z', messageHeadline: 'one', author: { name: 'Ann A', user: { login: 'ann' } }, pr: 11 },
  { oid: 'c2', committedDate: '2026-12-10T10:00:00Z', messageHeadline: 'two', author: { name: 'Bob B', user: null }, pr: 12 },
  { oid: 'c3', committedDate: '2026-11-20T10:00:00Z', messageHeadline: 'three', author: { name: 'Ann A', user: { login: 'ann' } }, pr: null },
  { oid: 'c4', committedDate: '2026-11-01T10:00:00Z', messageHeadline: 'four', author: { name: 'Cy C', user: { login: 'cy' } }, pr: 14, extra: true },
  { oid: 'c5', committedDate: '2026-10-01T10:00:00Z', messageHeadline: 'five', author: { name: 'Ann A', user: { login: 'ann' } }, pr: 15 },
]

// "big.js": 250 commits, so the default page size of 100 needs three pages.
const BIG = Array.from({ length: 250 }, (_, i) => ({ oid: `b${i}`, committedDate: new Date(Date.UTC(2026, 11, 1) - i * 3600000).toISOString(), messageHeadline: `big ${i}`, author: { name: 'Ann A', user: { login: 'ann' } }, pr: i + 1 }))

const field = (args, key) => args.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1)

export default function handle(args, out) {
  if (process.env.LAZYHUB_GH_LOG) appendFileSync(process.env.LAZYHUB_GH_LOG, JSON.stringify(args) + '\n')
  if (args[0] !== 'api' || args[1] !== 'graphql') return
  if (!(field(args, 'query') || '').includes('history(')) return
  if (field(args, 'expression') === 'nope') out({ data: { repository: { object: null } } })
  const p = field(args, 'path')
  const all = p === 'src/app.jsx' ? COMMITS : p === 'big.js' ? BIG : []
  const since = field(args, 'since')
  const list = since ? all.filter(c => c.committedDate >= since) : all
  const start = Number(field(args, 'after')?.replace('cur', '') || 0)
  const first = Number(field(args, 'first'))
  const slice = list.slice(start, start + first)
  const end = start + slice.length
  out({ data: { repository: { object: { history: {
    pageInfo: { hasNextPage: end < list.length, endCursor: end < list.length ? `cur${end}` : null },
    nodes: slice.map(c => ({
      oid: c.oid, committedDate: c.committedDate, messageHeadline: c.messageHeadline, author: c.author,
      associatedPullRequests: { totalCount: c.pr ? (c.extra ? 2 : 1) : 0, nodes: c.pr ? [{ number: c.pr, title: `PR ${c.pr}` }] : [] },
    })),
  } } } } })
}
