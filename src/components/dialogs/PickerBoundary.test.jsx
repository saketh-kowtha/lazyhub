/**
 * PickerBoundary (R8, #486): the one loading / failure shell the PR and issue pickers share.
 */

import React from 'react'
import { Text } from 'ink'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PickerBoundary, failureReason } from './PickerBoundary.jsx'
import { sendInput } from '../../test/input-bus.js'
import { cleanup, flush, renderWithProviders, waitForExpectation } from '../../test/test-helpers.jsx'
import { useActiveScope } from '../../keyscope.js'

vi.mock('ink', async () => {
  const React = await import('react')
  return { ...await vi.importActual('ink'), useInput: (await import('../../test/input-bus.js')).mockUseInput(React) }
})

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function Scope() {
  return <Text>{`scope=${useActiveScope()}`}</Text>
}

function Harness({ query, onCancel = () => {} }) {
  return (
    <>
      <PickerBoundary query={query} title="Labels: PR #1" loadingText="Loading labels…" onCancel={onCancel} padding={1}>
        {options => <Text>{`picker:${options.map(o => o.name).join(',')}`}</Text>}
      </PickerBoundary>
      <Scope />
    </>
  )
}

describe('PickerBoundary', () => {
  it('shows the frame and a loading line at once, claims the dialog scope, and Esc closes', async () => {
    const onCancel = vi.fn()
    const view = renderWithProviders(<Harness query={{ data: null, loading: true, error: null, refetch: vi.fn() }} onCancel={onCancel} />)
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Loading labels…'))
    expect(view.lastFrame()).toContain('Labels: PR #1')
    expect(view.lastFrame()).toContain('scope=dialog')
    await sendInput('', { escape: true })
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('a failure with no options says why and r retries; it is never an empty picker (#444)', async () => {
    const refetch = vi.fn()
    const error = Object.assign(new Error('HTTP 403: Must have push access to view collaborators\nmore detail'), { stderr: 'HTTP 403' })
    const view = renderWithProviders(<Harness query={{ data: null, loading: false, error, refetch }} />)
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Must have push access'))
    expect(view.lastFrame()).not.toContain('picker:')
    expect(view.lastFrame()).toMatch(/\[r\] retry/)
    expect(view.lastFrame()).not.toContain('more detail')
    await sendInput('r')
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('renders the picker when options exist, even while a refetch runs or failed', async () => {
    const data = [{ name: 'bug' }, { name: 'infra' }]
    const a = renderWithProviders(<Harness query={{ data, loading: true, error: null, refetch: vi.fn() }} />)
    await waitForExpectation(() => expect(a.lastFrame()).toContain('picker:bug,infra'))
    cleanup()
    const b = renderWithProviders(<Harness query={{ data, loading: false, error: new Error('boom'), refetch: vi.fn() }} />)
    await waitForExpectation(() => expect(b.lastFrame()).toContain('picker:bug,infra'))
  })

  it('a settled empty list renders the picker (the values already on the entity still show there)', async () => {
    const view = renderWithProviders(<Harness query={{ data: [], loading: false, error: null, refetch: vi.fn() }} />)
    await flush(10)
    expect(view.lastFrame()).toContain('picker:')
  })

  it('failureReason keeps the first non-blank line, cleaned and bounded', () => {
    expect(failureReason(new Error('\n  \nfirst\nsecond'))).toBe('first')
    expect(failureReason(new Error('x'.repeat(300)))).toHaveLength(100)
    expect(failureReason(new Error('bad\u001b[31m red'))).not.toContain('\u001b')
    expect(failureReason(null)).toBe('')
  })
})
