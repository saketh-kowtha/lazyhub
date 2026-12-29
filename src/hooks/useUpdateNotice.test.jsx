import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Text } from 'ink'
import { cleanup, render } from 'ink-testing-library'

const check = vi.fn()
vi.mock('../update/check.js', async () => ({ ...(await vi.importActual('../update/check.js')), checkForUpdate: (...a) => check(...a) }))
vi.mock('../update/state.js', async () => ({ ...(await vi.importActual('../update/state.js')), updateCheckOff: () => null }))

const { scheduleUpdateNotice, updateNoticeText, useUpdateNotice, UPDATE_CHECK_DELAY_MS } = await import('./useUpdateNotice.js')

const brew = { method: 'brew', commands: [{ cmd: 'brew', args: ['upgrade', 'lazyhub'] }] }
const npm = { method: 'npm', commands: [{ cmd: 'npm', args: ['install', '-g', 'lazyhub@latest'] }] }
const unknown = { method: 'unknown', commands: [] }
const npx = { method: 'npx', commands: [] }
const found = (latest, notifiedVersion = null) => ({ cache: { latest, notifiedVersion, checkedAt: 1, url: null } })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

afterEach(() => { cleanup(); check.mockReset() })

describe('updateNoticeText', () => {
  it('names the version and the command for how lazyhub was installed', () => {
    expect(updateNoticeText('27.0.5', brew)).toBe('lazyhub 27.0.5 is out · brew upgrade lazyhub · lazyhub update shows the release notes link')
    expect(updateNoticeText('27.0.5', npm)).toContain('npm install -g lazyhub@latest')
    const both = updateNoticeText('27.0.5', unknown)
    expect(both).toContain('brew upgrade lazyhub')
    expect(both).toContain('npm install -g lazyhub@latest')
  })
  it('says nothing under npx', () => { expect(updateNoticeText('27.0.5', npx)).toBeNull() })
})

describe('scheduleUpdateNotice', () => {
  const opts = (over = {}) => ({ addToast: vi.fn(), delayMs: 5, off: () => null, current: '27.0.4', install: () => brew, notified: vi.fn(), ...over })

  it('does nothing synchronously, then toasts once and remembers the version', async () => {
    check.mockResolvedValue(found('27.0.5'))
    const o = opts({ check })
    scheduleUpdateNotice(o)
    expect(check).not.toHaveBeenCalled()
    await wait(40)
    expect(o.addToast).toHaveBeenCalledTimes(1)
    expect(o.addToast.mock.calls[0][0]).toMatchObject({ variant: 'info', message: expect.stringContaining('27.0.5 is out') })
    expect(o.notified).toHaveBeenCalledWith('27.0.5')
  })

  it.each([
    ['already told', found('27.0.5', '27.0.5'), brew],
    ['up to date', found('27.0.4'), brew],
    ['nothing known', found(null), brew],
    ['npx', found('27.0.5'), npx],
  ])('stays quiet when %s', async (_n, result, install) => {
    check.mockResolvedValue(result)
    const o = opts({ check, install: () => install })
    scheduleUpdateNotice(o)
    await wait(40)
    expect(o.addToast).not.toHaveBeenCalled()
    expect(o.notified).not.toHaveBeenCalled()
  })

  it('never checks when switched off, and a failing check does not throw', async () => {
    const off = opts({ check, off: () => 'CI is set' })
    scheduleUpdateNotice(off)
    check.mockRejectedValue(new Error('boom'))
    const on = opts({ check })
    scheduleUpdateNotice(on)
    await wait(40)
    expect(check).toHaveBeenCalledTimes(1)
    expect(off.addToast).not.toHaveBeenCalled()
    expect(on.addToast).not.toHaveBeenCalled()
  })

  it('the returned cancel stops a check that has not started or a toast not yet shown', async () => {
    check.mockResolvedValue(found('27.0.5'))
    const o = opts({ check })
    scheduleUpdateNotice(o)()
    await wait(40)
    expect(check).not.toHaveBeenCalled()
  })
})

describe('useUpdateNotice', () => {
  function Probe({ addToast }) {
    useUpdateNotice(addToast, {})
    return <Text>first frame</Text>
  }

  it('the first frame renders without waiting for the network: the check is not even started yet', () => {
    check.mockReturnValue(new Promise(() => {})) // a gh read that never answers
    const { lastFrame } = render(<Probe addToast={vi.fn()} />)
    expect(lastFrame()).toContain('first frame')
    expect(check).not.toHaveBeenCalled()
    expect(UPDATE_CHECK_DELAY_MS).toBeGreaterThan(0)
  })

  it('unmounting before the delay cancels the check', async () => {
    const { unmount } = render(<Probe addToast={vi.fn()} />)
    unmount()
    await wait(20)
    expect(check).not.toHaveBeenCalled()
  })
})
