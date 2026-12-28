// @ts-nocheck
/**
 * site-links.test.js - the GitHub Pages site in site/ stays self-contained: every internal link and
 * fragment resolves, the only third-party links are plain anchors to GitHub or npm, the script stays
 * small, and every page has one h1. Uses node:fs only.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SITE = fileURLToPath(new URL('../site/', import.meta.url))
const ALLOWED_HOSTS = new Set(['github.com', 'www.npmjs.com', 'npmjs.com'])
const SCRIPT_BUDGET_BYTES = 8 * 1024

const walk = dir => readdirSync(dir, { withFileTypes: true })
  .flatMap(e => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]))
const rel = file => file.slice(SITE.length)
const pages = walk(SITE).filter(f => f.endsWith('.html'))

// Every opening tag in the page with its lower-cased attributes.
function tagsOf(html) {
  return [...html.matchAll(/<([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g)].map(m => ({
    tag: m[1].toLowerCase(),
    attrs: Object.fromEntries([...m[2].matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map(a => [a[1].toLowerCase(), a[2]])),
  }))
}

const idsOf = file => new Set([...readFileSync(file, 'utf8').matchAll(/\sid="([^"]+)"/g)].map(m => m[1]))

describe('site/ internal links', () => {
  it.each(pages.map(p => [rel(p), p]))('%s: every relative href and src resolves, fragments included', (_name, page) => {
    const html = readFileSync(page, 'utf8')
    for (const { attrs } of tagsOf(html)) {
      for (const value of [attrs.href, attrs.src].filter(v => v !== undefined)) {
        if (/^(mailto:|data:|javascript:)/.test(value) || /^https?:/.test(value)) continue
        const [path, fragment] = value.split('#')
        const target = path ? resolve(dirname(page), path) : page
        expect(existsSync(target), `${rel(page)} links to missing ${value}`).toBe(true)
        if (fragment && target.endsWith('.html')) {
          expect(idsOf(target).has(fragment), `${rel(page)} links to missing #${fragment} in ${value}`).toBe(true)
        }
      }
    }
  })
})

describe('site/ makes no third-party requests', () => {
  it.each(pages.map(p => [rel(p), p]))('%s: src is never remote; href is remote only for GitHub and npm', (_name, page) => {
    for (const { tag, attrs } of tagsOf(readFileSync(page, 'utf8'))) {
      if (attrs.src && /^https?:/.test(attrs.src)) throw new Error(`${rel(page)} loads ${attrs.src}`)
      if (tag === 'link' && attrs.rel === 'canonical') continue
      if (attrs.href && /^https?:/.test(attrs.href)) {
        const host = new URL(attrs.href).hostname
        expect(ALLOWED_HOSTS.has(host), `${rel(page)} links to ${attrs.href}`).toBe(true)
      }
    }
  })

  it('the stylesheet and script load nothing remote', () => {
    for (const name of ['assets/site.css', 'assets/site.js']) {
      expect(readFileSync(join(SITE, name), 'utf8'), name).not.toMatch(/https?:\/\/|@import/)
    }
  })

  it('site.js stays under the 8 KB budget', () => {
    expect(statSync(join(SITE, 'assets/site.js')).size).toBeLessThan(SCRIPT_BUDGET_BYTES)
  })
})

const isRedirect = page => /<meta http-equiv="refresh"/i.test(readFileSync(page, 'utf8'))

describe('site/ pages', () => {
  it.each(pages.filter(p => !isRedirect(p)).map(p => [rel(p), p]))('%s has exactly one h1', (_name, page) => {
    expect((readFileSync(page, 'utf8').match(/<h1[\s>]/g) || []).length).toBe(1)
  })
})

describe('search index text', () => {
  it('drops script and style blocks in any case and with odd end tags', async () => {
    const { plain } = await import('../scripts/gen-site.mjs')
    expect(plain('a<SCRIPT>x</SCRIPT >b')).toBe('a b')
    expect(plain('a<script>x</script foo>b')).toBe('a b')
    expect(plain('a<Style>y</style>b')).toBe('a b')
  })
})
