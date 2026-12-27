/**
 * Derive `{ owner, name, root }` from the lazyhub state's `repo` ("owner/name"). Pure.
 * @param {any} state
 * @param {string|null} root
 */
export function repoInfo(state, root) {
  const slug = typeof state?.repo === 'string' ? state.repo : ''
  const [owner, name, ...extra] = slug.split('/')
  const ok = owner && name && extra.length === 0
  return { owner: ok ? owner : null, name: ok ? name : null, root: root || null }
}

/** The handshake (D2): app version, protocol, capabilities, write gate, repo. `pong`/`pid` are the legacy fields. */
export default {
  name: 'ping',
  since: 0,
  write: false,
  params: {},
  limits: {},
  response: ['pong', 'pid', 'version', 'protocol', 'capabilities', 'writes', 'writesEnabled', 'writeMethods', 'repo'],
  run: (_params, ctx) => ({
    pong: true,
    pid: process.pid,
    version: ctx.version,
    protocol: ctx.protocol,
    capabilities: ctx.capabilities,
    writes: ctx.writesEnabled,
    writesEnabled: ctx.writesEnabled,
    writeMethods: ctx.writeMethods,
    repo: repoInfo(ctx.getState(), ctx.root),
  }),
}

