import { describe, expect, it } from 'vitest'
import { commandText, currentVersion, detectInstall, installFromPath, runningPath } from './install.js'

describe('installFromPath', () => {
  it.each([
    '/opt/homebrew/Cellar/lazyhub/27.0.4/libexec/lib/node_modules/lazyhub/dist/lazyhub.js',
    '/usr/local/Cellar/lazyhub/27.0.4/libexec/lib/node_modules/lazyhub/dist/lazyhub.js',
    '/home/linuxbrew/.linuxbrew/Cellar/lazyhub/27.0.4/libexec/lib/node_modules/lazyhub/dist/lazyhub.js',
  ])('Homebrew (even though the tarball sits under node_modules): %s', (p) => {
    const info = installFromPath(p)
    expect(info.method).toBe('brew')
    expect(commandText(info.commands[0])).toBe('brew upgrade lazyhub')
  })

  it('npm global', () => {
    for (const p of ['/usr/local/lib/node_modules/lazyhub/dist/lazyhub.js', '/home/me/.nvm/versions/node/v22.1.0/lib/node_modules/lazyhub/dist/lazyhub.js']) {
      const info = installFromPath(p)
      expect(info.method).toBe('npm')
      expect(commandText(info.commands[0])).toBe('npm install -g lazyhub@latest')
    }
  })

  it('npx has no command', () => {
    const info = installFromPath('/home/me/.npm/_npx/abc123/node_modules/lazyhub/dist/lazyhub.js')
    expect(info.method).toBe('npx')
    expect(info.commands).toEqual([])
    expect(info.note).toMatch(/npx fetches the latest/)
  })

  it('unknown says so and offers both', () => {
    const info = installFromPath('/home/me/src/lazyhub/dist/lazyhub.js')
    expect(info.method).toBe('unknown')
    expect(info.commands.map(commandText)).toEqual(['brew upgrade lazyhub', 'npm install -g lazyhub@latest'])
    expect(info.note).toMatch(/could not tell/)
  })

  it('handles Windows separators', () => {
    expect(installFromPath('C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\lazyhub\\dist\\lazyhub.js').method).toBe('unknown')
    expect(installFromPath('C:\\Users\\me\\AppData\\Local\\npm-cache\\_npx\\1\\node_modules\\lazyhub\\x.js').method).toBe('npx')
  })
})

describe('runningPath / detectInstall', () => {
  it('resolves symlinks of argv[1] (a brew or npm bin link) before detecting', () => {
    const realpath = (p) => (p === '/opt/homebrew/bin/lazyhub' ? '/opt/homebrew/Cellar/lazyhub/27.0.4/libexec/lib/node_modules/lazyhub/dist/lazyhub.js' : p)
    expect(detectInstall({ argv1: '/opt/homebrew/bin/lazyhub', realpath }).method).toBe('brew')
  })

  it('falls back to the module URL, then to unknown', () => {
    const realpath = (p) => { if (p.startsWith('/bad')) throw new Error('ENOENT'); return p }
    expect(runningPath({ argv1: '/bad', moduleUrl: 'file:///usr/local/lib/node_modules/lazyhub/dist/a.js', realpath })).toBe('/usr/local/lib/node_modules/lazyhub/dist/a.js')
    expect(detectInstall({ argv1: '/bad', moduleUrl: 'file:///bad/x.js', realpath }).method).toBe('unknown')
  })

  it('the commands are frozen argument arrays', () => {
    const { commands } = installFromPath('/usr/local/lib/node_modules/lazyhub/dist/lazyhub.js')
    expect(Array.isArray(commands[0].args)).toBe(true)
    expect(Object.isFrozen(commands[0].args)).toBe(true)
  })
})

describe('currentVersion', () => {
  it('reads this repository package.json', () => {
    expect(currentVersion()).toMatch(/^\d+\.\d+\.\d+/)
  })
  it('is unknown when no package.json named lazyhub is readable', () => {
    expect(currentVersion({ read: () => JSON.stringify({ name: 'other', version: '1.0.0' }) })).toBe('unknown')
    expect(currentVersion({ read: () => { throw new Error('x') } })).toBe('unknown')
  })
})
