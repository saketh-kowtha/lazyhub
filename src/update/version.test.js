import { describe, expect, it } from 'vitest'
import { cleanVersion, isNewerRelease, parseVersion } from './version.js'

describe('parseVersion', () => {
  it('accepts strict x.y.z with an optional v and prerelease', () => {
    expect(parseVersion('27.0.5')).toEqual({ major: 27, minor: 0, patch: 5, pre: null })
    expect(parseVersion('v27.0.5')).toMatchObject({ major: 27 })
    expect(parseVersion('1.2.3-rc.1')).toMatchObject({ pre: 'rc.1' })
  })

  it.each(['', '1.2', '1.2.3.4', '01x.2.3', 'latest', '1.2.3; rm -rf /', '1.2.3\n', '\u001b[31m1.2.3', '1.2.3-', '9999999999.0.0', null, undefined, 5, {}])(
    'rejects %j', (bad) => { expect(parseVersion(bad)).toBeNull() })
})

describe('isNewerRelease', () => {
  it('compares numerically, not as text', () => {
    expect(isNewerRelease('27.0.10', '27.0.9')).toBe(true)
    expect(isNewerRelease('27.1.0', '27.0.99')).toBe(true)
    expect(isNewerRelease('28.0.0', '27.9.9')).toBe(true)
    expect(isNewerRelease('27.0.5', '27.0.5')).toBe(false)
    expect(isNewerRelease('27.0.4', '27.0.5')).toBe(false)
  })

  it('treats the release as newer than its own prerelease, and a prerelease as never "latest"', () => {
    expect(isNewerRelease('27.0.5', '27.0.5-rc.1')).toBe(true)
    expect(isNewerRelease('27.0.6-rc.1', '27.0.5')).toBe(false)
  })

  it('never reports an update for an invalid or unknown version', () => {
    expect(isNewerRelease('garbage', '1.0.0')).toBe(false)
    expect(isNewerRelease('2.0.0', 'unknown')).toBe(false)
  })
})

describe('cleanVersion', () => {
  it('drops the v and returns null for invalid input', () => {
    expect(cleanVersion('v1.2.3')).toBe('1.2.3')
    expect(cleanVersion('nope')).toBeNull()
  })
})
