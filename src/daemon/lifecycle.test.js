import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'fs'
import { join } from 'path'
import { createServer } from 'net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { daemonPidPath, daemonSocketPath, ensureSocketDir, isEndpointLive, removeStaleSocket, requestDaemon } from './lifecycle.js'
import { PROTOCOL_VERSION } from './protocol.js'

const tempDirs = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('daemon lifecycle helpers', () => {
  it('resolves configured unix socket and pid paths', () => {
    const config = {
      daemon: {
        socket_path: '~/.config/lazyhub/test-daemon.sock',
        pid_file: '~/.config/lazyhub/test-daemon.pid',
      },
    }
    expect(daemonSocketPath(config)).toContain('test-daemon.sock')
    expect(daemonPidPath(config)).toContain('test-daemon.pid')
  })

  it('rejects cleanly when no daemon is listening', async () => {
    const dir = mkdtempSync(join(process.cwd(), '.lazyhub-daemon-test-'))
    tempDirs.push(dir)
    const socketPath = join(dir, 'daemon.sock')
    ensureSocketDir(socketPath)
    await expect(requestDaemon(socketPath, { type: 'status', id: 'test' }, 50)).rejects.toThrow()
  })
})

// A one-connection NDJSON peer on a temp unix socket: records what the client sent and answers
// with `reply(request, socket)`.
async function fakeDaemon(reply) {
  const root = mkdtempSync(join('/tmp', 'lh-req-'))
  tempDirs.push(root)
  const socketPath = join(root, 'd.sock')
  const received = []
  const server = createServer(socket => {
    let buf = ''
    socket.on('data', chunk => {
      buf += chunk.toString()
      const lines = buf.split('\n')
      buf = lines.pop()
      for (const line of lines) { const req = JSON.parse(line); received.push(req); reply(req, socket) }
    })
  })
  await new Promise(resolve => server.listen(socketPath, resolve))
  servers.push(server)
  return { socketPath, received, root }
}
const servers = []
afterEach(() => { for (const s of servers.splice(0)) s.close() })

describe.skipIf(process.platform === 'win32')('requestDaemon round trip', () => {
  it('stamps the protocol version and id, skips noise and other ids, and resolves the matching reply split across chunks', async () => {
    const { socketPath, received } = await fakeDaemon((req, socket) => {
      socket.write('not json\n\n')
      socket.write(JSON.stringify({ id: 'someone-else', ok: false }) + '\n')
      const line = JSON.stringify({ id: req.id, ok: true, result: { pid: 42 } }) + '\n'
      socket.write(line.slice(0, 10))
      setTimeout(() => socket.write(line.slice(10)), 5)
    })
    const res = await requestDaemon(socketPath, { type: 'status', id: 'r1' }, 2000)
    expect(res).toEqual({ id: 'r1', ok: true, result: { pid: 42 } })
    expect(received).toEqual([{ type: 'status', id: 'r1', v: PROTOCOL_VERSION }])
  })

  it('attaches the session secret only when a token path is given', async () => {
    const { socketPath, received, root } = await fakeDaemon((req, socket) => socket.write(JSON.stringify({ id: req.id, ok: true }) + '\n'))
    const tokenPath = join(root, 'daemon.token')
    writeFileSync(tokenPath, 'test-session-secret\n')
    await requestDaemon(socketPath, { type: 'status', id: 'a' }, 2000)
    await requestDaemon(socketPath, { type: 'status', id: 'b' }, 2000, { tokenPath })
    expect(received[0]).not.toHaveProperty('auth')
    expect(received[1].auth).toBe('test-session-secret')
  })

  it('rejects with the daemon error and its code', async () => {
    const { socketPath } = await fakeDaemon((req, socket) => socket.write(JSON.stringify({ id: req.id, error: 'not authorized', code: 'ERR_UNAUTHENTICATED' }) + '\n'))
    await expect(requestDaemon(socketPath, { type: 'status', id: 'e' }, 2000)).rejects.toMatchObject({ message: 'not authorized', code: 'ERR_UNAUTHENTICATED' })
  })

  it('times out when the daemon never answers', async () => {
    const { socketPath } = await fakeDaemon(() => {})
    await expect(requestDaemon(socketPath, { type: 'status', id: 't' }, 50)).rejects.toThrow('daemon request timed out')
  })

  it('isEndpointLive is true while something listens and false once nothing is there', async () => {
    const { socketPath } = await fakeDaemon(() => {})
    expect(await isEndpointLive(socketPath)).toBe(true)
    expect(await isEndpointLive(join(socketPath, '..', 'absent.sock'))).toBe(false)
  })
})

describe.skipIf(process.platform === 'win32')('daemon socket hardening', () => {
  it('rejects a symlinked socket dir and a squatted socket path, and tightens a loose owned dir', () => {
    const root = mkdtempSync(join('/tmp', 'lh-life-'))
    tempDirs.push(root)
    mkdirSync(join(root, 'real'), { mode: 0o755 })
    symlinkSync(join(root, 'real'), join(root, 'link'))
    expect(() => ensureSocketDir(join(root, 'link', 'daemon.sock'))).toThrow(/symlink/)

    ensureSocketDir(join(root, 'real', 'daemon.sock'))
    expect(statSync(join(root, 'real')).mode & 0o777).toBe(0o700)

    const target = join(root, 'victim')
    writeFileSync(target, 'keep')
    symlinkSync(target, join(root, 'real', 'daemon.sock'))
    expect(() => removeStaleSocket(join(root, 'real', 'daemon.sock'))).toThrow(/symlink/)
    expect(readFileSync(target, 'utf8')).toBe('keep')
  })

  it('rejects a socket dir owned by another user', () => {
    const root = mkdtempSync(join('/tmp', 'lh-life-'))
    tempDirs.push(root)
    vi.spyOn(process, 'getuid').mockReturnValue(process.getuid() + 1)
    expect(() => ensureSocketDir(join(root, 'daemon.sock'))).toThrow(/not owned/)
  })
})

describe('daemon Windows pipe name', () => {
  it('is random, stable per install, and not derived from the username', () => {
    const dir = mkdtempSync(join(process.cwd(), '.lazyhub-daemon-test-'))
    const other = mkdtempSync(join(process.cwd(), '.lazyhub-daemon-test-'))
    tempDirs.push(dir, other)
    const config = { daemon: { pid_file: join(dir, 'd.pid') } }
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'win32' })
    try {
      const first = daemonSocketPath(config)
      expect(first).toMatch(/^\\\\\.\\pipe\\lazyhub-[0-9a-f]{32}$/)
      expect(daemonSocketPath(config)).toBe(first)
      expect(daemonSocketPath({ daemon: { pid_file: join(other, 'd.pid') } })).not.toBe(first)
    } finally {
      Object.defineProperty(process, 'platform', platform)
    }
  })
})
