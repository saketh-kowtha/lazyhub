import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { resolve } from 'path'

const execa = vi.hoisted(() => vi.fn(() => ({ unref: () => {} })))
vi.mock('execa', () => ({ execa }))

import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, realpathSync, rmSync } from 'fs'
import { createServer } from 'net'
import { tmpdir } from 'os'
import { join } from 'path'
import { openInEditor, isInsideRoot, nvimRemoteArgs, trustedNvimSocket } from './editor.js'

beforeEach(() => { execa.mockClear() })

describe('openInEditor argv', () => {
  it('keeps a path containing spaces as one custom_command argument', async () => {
    await openInEditor('/tmp/my dir/a b.js', 7, { command: 'custom', customCommand: 'myed --at {line} {file}' })
    expect(execa.mock.calls[0].slice(0, 2)).toEqual(['myed', ['--at', '7', '/tmp/my dir/a b.js']])
  })

  it('passes a leading "-" or "+" path as an absolute path', async () => {
    for (const f of ['-evil.js', '+cmd.js']) {
      execa.mockClear()
      await openInEditor(f, 3, { command: 'vim' })
      expect(execa.mock.calls[0][1]).toEqual(['+3', resolve(f)])
    }
  })

  it('applies the same protection to the $EDITOR branch', async () => {
    process.env.VISUAL = 'myvi -n'
    await openInEditor('+cmd', 2, { command: '_raw' })
    delete process.env.VISUAL
    expect(execa.mock.calls[0].slice(0, 2)).toEqual(['myvi', ['-n', '+2', resolve('+cmd')]])
  })

  it('keeps profile argv shape unchanged', async () => {
    await openInEditor('/a/b.js', 9, { command: 'vscode' })
    expect(execa.mock.calls[0].slice(0, 2)).toEqual(['code', ['--goto', '/a/b.js:9']])
  })
})

describe('inside a Neovim terminal ($NVIM)', () => {
  let dir, root, sock, server
  const saved = { NVIM: process.env.NVIM, VISUAL: process.env.VISUAL, EDITOR: process.env.EDITOR }

  beforeEach(async () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'lh-nvim-')))
    root = join(dir, 'repo')
    mkdirSync(root)
    writeFileSync(join(root, 'a.js'), 'x')
    sock = join(dir, 'nvim.sock')
    server = createServer()
    await new Promise(r => server.listen(sock, r))
    process.env.NVIM = sock
    process.env.VISUAL = 'myvi'
    delete process.env.EDITOR
    execa.mockImplementation(() => Promise.resolve({ exitCode: 0 }))
  })

  afterEach(async () => {
    await new Promise(r => server.close(r))
    rmSync(dir, { recursive: true, force: true })
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    execa.mockReset()
    execa.mockImplementation(() => ({ unref: () => {} }))
  })

  it('opens the file with a fixed nvim --server --remote argv and nothing else', async () => {
    await openInEditor(join(root, 'a.js'), 5, { root })
    expect(execa).toHaveBeenCalledTimes(1)
    expect(execa.mock.calls[0].slice(0, 2)).toEqual(['nvim', ['--server', sock, '--remote', join(root, 'a.js')]])
    expect(execa.mock.calls[0][1].join(' ')).not.toMatch(/remote-send|remote-expr/)
  })

  it('falls back to the normal editor when nvim fails', async () => {
    execa.mockImplementationOnce(() => Promise.resolve({ exitCode: 1 }))
    execa.mockImplementation(() => ({ unref: () => {} }))
    await openInEditor(join(root, 'a.js'), 5, { root })
    expect(execa.mock.calls[0][0]).toBe('nvim')
    expect(execa.mock.calls.at(-1)[0]).toBe('myvi')
  })

  it('never uses the parent nvim for a path outside the repo root, including through a symlink', async () => {
    writeFileSync(join(dir, 'secret.txt'), 's')
    symlinkSync(join(dir, 'secret.txt'), join(root, 'link.js'))
    await openInEditor(join(root, 'link.js'), 1, { root })
    await openInEditor(join(dir, 'secret.txt'), 1, { root })
    expect(execa.mock.calls.every(c => c[0] !== 'nvim' || !c[1].includes('--remote'))).toBe(true)
  })

  it('an explicitly configured editor wins over $NVIM', async () => {
    await openInEditor(join(root, 'a.js'), 2, { root, command: 'vscode' })
    expect(execa.mock.calls[0][0]).toBe('code')
  })

  it('rejects an $NVIM that is relative, missing, a plain file or not ours', () => {
    expect(trustedNvimSocket({ NVIM: sock })).toBe(sock)
    expect(trustedNvimSocket({})).toBeNull()
    expect(trustedNvimSocket({ NVIM: 'nvim.sock' })).toBeNull()
    expect(trustedNvimSocket({ NVIM: join(dir, 'nope.sock') })).toBeNull()
    expect(trustedNvimSocket({ NVIM: join(root, 'a.js') })).toBeNull()
  })

  it('pure helpers: root containment and argv shape', () => {
    expect(isInsideRoot('/r', '/r/a/b')).toBe(true)
    expect(isInsideRoot('/r', '/r')).toBe(false)
    expect(isInsideRoot('/r', '/r2/a')).toBe(false)
    expect(isInsideRoot('/r', '/x/../etc')).toBe(false)
    expect(nvimRemoteArgs('/s', '/r/a')).toEqual(['--server', '/s', '--remote', '/r/a'])
  })
})
