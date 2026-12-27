// e2e stub IPC server (#716, D6). The transport framing, auth, registry, validation and write gates are
// the REAL ones (src/ipc/registry.js, src/daemon/wire.js, src/ipc/frames.js); only the GitHub edge is a
// fake executor injected through the method context. No gh, no network, no git.
//
// Env (all set by run.sh / the Lua runner, never the user's real config):
//   LAZYHUB_SOCKET   socket path (the 0600 token file is written beside it)
//   STUB_ROOT        repo root the stub reports in ping
//   STUB_WRITES      "1" to enable write methods ([ipc].allow_writes)
//   STUB_LOG         JSONL file: every request ({kind:'req'}) and every executor write ({kind:'gh'})
import { createServer } from 'net'
import { appendFileSync, chmodSync, mkdirSync, unlinkSync } from 'fs'
import { dirname } from 'path'
import { ERR, issueSession } from '../../../../src/daemon/protocol.js'
import { authorize, currentSession, deny, parseRequest, send } from '../../../../src/daemon/wire.js'
import { splitFrames } from '../../../../src/ipc/frames.js'
import { REGISTRY, capabilitiesOf, protocolOf, planRequest } from '../../../../src/ipc/registry.js'
import { IPC_ERR, errorResponse } from '../../../../src/ipc/errors.js'
import { prepareSocketPath } from '../../../../src/secure-fs.js'

const SOCKET = process.env.LAZYHUB_SOCKET
const ROOT = process.env.STUB_ROOT
const WRITES = process.env.STUB_WRITES === '1'
const LOG = process.env.STUB_LOG
if (!SOCKET || !ROOT || !LOG) {
  process.stderr.write('stub_server: LAZYHUB_SOCKET, STUB_ROOT and STUB_LOG are required\n')
  process.exit(2)
}

const log = (rec) => appendFileSync(LOG, JSON.stringify(rec) + '\n')

// Hostile GitHub-sourced text: ESC (CSI + OSC 52), CR, bidi override, NUL, and a modeline.
const EVIL = 'x\u001b[31mred\u001b[0m\u001b]52;c;aGk=\u0007\rCR‮bidi\u0000nul vim: set ft=sh:'
const PATCH = '@@ -1,5 +1,6 @@ fn\n line1\n line2\n-old3\n+line3\n+line3b\n line4\n line5\n'

const PRS = {
  items: [
    { number: 12, title: `Fix ${EVIL}`, author: { login: 'alice' }, url: 'https://github.com/o/n/pull/12' },
    { number: 13, title: 'Other', author: { login: 'bob' }, url: 'https://github.com/o/n/pull/13' },
  ],
  hasNextPage: false,
  totalCount: 2,
}

const COMMENTS = [
  { id: 1, threadId: 'T_1', path: 'src/a.lua', line: 3, user: 'rev‮iewer', body: `please ${EVIL}`, resolved: false },
  { id: 2, threadId: 'T_2', path: '../etc/passwd', line: 1, user: 'x', body: 'traversal must be dropped', resolved: false },
]

const REVIEW = {
  why_ci_red: {
    schema_version: 1,
    tool: 'why_ci_red',
    complete: true,
    data: {
      checks: [
        {
          name: `build ${EVIL}`,
          failing_step: 'Run tests',
          excerpt: { locations: [{ path: 'src/a.lua', line: 3, col: 1 }, { path: '../../etc/passwd', line: 1, col: 1 }] },
          likely_changed_lines: { items: [{ path: 'src/a.lua', line: 4, kind: 'changed', code: `local x = 1 ${EVIL}` }] },
        },
      ],
    },
  },
  claims_check: {
    schema_version: 1,
    tool: 'claims_check',
    complete: true,
    data: {
      claims: [
        {
          status: 'contradicted',
          untrusted: { text: `claim ${EVIL}` },
          reason: 'tests fail',
          evidence: [{ path: 'src/a.lua', line: 5, text: `ev ${EVIL}` }],
        },
      ],
    },
  },
  pr_evidence: { schema_version: 1, tool: 'pr_evidence', complete: true, data: { record: { attention: [] }, base: 'main', headSha: 'abc123' } },
}

// The injected fake executor: the only place GitHub would be reached.
const gh = {
  listPRsPage: async () => PRS,
  getPRFilePatch: async (_repo, _pr, path) => ({
    status: 'modified', oldPath: null, additions: 2, deletions: 1, headSha: 'abc123', patch: path === 'src/a.lua' ? PATCH : '',
  }),
  submitReview: async (repo, pr, payload) => { log({ kind: 'gh', op: 'submitReview', repo, pr, payload }) },
}
const reads = { repo: () => 'o/n', gh, review: async (tool) => REVIEW[tool] ?? { schema_version: 1, tool, data: {} } }
const writes = { repo: () => 'o/n', gh }

const state = () => ({ repo: 'o/n', pane: 'prs', view: 'diff', prNumber: 7 })
const clients = new Set()
let session = null
const tokenPath = `${SOCKET}.token`

function ctxFor(afterReply) {
  return {
    afterReply,
    getState: state,
    reads,
    writes,
    navigate: null,
    prForBranch: async () => ({ prNumber: 7 }),
    reviewComments: async () => ({ comments: COMMENTS, truncated: false }),
    replyThread: async () => ({ ok: true }),
    resolveThread: async () => ({ ok: true }),
    broadcast: () => {},
    version: 'e2e-stub',
    protocol: protocolOf(REGISTRY),
    capabilities: capabilitiesOf(REGISTRY),
    writesEnabled: WRITES,
    root: ROOT,
  }
}

function handle(socket, raw) {
  const parsed = parseRequest(raw)
  if (parsed.error?.code === ERR.MALFORMED) return
  if (parsed.error) return deny(socket, parsed.id, parsed.error.code, parsed.error.message)
  const { msg, id } = parsed
  session = currentSession(session, tokenPath)
  const denied = authorize(session, msg.auth)
  if (denied) return deny(socket, id, denied, 'request denied')
  clients.add(socket)
  const { auth: _auth, ...visible } = msg // the token is never written to the log
  log({ kind: 'req', msg: visible })
  const plan = planRequest(REGISTRY, msg, { writesEnabled: WRITES })
  if (plan.reply) return send(socket, plan.reply)
  const after = []
  const done = (payload) => { send(socket, { id, ...payload }); for (const fn of after) fn() }
  const failed = () => send(socket, errorResponse(id, IPC_ERR.INTERNAL, 'internal error'))
  try {
    const out = plan.method.run(plan.params, ctxFor(fn => after.push(fn)))
    if (out && typeof out.then === 'function') out.then(done, failed)
    else done(out)
  } catch { failed() }
}

mkdirSync(dirname(SOCKET), { recursive: true, mode: 0o700 })
chmodSync(dirname(SOCKET), 0o700)
prepareSocketPath(SOCKET)
session = issueSession(tokenPath)

const server = createServer((socket) => {
  let buffer = ''
  socket.on('data', (chunk) => {
    const framed = splitFrames(buffer, chunk.toString())
    if (framed.tooLarge) { socket.destroy(); return }
    buffer = framed.buffer
    for (const line of framed.lines) handle(socket, line)
  })
  socket.on('close', () => clients.delete(socket))
  socket.on('error', () => clients.delete(socket))
})

const cleanup = () => {
  for (const f of [tokenPath, SOCKET]) { try { unlinkSync(f) } catch { /* already gone */ } }
}
server.listen(SOCKET, () => {
  chmodSync(SOCKET, 0o600)
  log({ kind: 'ready' })
})
process.on('SIGTERM', () => { cleanup(); process.exit(0) })
process.on('SIGINT', () => { cleanup(); process.exit(0) })
process.on('exit', cleanup)
