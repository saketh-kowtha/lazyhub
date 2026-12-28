import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { connect } from 'net'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const posix = process.platform !== 'win32'
const ENV_KEYS = ['HOME', 'TMPDIR', 'XDG_RUNTIME_DIR', 'LAZYHUB_SOCKET']

let root
let saved
let ipc

const mode = path => lstatSync(path).mode & 0o777

async function waitFor(fn) {
  for (let i = 0; i < 100; i += 1) {
    if (fn()) return
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error('timed out')
}

beforeEach(async () => {
  saved = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]))
  // Short root keeps Unix socket paths under the ~104 byte sun_path limit.
  root = mkdtempSync(join(posix ? '/tmp' : tmpdir(), 'lh-ipc-'))
  mkdirSync(join(root, 'home'))
  mkdirSync(join(root, 'tmp'))
  process.env.HOME = join(root, 'home')
  process.env.TMPDIR = join(root, 'tmp')
  delete process.env.XDG_RUNTIME_DIR
  delete process.env.LAZYHUB_SOCKET
  vi.resetModules()
  ipc = await import('./ipc.js')
})

afterEach(() => {
  ipc.stopIPC()
  vi.restoreAllMocks()
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
  rmSync(root, { recursive: true, force: true })
})

describe.skipIf(!posix)('stale endpoints from crashed runs (D5)', () => {
  const runDir = () => join(root, 'home', '.config', 'lazyhub', 'run')

  it('removes socket and token files whose pid is gone, keeps live and foreign ones', async () => {
    const dir = runDir()
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const dead = 2147483000 // no such pid
    const { createServer } = await import('net')
    const stale = createServer()
    await new Promise(resolve => stale.listen(join(dir, `ipc-${dead}.sock`), resolve))
    writeFileSync(join(dir, `ipc-${dead}.sock.token`), 'x', { mode: 0o600 })
    writeFileSync(join(dir, `ipc-${process.ppid}.sock.token`), 'live', { mode: 0o600 })
    writeFileSync(join(dir, 'notes.txt'), 'mine', { mode: 0o600 })
    ipc.startIPC()
    await waitFor(() => existsSync(join(root, 'home', '.lazyhub-socket')))
    stale.close()
    expect(existsSync(join(dir, `ipc-${dead}.sock`))).toBe(false)
    expect(existsSync(join(dir, `ipc-${dead}.sock.token`))).toBe(false)
    expect(existsSync(join(dir, `ipc-${process.ppid}.sock.token`))).toBe(true)
    expect(existsSync(join(dir, 'notes.txt'))).toBe(true)
  })

  it('a clean stop leaves no endpoint files and no pointer', async () => {
    ipc.startIPC()
    await waitFor(() => existsSync(join(root, 'home', '.lazyhub-socket')))
    ipc.stopIPC()
    expect(existsSync(join(root, 'home', '.lazyhub-socket'))).toBe(false)
    expect(readdirSync(runDir())).toEqual([])
  })
})

describe.skipIf(!posix)('startIPC endpoint hardening', () => {
  it('binds a 0600 socket in a 0700 private dir and writes a 0600 pointer, under a permissive umask', async () => {
    const old = process.umask(0o000)
    try {
      const path = ipc.startIPC()
      await waitFor(() => existsSync(join(root, 'home', '.lazyhub-socket')))
      expect(path.startsWith(join(root, 'home', '.config', 'lazyhub', 'run'))).toBe(true)
      expect(path).not.toMatch(/^\/tmp\/lazyhub-\d+\.sock$/)
      expect(mode(join(path, '..'))).toBe(0o700)
      expect(mode(path)).toBe(0o600)
      expect(mode(join(root, 'home', '.lazyhub-socket'))).toBe(0o600)
      expect(readFileSync(join(root, 'home', '.lazyhub-socket'), 'utf8')).toBe(path)

      const reply = await new Promise(resolve => {
        const auth = readFileSync(`${path}.token`, 'utf8').trim()
        const c = connect(path, () => c.write(JSON.stringify({ id: '1', v: 1, auth, type: 'ping' }) + '\n'))
        c.once('data', d => { c.destroy(); resolve(JSON.parse(d.toString())) })
      })
      expect(reply.pong).toBe(true)
    } finally {
      process.umask(old)
    }
  })

  it('tightens a loose directory we own and refuses a symlinked or foreign-owned one', () => {
    const dir = join(root, 'home', '.config', 'lazyhub', 'run')
    mkdirSync(join(dir, '..'), { recursive: true })
    mkdirSync(dir, { mode: 0o777 })
    chmodSync(dir, 0o777)
    expect(ipc.startIPC()).toBeTruthy()
    expect(mode(dir)).toBe(0o700)
    ipc.stopIPC()

    rmSync(dir, { recursive: true })
    mkdirSync(join(root, 'elsewhere'))
    symlinkSync(join(root, 'elsewhere'), dir)
    const onError = vi.fn()
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    expect(ipc.startIPC({ onError })).toBeNull()
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/symlink/) }))
    expect(existsSync(join(root, 'elsewhere', `ipc-${process.pid}.sock`))).toBe(false)

    rmSync(dir)
    mkdirSync(dir, { mode: 0o700 })
    vi.spyOn(process, 'getuid').mockReturnValue(process.getuid() + 1)
    const onError2 = vi.fn()
    expect(ipc.startIPC({ onError: onError2 })).toBeNull()
    expect(onError2).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/not owned/) }))
  })

  it('does not follow or replace a pre-created entry at the socket path', () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const victim = join(root, 'victim')
    writeFileSync(victim, 'keep')
    const squat = join(root, 'squat.sock')
    process.env.LAZYHUB_SOCKET = squat

    symlinkSync(victim, squat)
    expect(ipc.startIPC()).toBeNull()
    expect(readFileSync(victim, 'utf8')).toBe('keep')
    expect(lstatSync(squat).isSymbolicLink()).toBe(true)

    rmSync(squat)
    writeFileSync(squat, 'attacker file')
    expect(ipc.startIPC()).toBeNull()
    expect(readFileSync(squat, 'utf8')).toBe('attacker file')
  })

  it('surfaces a bind failure through onError instead of swallowing it', async () => {
    process.env.LAZYHUB_SOCKET = join(root, 'missing-dir', 'a.sock')
    const onError = vi.fn()
    ipc.startIPC({ onError })
    await waitFor(() => onError.mock.calls.length > 0)
    expect(onError.mock.calls[0][0].code).toMatch(/^E(NOENT|ACCES)$/)
  })

  it('removes the socket and its own pointer on process exit (crash cleanup) but not a newer instance pointer', async () => {
    const exitHandlers = []
    const realOn = process.on.bind(process)
    vi.spyOn(process, 'on').mockImplementation((event, fn) => {
      if (event === 'exit') exitHandlers.push(fn)
      return realOn(event, fn)
    })
    const path = ipc.startIPC()
    const pointer = join(root, 'home', '.lazyhub-socket')
    await waitFor(() => existsSync(pointer))
    expect(exitHandlers).toHaveLength(1)

    writeFileSync(pointer, '/some/other/instance.sock')
    exitHandlers[0]()
    expect(existsSync(path)).toBe(false)
    expect(readFileSync(pointer, 'utf8')).toBe('/some/other/instance.sock')

    writeFileSync(pointer, path)
    exitHandlers[0]()
    expect(existsSync(pointer)).toBe(false)
    process.off('exit', exitHandlers[0])
  })
})

describe.skipIf(posix)('startIPC on Windows', () => {
  it('uses an unpredictable named pipe', () => {
    const a = ipc.startIPC()
    expect(a).toMatch(/^\\\\\.\\pipe\\lazyhub-[0-9a-f]{32}$/)
  })
})

describe.skipIf(!posix)('IDE socket GitHub writes', () => {
  const request = (path, msg) => new Promise((resolve, reject) => {
    const sock = connect(path)
    let buf = ''
    const auth = readFileSync(`${path}.token`, 'utf8').trim()
    sock.on('connect', () => sock.write(JSON.stringify({ v: 1, auth, ...msg }) + '\n'))
    sock.on('data', (d) => {
      buf += d.toString()
      if (buf.includes('\n')) { sock.end(); resolve(JSON.parse(buf.split('\n')[0])) }
    })
    sock.on('error', reject)
  })
  const start = async (opts) => {
    const handlers = {
      onReplyThread: vi.fn(async () => ({ ok: true, commentId: 7 })),
      onResolveThread: vi.fn(async () => ({ ok: true })),
    }
    const path = ipc.startIPC({ ...handlers, ...opts })
    await waitFor(() => existsSync(path))
    return { path, ...handlers }
  }

  it('refuses reply-thread and resolve-thread by default without calling handlers', async () => {
    const { path, onReplyThread, onResolveThread } = await start()
    const reply = await request(path, { id: 1, type: 'reply-thread', threadId: 'T', body: 'hi' })
    const resolve = await request(path, { id: 2, type: 'resolve-thread', threadId: 'T' })
    for (const r of [reply, resolve]) {
      expect(r).toMatchObject({ ok: false, error: 'writes-disabled' })
      expect(r.message).toContain('allow_writes')
    }
    expect(onReplyThread).not.toHaveBeenCalled()
    expect(onResolveThread).not.toHaveBeenCalled()
    expect(await request(path, { id: 3, type: 'ping' })).toMatchObject({ pong: true })
  })

  it('review-comments tells the editor when the list is incomplete (#507)', async () => {
    const partial = { comments: [{ id: 1 }], truncated: true }
    const { path } = await start({ onReviewComments: vi.fn(async () => partial) })
    expect(await request(path, { id: 1, type: 'review-comments', prNumber: 5, repo: 'o/r' })).toMatchObject({ comments: [{ id: 1 }], truncated: true })
  })

  it('review-comments says truncated: false for a complete list (#507)', async () => {
    const { path } = await start({ onReviewComments: vi.fn(async () => [{ id: 2 }]) })
    expect(await request(path, { id: 2, type: 'review-comments', prNumber: 5, repo: 'o/r' })).toMatchObject({ truncated: false })
  })

  it('refuses every P4b write by default, and write_methods narrows the rest', async () => {
    const { path } = await start()
    const frames = [
      { type: 'review-submit', pr: 1, event: 'APPROVE' },
      { type: 'reviewers-request', pr: 1, reviewers: ['a'] },
      { type: 'run-rerun-failed', run: 1 },
      { type: 'notification-mark-read', notificationId: '1' },
      { type: 'review-submit' }, // even a malformed one is refused before its params are read
    ]
    for (const [i, f] of frames.entries()) {
      expect(await request(path, { id: i + 1, ...f })).toMatchObject({ ok: false, code: 'writes_disabled' })
    }
    ipc.stopIPC()
    const narrowed = await start({ allowWrites: true, writeMethods: ['resolve-thread'] })
    expect(await request(narrowed.path, { id: 1, type: 'reply-thread', threadId: 'T', body: 'hi' })).toMatchObject({ ok: false, error: { code: 'writes_disabled' } })
    expect(narrowed.onReplyThread).not.toHaveBeenCalled()
    expect(await request(narrowed.path, { id: 2, type: 'resolve-thread', threadId: 'T' })).toMatchObject({ ok: true })
  })

  it('rate-limits writes to 30 per minute across connections, after the gates and before validation', async () => {
    const { path, onResolveThread } = await start({ allowWrites: true })
    for (let i = 0; i < 30; i += 1) {
      expect(await request(path, { id: i, type: 'resolve-thread', threadId: 'T' })).toMatchObject({ ok: true })
    }
    expect(await request(path, { id: 31, type: 'resolve-thread', threadId: 'T' })).toMatchObject({ ok: false, error: { code: 'rate_limited' } })
    expect(await request(path, { id: 32, type: 'resolve-thread' })).toMatchObject({ ok: false, error: { code: 'rate_limited' } })
    expect(onResolveThread).toHaveBeenCalledTimes(30)
    expect(await request(path, { id: 33, type: 'ping' })).toMatchObject({ pong: true }) // reads are never limited
  })

  it('runs the handlers when allowWrites is true', async () => {
    const { path, onReplyThread, onResolveThread } = await start({ allowWrites: true })
    expect(await request(path, { id: 1, type: 'reply-thread', threadId: 'T', body: 'hi' })).toMatchObject({ ok: true, commentId: 7 })
    expect(await request(path, { id: 2, type: 'resolve-thread', threadId: 'T' })).toMatchObject({ ok: true })
    expect(onReplyThread).toHaveBeenCalledWith('T', 'hi')
    expect(onResolveThread).toHaveBeenCalledWith('T')
  })
})

describe.skipIf(!posix)('IPC message validation', () => {
  async function waitForSocket(path) {
    for (let i = 0; i < 100; i += 1) {
      const ok = await new Promise(resolve => {
        const c = connect(path)
        c.once('connect', () => { c.destroy(); resolve(true) })
        c.once('error', () => resolve(false))
      })
      if (ok) return
      await new Promise(r => setTimeout(r, 20))
    }
    throw new Error('socket never came up')
  }

  it.each(['null', '5', '"str"', 'true'])(
    'a well-formed JSON line that is not an object (%s) must not crash the process',
    async (line) => {
      const uncaught = []
      const onUncaught = err => uncaught.push(err)
      process.on('uncaughtException', onUncaught)
      try {
        const path = ipc.startIPC()
        await waitForSocket(path)
        const client = connect(path)
        await new Promise(resolve => client.once('connect', resolve))
        client.write(`${line}\n`)
        await new Promise(r => setTimeout(r, 150))
        client.destroy()
      } finally {
        process.off('uncaughtException', onUncaught)
      }
      expect(uncaught.map(e => e.message)).toEqual([])
    },
  )
})

describe.skipIf(!posix)('IPC session token (#491)', () => {
  const tokenPath = path => `${path}.token`
  const readToken = path => readFileSync(tokenPath(path), 'utf8').trim()
  const request = (path, msg, { keepOpen = false } = {}) => new Promise((resolve, reject) => {
    const sock = connect(path)
    let buf = ''
    sock.on('connect', () => sock.write(JSON.stringify(msg) + '\n'))
    sock.on('data', (d) => {
      buf += d.toString()
      if (buf.includes('\n')) {
        const reply = JSON.parse(buf.split('\n')[0])
        if (keepOpen) resolve({ reply, sock })
        else { sock.end(); resolve(reply) }
      }
    })
    sock.on('error', reject)
  })
  const start = async (opts) => {
    const handlers = { getState: vi.fn(() => ({ view: 'prs' })), onNavigate: vi.fn() }
    const path = ipc.startIPC({ ...handlers, ...opts })
    await waitFor(() => existsSync(path))
    return { path, ...handlers }
  }

  it('issues a 0600 token beside the socket and removes it on stop', async () => {
    const { path } = await start()
    expect(mode(tokenPath(path))).toBe(0o600)
    expect(readToken(path)).toMatch(/^[0-9a-f]{64}$/)
    ipc.stopIPC()
    expect(existsSync(tokenPath(path))).toBe(false)
  })

  it('rejects every request type that carries no token, without running any handler', async () => {
    const { path, getState, onNavigate } = await start()
    for (const msg of [
      { id: 1, v: 1, type: 'ping' },
      { id: 2, v: 1, type: 'state' },
      { id: 3, v: 1, type: 'navigate', view: 'prs' },
      { id: 4, v: 1, type: 'open-file', file: 'a.js' },
      { id: 5, v: 1, type: 'reply-thread', threadId: 'T', body: 'x' },
      { id: 6, v: 1, type: 'invalidate' },
    ]) {
      expect(await request(path, msg)).toMatchObject({ id: msg.id, ok: false, code: 'E_UNAUTHENTICATED' })
    }
    expect(getState).not.toHaveBeenCalled()
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it('rejects a wrong token and a request without the protocol version', async () => {
    const { path, getState } = await start()
    expect(await request(path, { id: 1, v: 1, auth: 'f'.repeat(64), type: 'state' })).toMatchObject({ ok: false, code: 'E_UNAUTHENTICATED' })
    expect(await request(path, { id: 2, auth: readToken(path), type: 'state' })).toMatchObject({ ok: false, code: 'E_VERSION' })
    expect(getState).not.toHaveBeenCalled()
  })

  it('serves a client that presents the token', async () => {
    const { path } = await start()
    const auth = readToken(path)
    expect(await request(path, { id: 1, v: 1, auth, type: 'ping' })).toMatchObject({ id: 1, pong: true })
    expect(await request(path, { id: 2, v: 1, auth, type: 'state' })).toMatchObject({ id: 2, state: { view: 'prs' } })
  })

  it('pushes events only to authenticated connections', async () => {
    const { path } = await start()
    const stranger = connect(path)
    await new Promise(resolve => stranger.once('connect', resolve))
    const heard = []
    stranger.on('data', d => heard.push(d.toString()))
    const { sock: friend, reply } = await request(path, { id: 1, v: 1, auth: readToken(path), type: 'ping' }, { keepOpen: true })
    expect(reply.pong).toBe(true)
    const got = new Promise(resolve => friend.once('data', d => resolve(JSON.parse(d.toString()))))
    ipc.emitIPC('view-changed', { view: 'issues' })
    expect(await got).toMatchObject({ type: 'event', event: 'view-changed' })
    await new Promise(r => setTimeout(r, 50))
    expect(heard.join('')).toBe('')
    stranger.destroy()
    friend.destroy()
  })

  it('drops a connection that sends an oversized line', async () => {
    const { path } = await start()
    const sock = connect(path)
    await new Promise(resolve => sock.once('connect', resolve))
    const closed = new Promise(resolve => sock.once('close', resolve))
    sock.on('error', () => {})
    sock.resume()
    sock.write('x'.repeat(1024 * 1024 + 1024))
    await closed
  })

  it('answers a frame between 64 KiB and 1 MiB (the cap is 1 MiB)', async () => {
    const { path } = await start()
    const big = 'y'.repeat(200 * 1024)
    expect(await request(path, { id: 1, v: 1, auth: readToken(path), type: 'ping', note: big })).toMatchObject({ id: 1, ok: false, error: { code: 'bad_params' } })
    expect(await request(path, { id: 2, v: 1, auth: readToken(path), type: 'ping' })).toMatchObject({ id: 2, pong: true })
  })

  it('ping is the handshake: version, protocol, capabilities, write gate, repo', async () => {
    const { path } = await start({ getState: () => ({ repo: 'o/r' }) })
    const reply = await request(path, { id: 1, v: 1, auth: readToken(path), type: 'ping' })
    expect(reply).toMatchObject({
      id: 1,
      pong: true,
      version: expect.stringMatching(/^\d+\.\d+\.\d+/),
      protocol: { major: 1, minor: expect.any(Number) },
      writes: false,
      writesEnabled: false,
      repo: { owner: 'o', name: 'r', root: expect.any(String) },
    })
    expect(reply.capabilities).toEqual(expect.arrayContaining(['ping', 'state', 'reply-thread']))
    expect(reply.writeMethods).toEqual([])
  })

  it('ping reports the effective write list: allow-list when writes are on', async () => {
    const { path } = await start({ allowWrites: true, writeMethods: ['review-submit', 'bogus'] })
    const reply = await request(path, { id: 1, v: 1, auth: readToken(path), type: 'ping' })
    expect(reply.writeMethods).toEqual(['review-submit'])
    expect(reply.protocol).toEqual({ major: 1, minor: 3 })
  })

  it('answers an unknown method and bad params with the uniform error shape', async () => {
    const { path } = await start()
    const auth = readToken(path)
    expect(await request(path, { id: 1, v: 1, auth, type: 'merge-pr' })).toEqual({ id: 1, ok: false, error: { code: 'unknown_method', message: 'unknown method' } })
    expect(await request(path, { id: 2, v: 1, auth, type: 'navigate', prNumber: 'x' })).toEqual({ id: 2, ok: false, error: { code: 'bad_params', message: 'invalid param: prNumber' } })
    expect(await request(path, { id: 3, v: 1, auth, type: 'state', extra: 1 })).toMatchObject({ ok: false, error: { code: 'bad_params' } })
  })
})

// The real app starts the server like bin/lazyhub.js does (no getState / onNavigate) and publishes its
// state through setIPCState. Before this, `state` was always {} and every repo-bound method had no repo,
// so the Neovim plugin reported "no PR open" / "pass a PR number" for everything.
describe.skipIf(!posix)('app state reaches editors (bin wiring)', () => {
  const ask = (path, msg) => new Promise((resolve, reject) => {
    const sock = connect(path)
    let buf = ''
    const auth = readFileSync(`${path}.token`, 'utf8').trim()
    sock.on('connect', () => sock.write(JSON.stringify({ v: 1, auth, ...msg }) + '\n'))
    sock.on('data', (d) => {
      buf += d.toString()
      if (buf.includes('\n')) { sock.end(); resolve(JSON.parse(buf.split('\n')[0])) }
    })
    sock.on('error', reject)
  })

  it('state and ping report what the app published, and navigate reaches the app', async () => {
    const path = ipc.startIPC({})
    expect((await ask(path, { id: 1, type: 'state' })).state).toEqual({})

    ipc.setIPCState({ repo: 'octo/demo', pane: 'prs', view: 'detail', prNumber: 7, issueNumber: null })
    expect((await ask(path, { id: 2, type: 'state' })).state).toMatchObject({ repo: 'octo/demo', prNumber: 7 })
    expect((await ask(path, { id: 3, type: 'ping' })).repo).toMatchObject({ owner: 'octo', name: 'demo' })

    const onNavigate = vi.fn()
    ipc.setIPCNavigate(onNavigate)
    await ask(path, { id: 4, type: 'navigate', view: 'diff', prNumber: 9 })
    expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ view: 'diff', prNumber: 9 }))

    ipc.setIPCNavigate(null)
    await ask(path, { id: 5, type: 'navigate', prNumber: 10 })
    expect(onNavigate).toHaveBeenCalledTimes(1)
  })
})
