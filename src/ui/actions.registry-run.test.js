// A palette entry made from the registry presses the action's key, so it does what the key does (27.0.5 #8).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { focusRouter } from '../focus/router.js'
import { buildActions, eventsForToken } from './actions.js'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('eventsForToken', () => {
  it('types a chord as its keys in order', () => {
    expect(eventsForToken('g v')).toEqual([{ input: 'g', key: {} }, { input: 'v', key: {} }])
    expect(eventsForToken(']e').map(e => e.input)).toEqual([']', 'e'])
    expect(eventsForToken('Ctrl+W h')).toEqual([{ input: 'w', key: { ctrl: true } }, { input: 'h', key: {} }])
  })
  it('maps named keys to Ink key flags', () => {
    expect(eventsForToken('Enter')).toEqual([{ input: '', key: { return: true } }])
    expect(eventsForToken('Space')).toEqual([{ input: ' ', key: {} }])
    expect(eventsForToken('Ctrl+X')).toEqual([{ input: 'x', key: { ctrl: true } }])
    expect(eventsForToken('Tab')).toEqual([{ input: '', key: { tab: true } }])
  })
})

describe('registry palette entries', () => {
  it('close the palette, then press the action key through the focus router', () => {
    vi.useFakeTimers()
    const dispatch = vi.spyOn(focusRouter, 'dispatch').mockReturnValue({ delivered: [], captured: false })
    const onClose = vi.fn()
    const viewed = buildActions({ onNavigate() {}, onTheme() {}, onClose, onQuit() {}, themes: [] }).find(a => a.registryId === 'diff.viewed')
    viewed.run({})
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(dispatch).not.toHaveBeenCalled() // the palette's own keyboard claim goes first
    vi.runAllTimers()
    expect(dispatch.mock.calls.map(c => c[0])).toEqual(['g', 'v'])
  })
})
