/**
 * The conflict file list: j pressed while the list is empty must not push the cursor before the
 * first file, or no file is selected (and Enter, e and Space do nothing) once files are listed.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConflictView } from './ConflictView.jsx'
import { conflictedFiles } from '../../services/git.js'
import { openInEditor } from '../../editor.js'
import { renderWithProviders, flush, cleanup, waitForExpectation } from '../../test/test-helpers.jsx'

vi.mock('../../executor.js', () => ({ checkoutBranch: vi.fn() }))
vi.mock('../../services/git.js', () => ({
  findLocalCheckout: vi.fn(async () => ({ dir: '/w', remote: 'origin' })),
  noLocalCheckoutMessage: repo => `No local checkout of ${repo} here`,
  currentBranch: vi.fn(async () => 'feature'),
  isInMerge: vi.fn(async () => true),
  conflictedFiles: vi.fn(async () => []),
  countConflictMarkers: vi.fn(async () => 1), // markers left: no file is staged, no commit editor
  stage: vi.fn(), unstage: vi.fn(), mergeAbort: vi.fn(), commit: vi.fn(), mergeBranch: vi.fn(),
  mergeMessage: vi.fn(async () => 'Merge branch main'),
  push: vi.fn(),
}))
vi.mock('../../editor.js', () => ({ openInEditor: vi.fn(async () => {}) }))

describe('ConflictView cursor', () => {
  afterEach(() => cleanup())

  it('keeps the first file selected when j is pressed before any conflicted file is listed', async () => {
    const view = renderWithProviders(
      <ConflictView pr={{ number: 5, url: 'https://example.test/pr/5', headRefName: 'feature' }} repo="o/r" onBack={() => {}} onResolved={() => {}} />
    )
    await waitForExpectation(() => expect(view.lastFrame()).toContain('0/0 staged'))
    await flush(20)
    view.stdin.write('j')
    await flush(20)
    conflictedFiles.mockResolvedValue([{ path: 'a.js' }, { path: 'b.js' }])
    view.stdin.write('r')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('0/2 staged'))
    await flush(20)
    // No files yet must not push the cursor before the first file.
    expect(view.lastFrame()).toMatch(/▶\s+\S+\s+a\.js/)
    view.stdin.write('e')
    await waitForExpectation(() => expect(openInEditor).toHaveBeenCalled())
    expect(openInEditor.mock.calls[0][0]).toBe('a.js')
  })
})
