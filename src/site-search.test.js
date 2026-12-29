// @ts-nocheck
/**
 * site-search.test.js - the site's "/" shortcut and keyboard-driven search results (#889).
 * jsdom is not a dependency of this repo, so site/assets/search.js runs in a node:vm context against a
 * small fake DOM that implements only what that script touches (events that bubble to document, focus,
 * attributes, appendChild, closest/contains).
 */
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'

const SOURCE = readFileSync(fileURLToPath(new URL('../site/assets/search.js', import.meta.url)), 'utf8')
const INDEX = [
  { title: 'Install', url: 'docs/install.html', sections: [{ heading: 'Homebrew', anchor: 'homebrew', text: 'brew install saketh-kowtha/tap/lazyhub' }] },
  { title: 'Quickstart', url: 'docs/quickstart.html', sections: [{ heading: 'First run', anchor: 'first-run', text: 'install lazyhub and open a repository' }] },
  { title: 'Evil', url: '../evil.html', sections: [{ heading: 'install', anchor: '', text: 'install' }] },
]

function setup() {
  const documentListeners = {}
  const document = {
    activeElement: null,
    currentScript: { src: 'https://lazyhub.dev/assets/search.js' },
    addEventListener: (type, fn) => (documentListeners[type] ||= []).push(fn),
    createElement: tag => new FakeElement(tag),
    querySelector: sel => ({ '[data-search-input]': box, '[data-search-results]': results, '[data-live]': live })[sel] || null,
  }
  class FakeElement {
    constructor(tag) {
      Object.assign(this, { nodeName: tag.toUpperCase(), children: [], attrs: {}, listeners: {}, parent: null, hidden: false, value: '', className: '', id: '', isContentEditable: false })
    }
    get firstChild() { return this.children[0] || null }
    set textContent(text) { this.children = []; this.text = text }
    get textContent() { return this.text ?? '' }
    appendChild(child) { child.parent = this; this.children.push(child); return child }
    setAttribute(k, v) { this.attrs[k] = String(v) }
    getAttribute(k) { return this.attrs[k] ?? null }
    removeAttribute(k) { delete this.attrs[k] }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn) }
    contains(node) { for (let n = node; n; n = n.parent) if (n === this) return true; return false }
    select() {}
    focus() { document.activeElement = this; for (const fn of this.listeners.focus || []) fn({ target: this }) }
    blur() { if (document.activeElement === this) document.activeElement = body }
  }
  const body = new FakeElement('body')
  const box = new FakeElement('input')
  const results = new FakeElement('ul')
  const live = new FakeElement('p')
  results.hidden = true
  box.setAttribute('aria-expanded', 'false')
  document.activeElement = body
  const assigned = []
  const sandbox = {
    document,
    URL,
    location: { assign: url => assigned.push(url) },
    fetch: () => Promise.resolve({ json: () => Promise.resolve(INDEX) }),
  }
  runInNewContext(SOURCE, sandbox)
  // Fire a key on `target`; it bubbles to the element's own listeners, then to document's.
  const press = (target, key, mods = {}) => {
    const event = { key, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true }, ...mods }
    for (const fn of target.listeners.keydown || []) fn(event)
    for (const fn of documentListeners.keydown || []) fn(event)
    return event
  }
  const type = async text => {
    box.value = text
    for (const fn of box.listeners.input || []) fn({ target: box })
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  return { document, body, box, results, live, press, type, assigned, documentListeners, FakeElement }
}

describe('the / shortcut', () => {
  let t
  beforeEach(() => { t = setup() })

  it('focuses the search box when pressed on the page body, and stops the "/" being typed', () => {
    const event = t.press(t.body, '/')
    expect(event.defaultPrevented).toBe(true)
    expect(t.document.activeElement).toBe(t.box)
  })

  it.each(['INPUT', 'TEXTAREA', 'SELECT'])('does nothing while you type in a %s', nodeName => {
    const field = new t.FakeElement(nodeName)
    field.focus()
    const event = t.press(field, '/')
    expect(event.defaultPrevented).toBe(false)
    expect(t.document.activeElement).toBe(field)
  })

  it('does nothing inside a contenteditable element', () => {
    const editable = new t.FakeElement('div')
    editable.isContentEditable = true
    const event = t.press(editable, '/')
    expect(event.defaultPrevented).toBe(false)
    expect(t.document.activeElement).not.toBe(t.box)
  })

  it.each(['ctrlKey', 'metaKey', 'altKey'])('does nothing with %s held', mod => {
    const event = t.press(t.body, '/', { [mod]: true })
    expect(event.defaultPrevented).toBe(false)
    expect(t.document.activeElement).not.toBe(t.box)
  })

  it('ignores other keys', () => {
    expect(t.press(t.body, 'a').defaultPrevented).toBe(false)
    expect(t.document.activeElement).not.toBe(t.box)
  })
})

describe('keyboard-driven results', () => {
  let t
  beforeEach(async () => {
    t = setup()
    t.press(t.body, '/')
    await t.type('install')
  })

  it('shows options in a listbox, announces the count, and never offers an unsafe URL', () => {
    expect(t.results.hidden).toBe(false)
    expect(t.box.getAttribute('aria-expanded')).toBe('true')
    expect(t.results.children.map(li => li.getAttribute('role'))).toEqual(['option', 'option'])
    expect(t.live.textContent).toMatch(/^2 results/)
  })

  it('arrow keys move aria-activedescendant and aria-selected, wrapping at the ends', () => {
    const [first, second] = t.results.children
    t.press(t.box, 'ArrowDown')
    expect(t.box.getAttribute('aria-activedescendant')).toBe(first.id)
    expect(first.getAttribute('aria-selected')).toBe('true')
    t.press(t.box, 'ArrowDown')
    expect(t.box.getAttribute('aria-activedescendant')).toBe(second.id)
    expect(first.getAttribute('aria-selected')).toBe('false')
    t.press(t.box, 'ArrowDown')
    expect(t.box.getAttribute('aria-activedescendant')).toBe(first.id)
    t.press(t.box, 'ArrowUp')
    expect(t.box.getAttribute('aria-activedescendant')).toBe(second.id)
  })

  it('Enter opens the selected result, or the first when none is selected', () => {
    t.press(t.box, 'ArrowDown')
    t.press(t.box, 'ArrowDown')
    t.press(t.box, 'Enter')
    expect(t.assigned).toEqual(['https://lazyhub.dev/docs/quickstart.html#first-run'])
    const fresh = setup()
    fresh.press(fresh.body, '/')
    return fresh.type('install').then(() => {
      fresh.press(fresh.box, 'Enter')
      expect(fresh.assigned).toEqual(['https://lazyhub.dev/docs/install.html#homebrew'])
    })
  })

  it('Esc closes the results, clears the box and returns focus to where it was', async () => {
    const link = new t.FakeElement('a')
    t = setup()
    link.focus()
    t.press(link, '/')
    expect(t.document.activeElement).toBe(t.box)
    await t.type('install')
    t.press(t.box, 'Escape')
    expect(t.results.hidden).toBe(true)
    expect(t.box.getAttribute('aria-expanded')).toBe('false')
    expect(t.box.getAttribute('aria-activedescendant')).toBe(null)
    expect(t.box.value).toBe('')
  })

  it('Esc hands focus back to the element that had it before the shortcut', () => {
    const link = new t.FakeElement('a')
    t.document.activeElement = link
    t.press(link, '/')
    t.press(t.box, 'Escape')
    expect(t.document.activeElement).toBe(link)
  })

  it('a click outside closes the results; a click inside does not', () => {
    for (const fn of t.documentListeners.click) fn({ target: t.results.children[0] })
    expect(t.results.hidden).toBe(false)
    for (const fn of t.documentListeners.click) fn({ target: t.body })
    expect(t.results.hidden).toBe(true)
  })

  it('says "No matches." in a disabled option when nothing matches', async () => {
    await t.type('zzzzzz')
    expect(t.live.textContent).toBe('No matches.')
    expect(t.results.children[0].getAttribute('aria-disabled')).toBe('true')
    t.press(t.box, 'Enter')
    expect(t.assigned).toEqual([])
  })
})
