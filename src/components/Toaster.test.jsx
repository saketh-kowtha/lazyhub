import React from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { Toaster } from './Toaster.jsx'
import { cleanup, renderWithProviders } from '../test/test-helpers.jsx'

afterEach(() => cleanup())

describe('Toaster', () => {
  it('draws a `code` span as styled text without the backticks', () => {
    const view = renderWithProviders(<Toaster toasts={[{ id: 1, variant: 'info', message: 'lazyhub 27.1.0 is out · run `lazyhub update`' }]} />)
    const frame = view.lastFrame()
    expect(frame).toContain('run lazyhub update')
    expect(frame).not.toContain('`')
  })
})
