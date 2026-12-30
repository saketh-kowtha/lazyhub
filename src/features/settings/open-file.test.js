import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { parse } from 'smol-toml'
import { editorCommand, ensureConfigFile, checkConfigText } from './open-file.js'

describe('editorCommand', () => {
  const F = '/home/me/.config/lazyhub/lazyhub.toml'
  const cmd = (editor, line = 12, env = {}) => editorCommand(F, line, { EDITOR: editor, ...env })

  it.each(['vim', 'nvim', 'nano', 'emacs', 'micro', 'hx', '/usr/local/bin/vim'])('%s gets +LINE before the file', (ed) => {
    expect(cmd(ed)).toEqual({ cmd: ed, args: ['+12', F] })
  })

  it('code and cursor get --goto file:line and wait for the tab to close', () => {
    expect(cmd('code')).toEqual({ cmd: 'code', args: ['--wait', '--goto', `${F}:12`] })
    expect(cmd('cursor')).toEqual({ cmd: 'cursor', args: ['--wait', '--goto', `${F}:12`] })
  })

  it('zed takes file:line', () => {
    expect(cmd('zed')).toEqual({ cmd: 'zed', args: ['--wait', `${F}:12`] })
  })

  it('an unknown editor just opens the file', () => {
    expect(cmd('mystery-edit')).toEqual({ cmd: 'mystery-edit', args: [F] })
  })

  it('keeps the editor\'s own flags and prefers $VISUAL over $EDITOR, falling back to vi', () => {
    expect(cmd('vim -p', 3)).toEqual({ cmd: 'vim', args: ['-p', '+3', F] })
    expect(editorCommand(F, 2, { VISUAL: 'nano', EDITOR: 'vim' })).toEqual({ cmd: 'nano', args: ['+2', F] })
    expect(editorCommand(F, 2, {})).toEqual({ cmd: 'vi', args: ['+2', F] })
  })

  it('never goes through a shell: metacharacters are plain argv entries, control characters refuse', () => {
    const r = cmd('vim; rm -rf ~')
    expect(r.cmd).toBe('vim;')
    expect(r.args).toEqual(['rm', '-rf', '~', F])
    expect(cmd('vim\n:!x')).toBeNull()
  })

  it('open-file.js has no shell, exec or spawn of its own', () => {
    const src = readFileSync(new URL('./open-file.js', import.meta.url), 'utf8')
    const imports = (src.match(/^import .*$/gm) || []).join('\n')
    expect(imports).not.toMatch(/child_process|execa/)
    expect(src).not.toMatch(/shell:\s*true|\bexecSync\(|\bspawn(Sync)?\(/)
  })
})

describe('ensureConfigFile', () => {
  let dir
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined })

  it('creates the file from the commented defaults only when it is absent', () => {
    dir = mkdtempSync(join(tmpdir(), 'lazyhub-open-'))
    const file = join(dir, 'sub', 'lazyhub.toml')
    expect(ensureConfigFile(file)).toBe(true)
    const text = readFileSync(file, 'utf8')
    expect(text).toContain('# [layout]')
    expect(text).toContain('# sidebar_width')
    expect(Object.keys(parse(text))).toEqual([]) // every setting is commented out
    expect(statSync(file).mode & 0o077).toBe(0)
    writeFileSync(file, '[layout]\nsidebar_width = 31\n')
    expect(ensureConfigFile(file)).toBe(false)
    expect(readFileSync(file, 'utf8')).toBe('[layout]\nsidebar_width = 31\n')
  })

  it('creates nothing while the file exists, even when empty', () => {
    dir = mkdtempSync(join(tmpdir(), 'lazyhub-open-'))
    const file = join(dir, 'lazyhub.toml')
    writeFileSync(file, '')
    expect(ensureConfigFile(file)).toBe(false)
    expect(readFileSync(file, 'utf8')).toBe('')
    expect(existsSync(file)).toBe(true)
  })
})

describe('checkConfigText', () => {
  it('a good file has no problems', () => {
    expect(checkConfigText('[layout]\nsidebar_width = 30\n')).toEqual({ valid: true, problems: [] })
  })

  it('lists each dropped setting with its line', () => {
    const text = '[layout]\nsidebar_width = "wide"\n\n[ui]\ncolour = "red"\n\n[bogus]\nx = 1\n'
    const { valid, problems } = checkConfigText(text)
    expect(valid).toBe(true)
    expect(problems.map(p => p.line)).toEqual([2, 5, 7])
    expect(problems[0].message).toContain('[layout].sidebar_width')
    expect(problems[1].message).toContain('unknown key "colour" in [ui]')
    expect(problems[2].message).toContain('unknown config section [bogus]')
  })

  it('a file that is not TOML is invalid, with the line the parser gives', () => {
    const r = checkConfigText('[layout]\nsidebar_width = = 3\n')
    expect(r.valid).toBe(false)
    expect(r.problems).toHaveLength(1)
    expect(r.problems[0].line).toBe(2)
    expect(r.problems[0].message).toMatch(/\S/)
  })
})
