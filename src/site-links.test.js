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
        // The 404 page is served from any path, so its links start with / and mean the site root.
        const target = path ? (path.startsWith('/') ? join(SITE, path) : resolve(dirname(page), path)) : page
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
    for (const name of ['assets/site.css', 'assets/site.js', 'assets/search.js']) {
      expect(readFileSync(join(SITE, name), 'utf8'), name).not.toMatch(/https?:\/\/|@import/)
    }
  })

  it('site.js stays under the 8 KB budget', () => {
    expect(statSync(join(SITE, 'assets/site.js')).size).toBeLessThan(SCRIPT_BUDGET_BYTES)
  })

  it('search.js (the search box and the / shortcut) stays under its own 8 KB budget', () => {
    expect(statSync(join(SITE, 'assets/search.js')).size).toBeLessThan(SCRIPT_BUDGET_BYTES)
  })

  it('the fonts are self-hosted and licensed: every @font-face file exists next to its OFL text', () => {
    const css = readFileSync(join(SITE, 'assets/site.css'), 'utf8')
    const files = [...css.matchAll(/@font-face[^}]*url\("([^"]+)"\)/g)].map(m => m[1])
    expect(files.length).toBeGreaterThan(0)
    for (const f of files) expect(existsSync(join(SITE, 'assets', f)), f).toBe(true)
    expect(existsSync(join(SITE, 'assets/fonts/OFL-MartianMono.txt'))).toBe(true)
    expect(existsSync(join(SITE, 'assets/fonts/OFL-Figtree.txt'))).toBe(true)
    expect(css).toMatch(/font-display:\s*swap/)
  })
})

const isRedirect = page => /<meta http-equiv="refresh"/i.test(readFileSync(page, 'utf8'))

describe('site/ pages', () => {
  it.each(pages.filter(p => !isRedirect(p)).map(p => [rel(p), p]))('%s has exactly one h1', (_name, page) => {
    expect((readFileSync(page, 'utf8').match(/<h1[\s>]/g) || []).length).toBe(1)
  })
})

describe('sitemap.xml', () => {
  const sitemap = readFileSync(join(SITE, 'sitemap.xml'), 'utf8')
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1])

  it('lists URLs that resolve to a file in site/, each with a lastmod date', () => {
    expect(locs.length).toBeGreaterThan(10)
    for (const loc of locs) {
      expect(loc.startsWith('https://lazyhub.dev/'), loc).toBe(true)
      const path = loc.slice('https://lazyhub.dev/'.length) || 'index.html'
      expect(existsSync(join(SITE, path)), `${loc} has no file`).toBe(true)
    }
    expect([...sitemap.matchAll(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/g)].length).toBe(locs.length)
  })

  it('lists every indexable page and no redirect stub or 404', () => {
    for (const page of pages.filter(p => !isRedirect(p) && rel(p) !== '404.html')) {
      const path = rel(page)
      expect(locs, path).toContain(path === 'index.html' ? 'https://lazyhub.dev/' : `https://lazyhub.dev/${path}`)
    }
    expect(locs.some(l => l.endsWith('/404.html'))).toBe(false)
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
