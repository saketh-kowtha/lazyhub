// Ctrl+W is a chord prefix like `g` (#788): declared in the registry, shown in help and palette, remappable.
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '../config/schema.js'
import { normalizeKeyToken } from '../config/keymap.js'
import { boundKeys, buildActions, filterActions, prefixContinuations, registeredPrefixes } from './actions.js'
import { EXPLORER_ACTIONS, explorerAvailable, registerExplorerHandler, dispatchExplorerAction } from '../shell/explorerChords.js'
import { createFocusRouter } from '../focus/router.js'

const config = DEFAULT_CONFIG
const IDS = { h: 'go.explorer-left', l: 'go.explorer-right', '<': 'go.explorer-shrink', '>': 'go.explorer-grow' }

describe('Ctrl+W chord declarations', () => {
  it('Ctrl+W is a registered prefix next to g', () => {
    const prefixes = registeredPrefixes(config)
    expect(prefixes.has('Ctrl+W')).toBe(true)
    expect(prefixes.has('g')).toBe(true)
  })

  it('h, l, < and > continue it, in every pane and view', () => {
    for (const [pane, view] of [['prs', 'list'], ['issues', 'detail'], ['prs', 'diff'], ['focus', 'queue']]) {
      const got = Object.fromEntries(prefixContinuations('Ctrl+W', pane, view, config).map(c => [c.key, c.actionId]))
      expect(got, `${pane}/${view}`).toEqual(IDS)
    }
  })

  it('does not leak into the g prefix', () => {
    expect(prefixContinuations('g', 'prs', 'list', config).map(c => c.actionId)).not.toContain('go.explorer-left')
  })

  it('normalises spelling: ctrl+w h is Ctrl+W h', () => {
    expect(normalizeKeyToken('ctrl+w h')).toBe('Ctrl+W h')
    expect(normalizeKeyToken('Ctrl+w <')).toBe('Ctrl+W <')
    expect(normalizeKeyToken('g l')).toBe('g l')
  })
})

describe('remapping a Ctrl+W chord in user TOML', () => {
  const user = {
    ...config,
    keymaps: { global: { 'ctrl+w j': 'go.explorer-left', unbind: { 'Ctrl+W h': true } } },
  }

  it('moves the chord to its new continuation', () => {
    expect(boundKeys('go.explorer-left', user)).toEqual(['Ctrl+W j'])
    const got = Object.fromEntries(prefixContinuations('Ctrl+W', 'prs', 'list', user).map(c => [c.key, c.actionId]))
    expect(got.j).toBe('go.explorer-left')
    expect(got.h).toBeUndefined()
  })

  it('a remap to another prefix makes that prefix live', () => {
    const moved = { ...config, keymaps: { global: { 'Ctrl+X h': 'go.explorer-left' } } }
    expect(registeredPrefixes(moved).has('Ctrl+X')).toBe(true)
  })
})

describe('explorer chords in the palette', () => {
  afterEach(() => { registerExplorerHandler(null) })
  const palette = () => buildActions({ onNavigate() {}, onTheme() {}, onClose() {}, onQuit() {}, themes: [] })

  it('are hidden until an explorer listens, then show their keys', () => {
    expect(explorerAvailable()).toBe(false)
    expect(filterActions(palette(), 'Explorer', 'global', 20, {}).map(a => a.id)).toEqual([])
    registerExplorerHandler(() => {})
    const rows = filterActions(palette(), 'Explorer', 'global', 20, {})
    expect(rows.map(a => a.id).sort()).toEqual([...EXPLORER_ACTIONS].sort())
    expect(rows.find(a => a.id === 'go.explorer-grow').keys).toEqual(['Ctrl+W >'])
  })

  it('dispatch reaches the explorer once, and nothing without one', () => {
    expect(dispatchExplorerAction('go.explorer-left')).toBe(false)
    const seen = []
    const off = registerExplorerHandler(id => seen.push(id))
    expect(dispatchExplorerAction('go.explorer-left')).toBe(true)
    expect(dispatchExplorerAction('go.prs')).toBe(false)
    expect(seen).toEqual(['go.explorer-left'])
    off()
    expect(explorerAvailable()).toBe(false)
  })
})

describe('a swallowing prefix on the router', () => {
  it('keeps every key, known or not, away from views until it ends', () => {
    const router = createFocusRouter()
    router.armPrefix('Ctrl+W', ['h'], { swallowAll: true })
    expect(router.prefixConsumes('h', {})).toBe(true)
    expect(router.prefixConsumes('x', {})).toBe(true)
    router.disarmPrefix()
    expect(router.prefixConsumes('x', {})).toBe(false)
  })

  it('a plain prefix (g) still lets unknown keys through', () => {
    const router = createFocusRouter()
    router.armPrefix('g', ['p'])
    expect(router.prefixConsumes('p', {})).toBe(true)
    expect(router.prefixConsumes('x', {})).toBe(false)
  })
})
