// @ts-nocheck
/**
 * site-seo.test.js - accessibility, SEO and agent discoverability of the GitHub Pages site (#889).
 * Static checks on site/**: unique title, description and canonical; Open Graph and Twitter tags; JSON-LD;
 * landmarks, skip link, lang, headings, image alt; computed colour contrast; robots.txt; Markdown copies.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { build, DOCS, htmlToMarkdown, jsonLdFor, markdownPath } from '../scripts/gen-site.mjs'

const SITE = fileURLToPath(new URL('../site/', import.meta.url))
const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]))
const read = rel => readFileSync(join(SITE, rel), 'utf8')
const all = walk(SITE).filter(f => f.endsWith('.html')).map(f => ({ rel: f.slice(SITE.length), html: readFileSync(f, 'utf8') }))
const pages = all.filter(p => !/<meta http-equiv="refresh"/i.test(p.html))
const indexable = pages.filter(p => p.rel !== '404.html')
const meta = (html, key) => (html.match(new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)"`)) || [])[1]
const ldOf = html => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]))

describe('every page: head', () => {
  it('has a unique title, a unique description and a canonical URL that names the page', () => {
    const titles = new Set()
    const descriptions = new Set()
    for (const { rel, html } of indexable) {
      const title = (html.match(/<title>([^<]+)<\/title>/) || [])[1]
      const description = meta(html, 'description')
      const canonical = (html.match(/<link rel="canonical" href="([^"]+)"/) || [])[1]
      expect(title, rel).toBeTruthy()
      expect(description, rel).toBeTruthy()
      expect(titles.has(title), `${rel} repeats the title "${title}"`).toBe(false)
      expect(descriptions.has(description), `${rel} repeats a description`).toBe(false)
      titles.add(title)
      descriptions.add(description)
      expect(canonical, rel).toBe(rel === 'index.html' ? 'https://lazyhub.dev/' : `https://lazyhub.dev/${rel}`)
    }
  })

  it('has lang, a viewport and a charset', () => {
    for (const { rel, html } of pages) {
      expect(html, rel).toMatch(/<html lang="en">/)
      expect(html, rel).toMatch(/<meta name="viewport"/)
      expect(html, rel).toMatch(/<meta charset="utf-8">/)
    }
  })

  it('has Open Graph and Twitter tags that match the page, with one shared image that exists', () => {
    const images = new Set()
    for (const { rel, html } of indexable) {
      expect(meta(html, 'og:title'), rel).toBe((html.match(/<title>([^<]+)<\/title>/) || [])[1])
      expect(meta(html, 'og:description'), rel).toBe(meta(html, 'description'))
      expect(meta(html, 'og:url'), rel).toBe((html.match(/<link rel="canonical" href="([^"]+)"/) || [])[1])
      expect(meta(html, 'og:type'), rel).toBe(rel === 'index.html' ? 'website' : 'article')
      expect(meta(html, 'twitter:card'), rel).toBe('summary_large_image')
      expect(meta(html, 'twitter:title'), rel).toBeTruthy()
      expect(meta(html, 'og:image:alt'), rel).toBeTruthy()
      expect(meta(html, 'twitter:image'), rel).toBe(meta(html, 'og:image'))
      images.add(meta(html, 'og:image'))
    }
    expect(images.size).toBe(1)
    const [image] = [...images]
    expect(image.startsWith('https://lazyhub.dev/')).toBe(true)
    expect(existsSync(join(SITE, image.slice('https://lazyhub.dev/'.length)))).toBe(true)
  })

  it('has an icon, an apple-touch-icon that exists and a Markdown alternate on docs pages', () => {
    for (const { rel, html } of pages) {
      expect(html, rel).toMatch(/<link rel="icon" href="data:image\/svg\+xml,/)
      expect(html, rel).toContain('rel="apple-touch-icon"')
    }
    expect(existsSync(join(SITE, 'assets/img/apple-touch-icon.png'))).toBe(true)
    for (const d of DOCS) {
      const html = read(d.path)
      const href = (html.match(/<link rel="alternate" type="text\/markdown" href="([^"]+)"/) || [])[1]
      expect(href, d.path).toBe(markdownPath(d.path).split('/').pop())
      expect(existsSync(join(SITE, 'docs', href)), `${d.path} points at a missing ${href}`).toBe(true)
    }
  })
})

describe('JSON-LD', () => {
  it('the landing page carries a SoftwareApplication with no ratings, reviews or offers', () => {
    const [app, ...rest] = ldOf(read('index.html'))
    expect(rest).toEqual([])
    expect(app['@type']).toBe('SoftwareApplication')
    expect(app.applicationCategory).toBe('DeveloperApplication')
    expect(app.operatingSystem).toBe('macOS, Linux, Windows')
    expect(app.softwareVersion).toBeUndefined()
    expect(app.license).toMatch(/MIT/)
    expect(app.downloadUrl).toBe('https://www.npmjs.com/package/lazyhub')
    expect(app.url).toBe('https://lazyhub.dev/')
    expect(JSON.stringify(app)).not.toMatch(/aggregateRating|"review"|"offers"|ratingValue/i)
  })

  it('every docs page carries a TechArticle and a BreadcrumbList that ends at the page', () => {
    for (const d of DOCS) {
      const types = ldOf(read(d.path)).map(x => x['@type'])
      expect(types, d.path).toEqual(['TechArticle', 'BreadcrumbList'])
      const crumbs = ldOf(read(d.path))[1].itemListElement
      expect(crumbs[0].item).toBe('https://lazyhub.dev/')
      if (d.path !== 'docs/index.html') expect(crumbs.at(-1).item).toBe(`https://lazyhub.dev/${d.path}`)
    }
  })

  it('the 404 page and the redirect stubs carry none, and "<" cannot close the script early', () => {
    expect(ldOf(read('404.html'))).toEqual([])
    const ld = jsonLdFor({ from: 'docs/x.html', title: 't', description: '</script><b>', url: 'https://lazyhub.dev/docs/x.html', headline: 'h' })
    expect(ld[0].description).toBe('</script><b>')
    expect(read('docs/index.html')).not.toContain('</script><b>')
  })
})

describe('every page: landmarks, headings, images', () => {
  const mainOf = html => (html.match(/<main\b[\s\S]*?<\/main>/) || [''])[0]

  it('has a skip link to main, header, labelled nav, main and footer', () => {
    for (const { rel, html } of pages) {
      expect(html, rel).toMatch(/<a class="skip" href="#main">/)
      expect(html, rel).toMatch(/<main id="main"/)
      expect(html, rel).toMatch(/<header\b/)
      expect(html, rel).toMatch(/<footer\b/)
      const navs = [...html.matchAll(/<nav\b([^>]*)>/g)]
      expect(navs.length, rel).toBeGreaterThan(0)
      for (const n of navs) expect(n[1], `${rel}: nav without a label`).toMatch(/aria-label="[^"]+"/)
    }
  })

  it('has one h1 and headings that never skip a level', () => {
    for (const { rel, html } of pages) {
      const levels = [...mainOf(html).matchAll(/<h([1-6])\b/g)].map(m => Number(m[1]))
      expect(levels.filter(l => l === 1).length, rel).toBe(1)
      expect(levels[0], rel).toBe(1)
      levels.forEach((l, i) => { if (i) expect(l, `${rel}: h${l} follows h${levels[i - 1]}`).toBeLessThanOrEqual(levels[i - 1] + 1) })
    }
  })

  it('gives every image an alt, and every scrollable code block and table a focus stop and a label', () => {
    for (const { rel, html } of pages) {
      for (const img of html.matchAll(/<img\b[^>]*>/g)) expect(img[0], rel).toMatch(/\salt="[^"]+"/)
      for (const pre of html.matchAll(/<pre\b[^>]*>/g)) expect(pre[0], rel).toMatch(/tabindex="0"[^>]*aria-label="[^"]+"/)
      for (const wrap of html.matchAll(/<div class="table-wrap"[^>]*>/g)) expect(wrap[0], rel).toMatch(/tabindex="0"/)
    }
  })

  it('wires the search box as a combobox that advertises the / shortcut, with a live region', () => {
    for (const { rel, html } of pages) {
      expect(html, rel).toMatch(/<input id="site-search"[^>]*role="combobox"[^>]*aria-keyshortcuts="\/"[^>]*aria-expanded="false"/)
      expect(html, rel).toMatch(/<ul id="site-results" class="results" role="listbox"/)
      expect(html, rel).toContain('<kbd class="slash" aria-hidden="true">/</kbd>')
      expect(html, rel).toContain('data-live')
    }
  })

  it('links llms.txt and llms-full.txt from the footer of every page', () => {
    for (const { rel, html } of pages) {
      const footer = (html.match(/<footer\b[\s\S]*?<\/footer>/) || [''])[0]
      expect(footer, rel).toContain('llms.txt"')
      expect(footer, rel).toContain('llms-full.txt"')
    }
  })

  it('has a useful 404 page: root-absolute links, noindex, the docs and a search hint', () => {
    const html = read('404.html')
    expect(html).toContain('<meta name="robots" content="noindex">')
    expect(html).toContain('href="/assets/site.css"')
    expect(html).toContain('href="/docs/install.html"')
    expect(html).toContain('<kbd>/</kbd>')
  })
})

describe('colour contrast (WCAG 2.2 AA), computed from the CSS custom properties', () => {
  const css = read('assets/site.css')
  const vars = block => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map(m => [m[1], m[2]]))
  const light = vars(css.match(/^:root \{([^}]*)\}/m)[1])
  const darkAuto = vars(css.match(/prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme="light"\]\)\s*\{([^}]*)\}/)[1])
  const darkSet = vars(css.match(/:root\[data-theme="dark"\]\s*\{([^}]*)\}/)[1])
  const lum = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }

  it('the two dark palettes (system preference and the toggle) are identical', () => {
    expect(darkAuto).toEqual(darkSet)
  })

  it('computes the WCAG formula correctly', () => {
    expect(ratio('#000000', '#ffffff')).toBeCloseTo(21, 1)
    expect(ratio('#777777', '#ffffff')).toBeLessThan(4.5)
  })

  for (const [name, theme] of [['light', light], ['dark', { ...light, ...darkSet }]]) {
    it(`${name}: body, muted and link text reach 4.5:1 on every surface`, () => {
      for (const surface of ['bg', 'code-bg', 'card-bg']) {
        for (const fg of ['fg', 'muted', 'link']) expect(ratio(theme[fg], theme[surface]), `${fg} on ${surface}`).toBeGreaterThanOrEqual(4.5)
      }
      expect(ratio(theme['accent-fg'], theme.accent), 'button text').toBeGreaterThanOrEqual(4.5)
    })

    it(`${name}: focus ring, control borders and the brand mark reach 3:1`, () => {
      for (const surface of ['bg', 'code-bg', 'card-bg']) expect(ratio(theme.focus, theme[surface]), `focus on ${surface}`).toBeGreaterThanOrEqual(3)
      expect(ratio(theme.control, theme.bg), 'control border').toBeGreaterThanOrEqual(3)
      expect(ratio(theme.brand, theme.bg), 'brand green (large wordmark text and logo only)').toBeGreaterThanOrEqual(3)
    })
  }
})

describe('robots.txt', () => {
  const robots = read('robots.txt')

  it('allows everything, names the sitemap and points to llms.txt, with explicit allows for the main crawlers', () => {
    expect(robots).toMatch(/^Sitemap: https:\/\/lazyhub\.dev\/sitemap\.xml$/m)
    expect(robots).toContain('/llms.txt')
    expect(robots).not.toMatch(/^Disallow:\s*\S/m)
    for (const bot of ['Googlebot', 'Bingbot', 'GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended']) expect(robots).toContain(`User-agent: ${bot}\nAllow: /`)
  })
})

describe('Markdown copies of the docs pages', () => {
  it('exist for every docs page, are checked by gen-site, and are listed in llms.txt', () => {
    const entries = build()
    for (const d of DOCS) {
      const path = markdownPath(d.path)
      const entry = entries.find(e => e.file.endsWith(`/site/${path}`))
      expect(entry, `${path} is not generated`).toBeTruthy()
      expect(entry.current, `${path} is stale: run node scripts/gen-site.mjs`).toBe(entry.next)
      expect(read('llms.txt'), path).toContain(`](https://lazyhub.dev/${path})`)
      expect(entry.next, path).toMatch(/^# /)
    }
    for (const f of ['sitemap.xml', 'robots.txt', 'assets/lastmod.json']) expect(entries.some(e => e.file.endsWith(`/site/${f}`)), f).toBe(true)
  })

  it('keep headings, lists, code and tables as Markdown and leak no layout or tags', () => {
    const keys = read('docs/keybindings.md')
    expect(keys).toMatch(/^## Everywhere$/m)
    expect(keys).toMatch(/^\| --- \| --- \|$/m)
    expect(read('docs/install.md')).toMatch(/^```\nnpm install -g lazyhub\n```$/m)
    for (const d of DOCS) {
      const md = read(markdownPath(d.path))
      expect(md.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, ''), d.path).not.toMatch(/<\/?(div|section|nav|aside|table|tr|td|th|ul|li|p|h[1-6]|a|button)\b/)
      expect(md, d.path).not.toContain('On this page')
      expect(md, d.path).not.toContain('Skip to content')
    }
  })

  it('converts the building blocks as specified and resolves relative links', () => {
    const md = htmlToMarkdown('<h1>T</h1><p>See <a href="x.html">x</a> and <code>a|b</code>.</p><ul><li>one</li><li>two<ul><li>nested</li></ul></li></ul><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>a|b</td></tr></tbody></table><nav>drop</nav><pre><code class="language-sh">ls &lt;dir&gt;</code></pre>', 'docs/p.html')
    expect(md).toContain('# T')
    expect(md).toContain('[x](https://lazyhub.dev/docs/x.html)')
    expect(md).toContain('- one\n- two\n  - nested')
    expect(md).toContain('| A | B |\n| --- | --- |\n| 1 | a\\|b |')
    expect(md).toContain('```sh\nls <dir>\n```')
    expect(md).not.toContain('drop')
  })
})

describe('Markdown escaping', () => {
  it('escapes a backslash before escaping < or |, so text cannot un-escape the next character', () => {
    expect(htmlToMarkdown('<p>a\\&lt;b</p>', 'docs/p.html')).toContain('a\\\\\\<b')
    expect(htmlToMarkdown('<table><tr><td>a\\|b</td></tr></table>', 'docs/p.html')).toContain('a\\\\\\|b')
  })
})

describe('copy answers the questions people and agents ask', () => {
  it('the landing page has headings-as-questions for terminal and Neovim review and for red CI, with no numbers', () => {
    const html = read('index.html')
    const text = (html.match(/<main[\s\S]*<\/main>/) || [''])[0]
    expect(html).toContain('How do I review GitHub pull requests in the terminal or in Neovim?')
    expect(html).toContain("Why is my pull request's CI red, and can I see it from the terminal?")
    expect(text).not.toMatch(/\d+\s*x\b|\d+\s*%|faster than|fastest/i)
  })
})

describe('brand', () => {
  it('the logo files draw the same mark as the header', () => {
    const mark = read('assets/img/logo-mark.svg')
    const header = read('index.html')
    for (const piece of ['M7 12 Q16 28 25 12', 'cx="7" cy="11" r="3.4"', 'cx="25" cy="11" r="3.4"', '#7ee787', '#0d1117']) {
      expect(mark, piece).toContain(piece)
      expect(header, piece).toContain(piece)
    }
    expect(read('assets/img/logo.svg')).toContain('font-weight="800"')
    expect(header).toContain('<a class="brand" href="index.html" aria-label="lazyhub">')
    expect(header).toContain('lazy<b>hub</b>')
  })
})
