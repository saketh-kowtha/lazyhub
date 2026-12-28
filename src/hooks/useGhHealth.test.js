import { describe, expect, it, afterEach } from 'vitest'
import {
  getGhHealthSnapshot,
  recordGhFailure,
  recordGhSuccess,
  clearGhFailure,
  resetGhHealthForTest,
} from './useGhHealth.js'

afterEach(() => resetGhHealthForTest())

describe('useGhHealth state machine', () => {
  it('enters degraded state on failures and clears only after all call sites recover', () => {
    recordGhFailure('listPRs:a', Object.assign(new Error('gh list failed'), { stderr: 'dial tcp: no such host' }))
    expect(getGhHealthSnapshot()).toMatchObject({ degraded: true, failingCount: 1 })
    expect(getGhHealthSnapshot().error.message).toBe('gh list failed')

    recordGhFailure('listIssues:b', Object.assign(new Error('gh issue failed'), { stderr: 'dial tcp: no such host' }))
    expect(getGhHealthSnapshot()).toMatchObject({ degraded: true, failingCount: 2 })

    recordGhSuccess('listPRs:a')
    expect(getGhHealthSnapshot()).toMatchObject({ degraded: true, failingCount: 1 })

    recordGhSuccess('listIssues:b')
    expect(getGhHealthSnapshot()).toEqual({ degraded: false, failingCount: 0, error: null, notice: null, toast: null })
  })

  it('counts one failed gh call once however many queries it failed, until the last of them recovers', () => {
    const shared = Object.assign(new Error('rate limit exceeded'), { stderr: 'API rate limit exceeded' })
    shared[Symbol.for('lazyhub.sharedGhCall')] = 'pr-list-batch#1'
    recordGhFailure('listPRs:review', shared)
    recordGhFailure('listPRs:mine', shared)
    expect(getGhHealthSnapshot()).toMatchObject({ degraded: true, failingCount: 1 })

    recordGhSuccess('listPRs:review')
    expect(getGhHealthSnapshot()).toMatchObject({ degraded: true, failingCount: 1 })
    clearGhFailure('listPRs:mine')
    expect(getGhHealthSnapshot()).toMatchObject({ degraded: false, failingCount: 0 })
  })

  it('counts a shared failure and another call separately, and a pane that fails differently leaves the share', () => {
    const shared = Object.assign(new Error('rate limit exceeded'), { stderr: 'API rate limit exceeded' })
    shared[Symbol.for('lazyhub.sharedGhCall')] = 'pr-list-batch#2'
    recordGhFailure('a', shared)
    recordGhFailure('b', shared)
    recordGhFailure('c', Object.assign(new Error('x'), { stderr: 'dial tcp: no such host' }))
    expect(getGhHealthSnapshot().failingCount).toBe(2)
    recordGhFailure('a', Object.assign(new Error('y'), { stderr: 'dial tcp: no such host' }))
    expect(getGhHealthSnapshot().failingCount).toBe(3)
  })
})
