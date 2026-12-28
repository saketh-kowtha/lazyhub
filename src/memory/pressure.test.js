import { describe, expect, it, vi } from 'vitest'
import { checkPressure, pressureLevel, registerTrimmer, setPressureProbe } from './pressure.js'

describe('pressureLevel', () => {
  it('is ok below 70 %, trim from 70 %, stop from 85 %', () => {
    expect(pressureLevel(69, 100)).toBe('ok')
    expect(pressureLevel(70, 100)).toBe('trim')
    expect(pressureLevel(84, 100)).toBe('trim')
    expect(pressureLevel(85, 100)).toBe('stop')
    expect(pressureLevel(100, 100)).toBe('stop')
  })

  it('treats nonsense readings as ok instead of throwing', () => {
    expect(pressureLevel(NaN, 100)).toBe('ok')
    expect(pressureLevel(10, 0)).toBe('ok')
    expect(pressureLevel(-1, 100)).toBe('ok')
  })
})

describe('checkPressure', () => {
  it('trims every registered cache at trim and stop, none at ok, and survives a throwing trimmer', () => {
    const trim = vi.fn()
    const unregister = registerTrimmer(trim)
    const unregisterBad = registerTrimmer(() => { throw new Error('boom') })
    let used = 10
    const restore = setPressureProbe(() => ({ used, limit: 100 }))
    try {
      expect(checkPressure()).toBe('ok')
      expect(trim).not.toHaveBeenCalled()
      used = 75
      expect(checkPressure()).toBe('trim')
      expect(trim).toHaveBeenCalledTimes(1)
      used = 90
      expect(checkPressure()).toBe('stop')
      expect(trim).toHaveBeenCalledTimes(2)
    } finally { restore(); unregister(); unregisterBad() }
  })

  it('reads the real V8 heap by default and reports ok for a small test process', () => {
    expect(checkPressure()).toBe('ok')
  })
})
