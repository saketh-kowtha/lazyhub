import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
const read = p => readFileSync(join(ROOT, p), 'utf8')

describe('brand assets', () => {
  it('ships every brand file', () => {
    for (const f of ['logo.svg', 'logo-dark.svg', 'logo-light.svg', 'mark.svg', 'mark-16.svg', 'README.md']) {
      expect(existsSync(join(ROOT, 'assets/brand', f)), f).toBe(true)
    }
  })

  it('README banner is a picture with dark and light sources, alt text and absolute URLs', () => {
    const readme = read('README.md')
    const picture = readme.match(/<picture>[\s\S]*?<\/picture>/)?.[0] ?? ''
    expect(picture).toMatch(/<source media="\(prefers-color-scheme: dark\)" srcset="https:\/\/[^"]*logo-dark\.svg">/)
    expect(picture).toMatch(/<source media="\(prefers-color-scheme: light\)" srcset="https:\/\/[^"]*logo-light\.svg">/)
    expect(picture).toMatch(/<img alt="lazyhub" src="https:\/\/[^"]*logo-light\.svg"/)
    expect(readme.indexOf('<h1')).toBeLessThan(readme.indexOf('<picture>'))
  })
})
