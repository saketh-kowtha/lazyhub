/**
 * executor.test.js — unit tests for executor.js
 * Mocks execa to avoid real gh CLI calls.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('execa', () => {
  return {
    execa: vi.fn(),
  }
})

import { execa } from 'execa'
import {
  GhError,
  runGh,
  listPRs,
  normalizePRListGraphQL,
  getPR,
  mergePR,
  listIssues,
  getIssue,
  createIssue,
  closeIssue,
  listLabels,
  addLabels,
  removeLabels,
  listCollaborators,
  editIssueMembers,
  listOpenPRBranches,
  OPEN_PR_HEADS_MAX_PAGES,
  collaboratorsTruncated,
  COLLAB_MAX_ROWS,
  requestReviewers,
  listBranches,
  checkoutBranch,
  deleteBranch,
  listRuns,
  getRunLogs,
  rerunRun,
  cancelRun,
  rerunCheckRun,
  getCheckRunAnnotations, getDiffAnnotations,
  getPRChecks,
  getBranchProtection,
  listNotifications,
  markNotificationRead,
  getPRDiff,
  addPRComment,
  addPRLineComment,
  listPRComments,
  listPRCommentsPage,
  listPRTimelinePage,
  listPRThreadReplies,
  resolveThread,
  createPR,
  getGist,
  deleteGist,
  getPRReviewComments,
  getPRReviewCommentsPage,
  addPRReviewThreadReply,
  resolvePRReviewThread,
  getPRStateForBranch,
} from './executor.js'

// Helper: make execa return a successful JSON response
function mockSuccess(data) {
  execa.mockResolvedValue({
    exitCode: 0,
    stdout: typeof data === 'string' ? data : JSON.stringify(data),
    stderr: '',
  })
}

// Helper: make execa return a failure
function mockFailure(stderr = 'error', exitCode = 1) {
  execa.mockResolvedValue({ exitCode, stdout: '', stderr })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.GHUI_REPO = 'owner/repo'
})

// ─── GhError ─────────────────────────────────────────────────────────────────

describe('GhError', () => {
  it('is an instance of Error', () => {
    const err = new GhError({ message: 'test', stderr: 'err', exitCode: 1, args: ['pr', 'list'] })
    expect(err).toBeInstanceOf(Error)
    expect(err).toBeInstanceOf(GhError)
    expect(err.name).toBe('GhError')
    expect(err.message).toBe('test')
    expect(err.stderr).toBe('err')
    expect(err.exitCode).toBe(1)
    expect(err.args).toEqual(['pr', 'list'])
  })
})

// ─── runGh() ───────────────────────────────────────────────────────────────────

describe('runGh()', () => {
  it('parses JSON stdout on success', async () => {
    mockSuccess([{ number: 1, title: 'PR 1' }])
    const result = await runGh(['pr', 'list', '--repo', 'owner/repo', '--json', 'number'])
    expect(result).toEqual([{ number: 1, title: 'PR 1' }])
  })

  it('returns null when stdout is empty', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    const result = await runGh(['pr', 'merge', '1'])
    expect(result).toBeNull()
  })

  it('returns raw string for non-JSON output (e.g. diff)', async () => {
    const diff = 'diff --git a/file.js b/file.js\n+added line'
    execa.mockResolvedValue({ exitCode: 0, stdout: diff, stderr: '' })
    const result = await runGh(['pr', 'diff', '1'])
    expect(result).toBe(diff)
  })

  it('throws GhError on non-zero exit code', async () => {
    mockFailure('repository not found', 1)
    await expect(runGh(['pr', 'list'])).rejects.toThrow(GhError)
  })

  it('throws GhError with rate limit message on rate-limit stderr', async () => {
    mockFailure('API rate limit exceeded', 1)
    try {
      await runGh(['pr', 'list'])
    } catch (err) {
      expect(err).toBeInstanceOf(GhError)
      expect(err.message).toContain('rate limit')
    }
  })

  it('throws GhError when execa itself throws', async () => {
    execa.mockRejectedValue(Object.assign(new Error('spawn gh ENOENT'), { exitCode: 127 }))
    await expect(runGh(['pr', 'list'])).rejects.toThrow(GhError)
  })
})

// ─── PR functions ─────────────────────────────────────────────────────────────

describe('listPRs()', () => {
  it('calls one gh GraphQL process with correct args', async () => {
    mockSuccess({ data: { search: { nodes: [] } } })
    await listPRs('owner/repo')
    const [cmd, args] = execa.mock.calls[0]
    expect(cmd).toBe('gh')
    expect(args).toEqual(expect.arrayContaining(['api', 'graphql']))
    expect(args).toContain('-f')
    expect(args).toContain('owner=owner')
    expect(args).toContain('name=repo')
    expect(args).toContain('-F')
    expect(args).toContain('limit=100')
    expect(execa).toHaveBeenCalledTimes(1)
  })

  it('passes state filter when provided', async () => {
    mockSuccess({ data: { search: { nodes: [] } } })
    await listPRs('owner/repo', { state: 'closed' })
    const [, args] = execa.mock.calls[0]
    expect(args.find(arg => String(arg).startsWith('searchQuery='))).toContain('is:closed -is:merged')
  })

  it.each([
    ['all', ''],
    ['open', ' state:open'],
    ['merged', ' is:merged'],
    [undefined, ' state:open'],
    ['invalid', ' state:open'],
  ])('builds the search query for state %s (#368)', async (state, qualifier) => {
    mockSuccess({ data: { search: { nodes: [] } } })
    await listPRs('owner/repo', { state, author: 'alice', label: 'bug' })
    const [, args] = execa.mock.calls[0]
    expect(args.find(arg => String(arg).startsWith('searchQuery=')))
      .toBe(`searchQuery=repo:owner/repo is:pr${qualifier} author:alice label:"bug"`)
  })

  it('passes author filter when provided', async () => {
    mockSuccess({ data: { search: { nodes: [] } } })
    await listPRs('owner/repo', { author: 'alice' })
    const [, args] = execa.mock.calls[0]
    expect(args.find(arg => String(arg).startsWith('searchQuery='))).toContain('author:alice')
  })

  it('caps each GraphQL search call at 100 nodes', async () => {
    mockSuccess({ data: { search: { nodes: [] } } })
    await listPRs('owner/repo', { limit: 250 })
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('limit=100')
    expect(execa).toHaveBeenCalledTimes(1)
  })

  it('follows the search cursor until the requested count is reached (#311)', async () => {
    const page = (from, count, next) => ({
      data: { search: { nodes: Array.from({ length: count }, (_, i) => ({ __typename: 'PullRequest', number: from + i })), pageInfo: { hasNextPage: Boolean(next), endCursor: next } } },
    })
    execa
      .mockResolvedValueOnce({ exitCode: 0, stdout: JSON.stringify(page(1, 100, 'c100')), stderr: '' })
      .mockResolvedValueOnce({ exitCode: 0, stdout: JSON.stringify(page(101, 50, 'c150')), stderr: '' })
    const prs = await listPRs('owner/repo', { limit: 150 })
    expect(prs).toHaveLength(150)
    expect(execa).toHaveBeenCalledTimes(2)
    const [, first] = execa.mock.calls[0]
    const [, second] = execa.mock.calls[1]
    expect(first.some(arg => String(arg).startsWith('after='))).toBe(false)
    expect(second).toContain('after=c100')
    expect(second).toContain('limit=50')
  })

  it('stops paging when the server reports no further page', async () => {
    mockSuccess({ data: { search: { nodes: [{ __typename: 'PullRequest', number: 1 }], pageInfo: { hasNextPage: false, endCursor: 'x' } } } })
    expect(await listPRs('owner/repo', { limit: 500 })).toHaveLength(1)
    expect(execa).toHaveBeenCalledTimes(1)
  })

  it('normalizes GraphQL response to the legacy list shape', () => {
    const result = normalizePRListGraphQL({
      data: {
        search: {
          nodes: [{
            __typename: 'PullRequest',
            number: 42,
            title: 'GraphQL list',
            state: 'OPEN',
            author: { login: 'octocat' },
            labels: { nodes: [{ name: 'perf', color: 'f00' }] },
            reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'User', login: 'alice', name: 'Alice' } }] },
            commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ __typename: 'CheckRun', name: 'CI', status: 'COMPLETED', conclusion: 'FAILURE' }] } } } }] },
            reviewDecision: 'CHANGES_REQUESTED',
            updatedAt: '2026-06-13T00:00:00Z',
            isDraft: true,
            headRefName: 'feat/graphql',
            baseRefName: 'main',
            assignees: { nodes: [{ login: 'bob', name: 'Bob' }] },
            body: 'Body',
            mergeable: 'MERGEABLE',
            autoMergeRequest: { enabledAt: '2026-06-13T00:00:00Z' },
            url: 'https://github.com/owner/repo/pull/42',
          }],
        },
      },
    })
    expect(result).toEqual([expect.objectContaining({
      number: 42,
      author: { login: 'octocat' },
      labels: [{ name: 'perf', color: 'f00' }],
      reviewRequests: [{ login: 'alice', name: 'Alice' }],
      statusCheckRollup: [expect.objectContaining({ name: 'CI', conclusion: 'FAILURE' })],
      reviewDecision: 'CHANGES_REQUESTED',
      isDraft: true,
      mergeable: 'MERGEABLE',
    })])
  })

  it('normalizes a team review request to an org/slug id with its display name', () => {
    const result = normalizePRListGraphQL({
      data: { search: { nodes: [{
        __typename: 'PullRequest', number: 1,
        reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'Team', name: 'Core Team', slug: 'core', organization: { login: 'acme' } } }] },
      }] } },
    })
    expect(result[0].reviewRequests).toEqual([{ login: 'acme/core', name: 'Core Team' }])
  })

  it('queries the team slug and organization so a team can be removed by id', async () => {
    mockSuccess({ data: { search: { nodes: [], pageInfo: { hasNextPage: false } } } })
    await listPRs('owner/repo')
    const query = execa.mock.calls[0][1].find(arg => String(arg).startsWith('query='))
    expect(query).toMatch(/\.\.\. on Team \{[^}]*slug[^}]*organization \{ login \}/)
  })

  it('requests autoMergeRequest so list view can toggle auto-merge', async () => {
    mockSuccess({ data: { search: { nodes: [] } } })
    await listPRs('owner/repo')
    const [, args] = execa.mock.calls[0]
    const query = args.find(arg => String(arg).startsWith('query='))
    expect(query).toContain('autoMergeRequest')
  })

  it('queries statusCheckRollup without arguments and pages via contexts(first:)', async () => {
    mockSuccess({ data: { search: { nodes: [] } } })
    await listPRs('owner/repo')
    const [, args] = execa.mock.calls[0]
    const query = args.find(arg => String(arg).startsWith('query='))
    expect(query).not.toMatch(/statusCheckRollup\s*\(/)
    expect(query).toMatch(/statusCheckRollup\s*\{\s*contexts\(first:/)
  })
})

describe('getPR()', () => {
  it('calls gh pr view with number', async () => {
    mockSuccess({ number: 42, title: 'Fix bug' })
    await getPR('owner/repo', 42)
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('view')
    expect(args).toContain('42')
    expect(args).toContain('--repo')
  })
})

describe('mergePR()', () => {
  it('calls gh pr merge with default --merge strategy', async () => {
    mockSuccess(null)
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await mergePR('owner/repo', 1)
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('merge')
    expect(args).toContain('1')
    expect(args).toContain('--merge')
  })

  it('uses --squash strategy when specified', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await mergePR('owner/repo', 2, 'squash')
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('--squash')
  })

  it('uses --rebase strategy when specified', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await mergePR('owner/repo', 3, 'rebase')
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('--rebase')
  })

  it.each(['admin-merge', 'admin-squash', 'admin-rebase'])(
    'rejects %s unless a trusted human path explicitly opts in',
    async strategy => {
      await expect(mergePR('owner/repo', 4, strategy)).rejects.toThrow(
        'Administrative merge strategies are disabled for agent-callable paths'
      )
      expect(execa).not.toHaveBeenCalled()
    }
  )

  it('rejects unknown strategies before invoking gh', async () => {
    await expect(mergePR('owner/repo', 4, 'admin-force')).rejects.toThrow(
      'Unsupported merge strategy: admin-force'
    )
    expect(execa).not.toHaveBeenCalled()
  })

  it('allows the existing human TUI admin flow to opt in explicitly', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await mergePR('owner/repo', 4, 'admin-squash', undefined, { allowAdmin: true })
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('--admin')
    expect(args).toContain('--squash')
  })
})

// ─── Issue functions ──────────────────────────────────────────────────────────

describe('listIssues()', () => {
  it('calls gh issue list with correct args', async () => {
    mockSuccess([])
    await listIssues('owner/repo')
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('issue')
    expect(args).toContain('list')
    expect(args).toContain('--repo')
  })

  it('passes label filter', async () => {
    mockSuccess([])
    await listIssues('owner/repo', { label: 'bug' })
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('--label')
    expect(args).toContain('bug')
  })
})

describe('getIssue()', () => {
  it('calls gh issue view', async () => {
    mockSuccess({ number: 5, title: 'Issue' })
    await getIssue('owner/repo', 5)
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('issue')
    expect(args).toContain('view')
    expect(args).toContain('5')
  })
})

describe('createIssue()', () => {
  it('calls gh issue create with title', async () => {
    mockSuccess('https://github.com/owner/repo/issues/1')
    execa.mockResolvedValue({ exitCode: 0, stdout: 'https://github.com/owner/repo/issues/1', stderr: '' })
    await createIssue('owner/repo', { title: 'New issue', body: 'Body text' })
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('create')
    expect(args).toContain('--title')
    expect(args).toContain('New issue')
    expect(args).toContain('--body')
  })

  it('adds label args when labels are provided', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: 'https://example.com', stderr: '' })
    await createIssue('owner/repo', { title: 'T', labels: ['bug', 'help wanted'] })
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('--label')
    expect(args).toContain('bug,help wanted')
  })
})

describe('closeIssue()', () => {
  it('calls gh issue close', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await closeIssue('owner/repo', 10)
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('close')
    expect(args).toContain('10')
  })
})

// ─── Label functions ──────────────────────────────────────────────────────────

describe('listLabels()', () => {
  it('calls gh label list', async () => {
    mockSuccess([{ name: 'bug', color: 'ff0000' }])
    await listLabels('owner/repo')
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('label')
    expect(args).toContain('list')
  })
})

describe('addLabels()', () => {
  it('calls gh issue edit --add-label', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await addLabels('owner/repo', 1, ['bug', 'enhancement'])
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('--add-label')
    expect(args).toContain('bug,enhancement')
  })
})

describe('removeLabels()', () => {
  it('calls gh issue edit --remove-label', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await removeLabels('owner/repo', 1, ['bug'])
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('--remove-label')
    expect(args).toContain('bug')
  })
})

// ─── Collaborator functions ───────────────────────────────────────────────────

describe('listCollaborators()', () => {
  it('calls gh api repos/{owner}/{repo}/collaborators', async () => {
    mockSuccess([{ login: 'alice', name: 'Alice' }])
    await listCollaborators('owner/repo')
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('api')
    expect(args.some(a => a.includes('collaborators'))).toBe(true)
  })

  it('follows pages past the first 100 collaborators (#513)', async () => {
    const page = n => Array.from({ length: n }, (_, i) => ({ login: `u${i}` }))
    execa
      .mockResolvedValueOnce({ exitCode: 0, stdout: JSON.stringify(page(100)), stderr: '' })
      .mockResolvedValueOnce({ exitCode: 0, stdout: JSON.stringify(page(40)), stderr: '' })
    const rows = await listCollaborators('owner/repo')
    expect(rows).toHaveLength(140)
    expect(execa.mock.calls[0][1].some(a => a.includes('per_page=100'))).toBe(true)
    expect(execa.mock.calls[1][1].some(a => a.includes('page=2'))).toBe(true)
    expect(execa).toHaveBeenCalledTimes(2)
    expect(collaboratorsTruncated(rows)).toBe(false)
  })

  it('reports truncation when the page ceiling is reached (D16)', async () => {
    const full = JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ login: `u${i}` })))
    execa.mockResolvedValue({ exitCode: 0, stdout: full, stderr: '' })
    const rows = await listCollaborators('owner/repo')
    expect(rows).toHaveLength(COLLAB_MAX_ROWS)
    expect(collaboratorsTruncated(rows)).toBe(true)
  })
})

describe('editIssueMembers()', () => {
  it('adds and removes in one gh issue edit call', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await editIssueMembers('owner/repo', 7, 'label', { add: ['a', 'b'], remove: ['c'] })
    expect(execa).toHaveBeenCalledTimes(1)
    const [, args] = execa.mock.calls[0]
    expect(args).toEqual(expect.arrayContaining(['issue', 'edit', '7', '--add-label', 'a,b', '--remove-label', 'c']))
  })

  it('does nothing for an empty change', async () => {
    await editIssueMembers('owner/repo', 7, 'assignee', { add: [], remove: [] })
    expect(execa).not.toHaveBeenCalled()
  })
})

describe('requestReviewers()', () => {
  it('calls gh pr edit --add-reviewer', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await requestReviewers('owner/repo', 5, ['bob', 'carol'])
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('--add-reviewer')
    expect(args).toContain('bob,carol')
  })
})

// ─── Branch functions ─────────────────────────────────────────────────────────

describe('listBranches()', () => {
  it('calls gh api repos endpoint for branches', async () => {
    mockSuccess([{ name: 'main', protected: true }])
    await listBranches('owner/repo')
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('api')
    expect(args.some(a => a.includes('branches'))).toBe(true)
  })
})

describe('listOpenPRBranches() (#456)', () => {
  const graph = (names, next) => JSON.stringify({ data: { repository: { pullRequests: {
    pageInfo: { hasNextPage: !!next, endCursor: next || null },
    nodes: names.map(n => (typeof n === 'string' ? { headRefName: n, isCrossRepository: false } : n)),
  } } } })

  it('asks GraphQL only for head branch names, never check contexts or bodies', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: graph(['feat/a', 'fix/b']), stderr: '' })
    const rows = await listOpenPRBranches('owner/repo')
    expect(rows).toEqual({ heads: ['feat/a', 'fix/b'], truncated: false })
    const query = execa.mock.calls[0][1].find(a => a.startsWith('query='))
    expect(query).toContain('headRefName')
    expect(query).not.toMatch(/statusCheckRollup|contexts|body|reviewRequests|labels/)
  })

  it('follows the cursor to every open PR, fetching each page once', async () => {
    execa
      .mockResolvedValueOnce({ exitCode: 0, stdout: graph(['a'], 'c1'), stderr: '' })
      .mockResolvedValueOnce({ exitCode: 0, stdout: graph(['b']), stderr: '' })
    expect((await listOpenPRBranches('owner/repo')).heads).toEqual(['a', 'b'])
    expect(execa).toHaveBeenCalledTimes(2)
    expect(execa.mock.calls[1][1]).toContain('after=c1')
  })

  it('ignores fork PRs that reuse a branch name that exists in this repo', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: graph([
      { headRefName: 'main', isCrossRepository: true },
      { headRefName: 'feat/a', isCrossRepository: false },
    ]), stderr: '' })
    const { heads } = await listOpenPRBranches('owner/repo')
    expect(heads).toEqual(['feat/a'])
    expect(execa.mock.calls[0][1].find(a => a.startsWith('query='))).toContain('isCrossRepository')
  })

  it('says so when the page ceiling stops the walk instead of truncating silently', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: graph(['x'], 'more'), stderr: '' })
    const res = await listOpenPRBranches('owner/repo')
    expect(execa).toHaveBeenCalledTimes(OPEN_PR_HEADS_MAX_PAGES)
    expect(res.truncated).toBe(true)
  })
})

describe('branch names with slashes and paging', () => {
  it('deleteBranch keeps "/" as a path separator and encodes each segment', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await deleteBranch('owner/repo', 'feat/a b/x')
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('repos/owner/repo/git/refs/heads/feat/a%20b/x')
  })

  it('listBranches pages past the first 100 branches', async () => {
    const page = n => Array.from({ length: n }, (_, i) => ({ name: `b${i}` }))
    execa
      .mockResolvedValueOnce({ exitCode: 0, stdout: JSON.stringify(page(100)), stderr: '' })
      .mockResolvedValueOnce({ exitCode: 0, stdout: JSON.stringify(page(30)), stderr: '' })
    const rows = await listBranches('owner/repo')
    expect(rows).toHaveLength(130)
    expect(execa.mock.calls[1][1].some(a => a.includes('page=2'))).toBe(true)
  })
})

describe('checkoutBranch()', () => {
  it('calls gh pr checkout', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await checkoutBranch('owner/repo', 7)
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('checkout')
    expect(args).toContain('7')
  })
})

describe('deleteBranch()', () => {
  it('calls gh api DELETE on the branch ref', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await deleteBranch('owner/repo', 'feature-branch')
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('api')
    expect(args).toContain('--method')
    expect(args).toContain('DELETE')
    expect(args.some(a => a.includes('feature-branch'))).toBe(true)
  })
})

// ─── Actions functions ────────────────────────────────────────────────────────

describe('listRuns()', () => {
  it('calls gh run list', async () => {
    mockSuccess([])
    await listRuns('owner/repo')
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('run')
    expect(args).toContain('list')
    expect(args).toContain('--repo')
  })
})

describe('getRunLogs()', () => {
  it('calls gh run view --log', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: 'step logs here', stderr: '' })
    await getRunLogs('owner/repo', 12345)
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('view')
    expect(args).toContain('12345')
    expect(args).toContain('--log')
    expect(args).not.toContain('--attempt')
  })

  it('names the attempt only after the first (V4b, #597)', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: 'step logs here', stderr: '' })
    await getRunLogs('owner/repo', 12345, 3)
    const [, args] = execa.mock.calls[0]
    expect(args.slice(-2)).toEqual(['--attempt', '3'])
    execa.mockClear()
    await getRunLogs('owner/repo', 12345, 1)
    expect(execa.mock.calls[0][1]).not.toContain('--attempt')
  })
})

describe('rerunRun()', () => {
  it('calls gh run rerun --failed-only', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await rerunRun('owner/repo', 999)
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('rerun')
    expect(args).toContain('999')
    expect(args).toContain('--failed-only')
  })
})

describe('cancelRun()', () => {
  it('calls gh run cancel', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await cancelRun('owner/repo', 888)
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('cancel')
    expect(args).toContain('888')
  })
})

describe('rerunCheckRun()', () => {
  it('calls gh api POST check-runs rerequest', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '{}', stderr: '' })
    await rerunCheckRun('owner/repo', 12345)
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('api')
    expect(args.some(a => String(a).includes('12345') && String(a).includes('rerequest'))).toBe(true)
    expect(args).toContain('--method')
    expect(args).toContain('POST')
  })
})

describe('getCheckRunAnnotations()', () => {
  it('returns parsed annotations', async () => {
    const annotations = [{ path: 'src/foo.js', start_line: 10, annotation_level: 'failure', message: 'oops', title: 'Error' }]
    mockSuccess(annotations)
    const result = await getCheckRunAnnotations('owner/repo', 99)
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('api')
    expect(args.some(a => String(a).includes('99') && String(a).includes('annotations'))).toBe(true)
    expect(result).toEqual(annotations)
  })

  it('returns empty array on error', async () => {
    execa.mockResolvedValue({ exitCode: 1, stdout: '', stderr: 'not found' })
    const result = await getCheckRunAnnotations('owner/repo', 0)
    expect(result).toEqual([])
  })
})

// ─── Notification functions ───────────────────────────────────────────────────

describe('listNotifications()', () => {
  it('calls gh api notifications', async () => {
    mockSuccess([])
    await listNotifications()
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('api')
    expect(args[1]).toMatch(/^notifications\?per_page=50/)
  })
})

describe('pagination is never silently capped (#440)', () => {
  const ok = (value) => ({ exitCode: 0, stdout: JSON.stringify(value), stderr: '' })
  const fail = (stderr) => ({ exitCode: 1, stdout: '', stderr })
  const runs = (from, n) => Array.from({ length: n }, (_, i) => ({ id: from + i, name: `c${from + i}`, conclusion: 'success' }))
  const endpoint = (call) => execa.mock.calls[call][1][1]

  it('pages annotations on the selected head, skipping checks with zero annotations', async () => {
    const head = 'a'.repeat(40)
    const note = { path: 'lib/a', line: 4, message: 'error' }
    execa.mockResolvedValueOnce(ok([{ id: 10, annotationCount: 0 }, { id: 11, annotationCount: 101 }]))
      .mockResolvedValueOnce(ok(Array(100).fill(note))).mockResolvedValueOnce(ok([note]))
    const result = await getDiffAnnotations('a/b', head)
    expect(endpoint(0)).toContain('/commits/' + head + '/check-runs')
    expect(endpoint(1)).toContain('/11/annotations?per_page=100&page=1')
    expect(endpoint(2)).toContain('/11/annotations?per_page=100&page=2')
    expect(result.items).toHaveLength(101)
    expect(result.incomplete).toBe(false)
  })

  it('reports partial annotation reads and keeps earlier pages', async () => {
    execa.mockResolvedValueOnce(ok([{ id: 10, annotationCount: 110 }]))
      .mockResolvedValueOnce(ok(Array(100).fill({ path: 'a', line: 2 }))).mockResolvedValueOnce(fail('HTTP 502'))
    const result = await getDiffAnnotations('a/b', 'b'.repeat(40))
    expect(result.incomplete).toBe(true)
    expect(result.items).toHaveLength(100)
  })

  it('stops when the diff unmounts and limits total annotation requests', async () => {
    const signal = AbortSignal.abort()
    await expect(getDiffAnnotations('a/b', 'a'.repeat(40), signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(execa).not.toHaveBeenCalled()
    execa.mockResolvedValueOnce(ok(runs(1, 80).map(run => ({ ...run, annotationCount: 1 }))))
      .mockResolvedValue(ok([{ path: 'a', line: 2 }]))
    const result = await getDiffAnnotations('a/b', 'b'.repeat(40))
    expect(result.incomplete).toBe(true)
    expect(result.items).toHaveLength(50)
    expect(execa).toHaveBeenCalledTimes(51)
  })

  it('getPRChecks pages by hand (no --paginate/--slurp) until a short page', async () => {
    execa
      .mockResolvedValueOnce(ok({ headRefOid: 'abc123' }))
      .mockResolvedValueOnce(ok(runs(1, 100)))
      .mockResolvedValueOnce(ok(runs(101, 7)))
    const checks = await getPRChecks('a/b', 1)
    expect(checks).toHaveLength(107)
    expect(endpoint(1)).toMatch(/check-runs\?per_page=100&page=1$/)
    expect(endpoint(2)).toMatch(/per_page=100&page=2$/)
    expect(execa).toHaveBeenCalledTimes(3)
    for (const [, args] of execa.mock.calls) { expect(args).not.toContain('--paginate'); expect(args).not.toContain('--slurp') }
    expect(checks.truncated).toBe(false)
  })

  it('getPRChecks keeps the pages it has and says so when a later page fails', async () => {
    execa
      .mockResolvedValueOnce(ok({ headRefOid: 'abc123' }))
      .mockResolvedValueOnce(ok(runs(1, 100)))
      .mockResolvedValueOnce(fail('HTTP 502'))
    const checks = await getPRChecks('a/b', 1)
    expect(checks.filter(c => c.id)).toHaveLength(100)
    expect(checks.at(-1).name).toMatch(/checks incomplete.*page failed/)
    expect(checks.error).toMatch(/502/)
  })

  it('getPRChecks stops at the page ceiling and flags truncation', async () => {
    execa.mockResolvedValueOnce(ok({ headRefOid: 'abc123' }))
    execa.mockResolvedValue(ok(runs(1, 100)))
    const checks = await getPRChecks('a/b', 1)
    expect(checks.truncated).toBe(true)
    expect(execa).toHaveBeenCalledTimes(1 + 20)
    expect(checks.at(-1).name).toMatch(/checks incomplete.*page limit/)
  })

  const note = (id) => ({ id, unread: true, reason: 'mention', subject: { title: `t${id}`, type: 'Issue', url: 'u' }, repository: { full_name: 'o/r', name: 'r' }, updated_at: 'now' })
  const notes = (from, n) => Array.from({ length: n }, (_, i) => note(String(from + i)))

  it('listNotifications pages by hand and keeps the row shape', async () => {
    execa.mockResolvedValueOnce(ok(notes(1, 50))).mockResolvedValueOnce(ok(notes(51, 2)))
    const list = await listNotifications({ all: true })
    expect(list).toHaveLength(52)
    expect(endpoint(0)).toMatch(/^notifications\?per_page=50&page=1&all=true$/)
    expect(endpoint(1)).toMatch(/page=2&all=true$/)
    expect(list[0]).toEqual({ id: '1', unread: true, reason: 'mention', subject: { title: 't1', type: 'Issue', url: 'u' }, repository: { fullName: 'o/r', name: 'r' }, updatedAt: 'now' })
    expect(list.truncated).toBe(false)
  })

  it('listNotifications bounds the walk and flags truncation', async () => {
    execa.mockResolvedValue(ok(notes(1, 50)))
    const list = await listNotifications({ all: true })
    expect(list.truncated).toBe(true)
    expect(list).toHaveLength(20 * 50)
    expect(execa).toHaveBeenCalledTimes(20)
  })

  it('listNotifications keeps earlier pages when a later one fails, and gives all=true a longer timeout', async () => {
    execa.mockResolvedValueOnce(ok(notes(1, 50))).mockResolvedValueOnce(fail('HTTP 500'))
    const list = await listNotifications({ all: true })
    expect(list).toHaveLength(50)
    expect(list.partialError).toMatch(/500/)
    expect(execa.mock.calls[0][2].timeout).toBeGreaterThan(30_000)
    execa.mockClear()
    execa.mockResolvedValueOnce(ok([]))
    await listNotifications()
    expect(execa.mock.calls[0][2].timeout).toBeLessThanOrEqual(30_000)
  })
})

describe('markNotificationRead()', () => {
  it('calls gh api PATCH on notification thread', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await markNotificationRead('thread-123')
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('api')
    expect(args).toContain('--method')
    expect(args).toContain('PATCH')
    expect(args.some(a => a.includes('thread-123'))).toBe(true)
  })
})

// ─── PR diff and comment functions ───────────────────────────────────────────

describe('getPRDiff()', () => {
  it('calls gh pr diff', async () => {
    const diff = 'diff --git a/file.js b/file.js'
    execa.mockResolvedValue({ exitCode: 0, stdout: diff, stderr: '' })
    const result = await getPRDiff('owner/repo', 3)
    expect(result).toBe(diff)
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('diff')
    expect(args).toContain('3')
  })
})

describe('addPRComment()', () => {
  it('calls gh pr comment with body', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await addPRComment('owner/repo', 4, 'Great work!')
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('comment')
    expect(args).toContain('4')
    expect(args).toContain('--body')
    expect(args).toContain('Great work!')
  })
})

describe('listPRComments()', () => {
  it('calls gh api graphql with reviewThreads query', async () => {
    mockSuccess({ data: { repository: { pullRequest: { reviewThreads: { nodes: [] } } } } })
    await listPRComments('owner/repo', 5)
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('api')
    expect(args).toContain('graphql')
    expect(args.some(a => a.includes('reviewThreads'))).toBe(true)
    expect(args.some(a => a === 'owner=owner' || a === 'name=repo' || a === 'number=5')).toBe(true)
  })
})

describe('PR timeline paging (#507)', () => {
  const ok = (data) => ({ exitCode: 0, stdout: JSON.stringify(data), stderr: '' })
  const node = (id, extra = {}) => ({ databaseId: id, body: `b${id}`, path: 'a.js', line: 1, author: { login: 'u' }, createdAt: '2026-01-01T00:00:00Z', ...extra })
  const wrap = (pr) => ({ data: { repository: { pullRequest: pr } } })

  it('listPRTimelinePage returns conversation comments and page info', async () => {
    execa.mockResolvedValueOnce(ok(wrap({
      reviewThreads: { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
      comments: { totalCount: 350, pageInfo: { hasNextPage: true, endCursor: 'C50' }, nodes: [node(1), node(2)] },
    })))
    const page = await listPRTimelinePage('owner/repo', 5)
    const [, args] = execa.mock.calls[0]
    expect(args.some(a => a.includes('comments(first: $size, after: $cAfter)'))).toBe(true)
    expect(page.conversation.map(c => c.id)).toEqual([1, 2])
    expect(page.conversation[0].kind).toBe('conversation')
    expect(page.conversationPage).toMatchObject({ total: 350, hasNextPage: true, endCursor: 'C50' })
  })

  it('passes the cursor for the next page', async () => {
    execa.mockResolvedValueOnce(ok(wrap({ comments: { totalCount: 3, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [node(3)] } })))
    await listPRTimelinePage('owner/repo', 5, { conversationAfter: 'C50', threads: false })
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('cAfter=C50')
    expect(args).toContain('withThreads=false')
  })

  const thread = (id, extra = {}) => ({ id: `T${id}`, isResolved: false, comments: { totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [node(id)] }, ...extra })

  it('listPRComments makes one request and flags that threads were left out', async () => {
    execa.mockResolvedValueOnce(ok(wrap({ reviewThreads: { totalCount: 150, pageInfo: { hasNextPage: true, endCursor: 'T100' }, nodes: [thread(1)] } })))
    const res = await listPRCommentsPage('owner/repo', 5)
    expect(res.comments.map(c => c.id)).toEqual([1])
    expect(execa).toHaveBeenCalledTimes(1)
    // An explicit field of the payload, so it survives JSON (the disk cache) and list edits.
    expect(JSON.parse(JSON.stringify(res)).truncated).toEqual({ threads: true, replies: false })
  })

  it('listPRComments reports no truncation when everything fits', async () => {
    execa.mockResolvedValueOnce(ok(wrap({ reviewThreads: { totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [thread(1)] } })))
    expect((await listPRCommentsPage('owner/repo', 5)).truncated).toBe(false)
  })

  it('a thread with more than 50 comments is listed as partial without a per-thread request', async () => {
    const first = thread(1, { comments: { totalCount: 80, pageInfo: { hasNextPage: true, endCursor: 'R50' }, nodes: [node(1), node(2, { replyTo: { databaseId: 1 } })] } })
    execa.mockResolvedValueOnce(ok(wrap({ reviewThreads: { totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [first] } })))
    const page = await listPRTimelinePage('owner/repo', 5)
    expect(execa).toHaveBeenCalledTimes(1)
    expect(page.partialThreads).toEqual([{ threadId: 'T1', total: 80, endCursor: 'R50', stalled: false }])
  })

  it('listPRThreadReplies fetches the next page of one thread by cursor', async () => {
    execa.mockResolvedValueOnce(ok({ data: { node: { id: 'T1', isResolved: true, comments: { totalCount: 80, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [node(3, { replyTo: { databaseId: 1 } })] } } } }))
    const res = await listPRThreadReplies('T1', 'R50')
    expect(execa.mock.calls[0][1]).toContain('after=R50')
    expect(res.comments.map(c => [c.id, c.threadId, c.threadResolved])).toEqual([[3, 'T1', true]])
    expect(res.page.hasNextPage).toBe(false)
  })

  it('a cursor that does not advance is reported as stalled, not retried', async () => {
    execa.mockResolvedValueOnce(ok(wrap({ comments: { totalCount: 9, pageInfo: { hasNextPage: true, endCursor: 'C50' }, nodes: [node(1)] } })))
    const page = await listPRTimelinePage('owner/repo', 5, { conversationAfter: 'C50', threads: false })
    expect(page.conversationPage).toMatchObject({ hasNextPage: false, stalled: true })
  })

  it('getPRReviewComments walks every thread page and reply page, and flags a stalled cursor', async () => {
    const partial = thread(1, { comments: { totalCount: 3, pageInfo: { hasNextPage: true, endCursor: 'R50' }, nodes: [node(1), node(2, { replyTo: { databaseId: 1 } })] } })
    execa.mockResolvedValueOnce(ok(wrap({ reviewThreads: { totalCount: 2, pageInfo: { hasNextPage: true, endCursor: 'T1' }, nodes: [partial] } })))
    execa.mockResolvedValueOnce(ok({ data: { node: { id: 'T1', isResolved: false, comments: { totalCount: 3, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [node(3, { replyTo: { databaseId: 1 } })] } } } }))
    execa.mockResolvedValueOnce(ok(wrap({ reviewThreads: { totalCount: 2, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [thread(4)] } })))
    const all = await getPRReviewCommentsPage('owner/repo', 5)
    expect(all.comments.map(c => c.id)).toEqual([1, 2, 3, 4])
    expect(all.truncated).toBe(false)
    execa.mockReset()
    execa.mockResolvedValue(ok(wrap({ reviewThreads: { totalCount: 9, pageInfo: { hasNextPage: true, endCursor: 'SAME' }, nodes: [thread(5)] } })))
    const stalled = await getPRReviewCommentsPage('owner/repo', 5)
    expect(stalled.truncated).toBe(true) // the second page sent SAME and got SAME back: stop and say so
    expect(execa).toHaveBeenCalledTimes(2)
  })
})

describe('resolveThread()', () => {
  it('calls gh api graphql with resolveReviewThread mutation', async () => {
    mockSuccess({ data: { resolveReviewThread: { thread: { id: 'abc', isResolved: true } } } })
    await resolveThread('thread-abc')
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('api')
    expect(args).toContain('graphql')
    expect(args.some(a => a.includes('resolveReviewThread'))).toBe(true)
  })
})

describe('createPR()', () => {
  it('calls gh pr create with required args', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: 'https://github.com/owner/repo/pull/1', stderr: '' })
    await createPR('owner/repo', {
      title: 'My PR',
      head: 'feature',
      base: 'main',
      body: 'Description',
    })
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('create')
    expect(args).toContain('--title')
    expect(args).toContain('My PR')
    expect(args).toContain('--head')
    expect(args).toContain('feature')
    expect(args).toContain('--base')
    expect(args).toContain('main')
  })

  it('adds --draft flag when draft is true', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: 'https://example.com', stderr: '' })
    await createPR('owner/repo', { title: 'Draft PR', head: 'feat', base: 'main', draft: true })
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('--draft')
  })

  it('adds reviewer args', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: 'https://example.com', stderr: '' })
    await createPR('owner/repo', { title: 'T', head: 'h', base: 'b', reviewers: ['alice', 'bob'] })
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('--reviewer')
    expect(args).toContain('alice,bob')
  })
})

// ─── GHE / GH_HOST support ───────────────────────────────────────────────────

describe('GH_HOST support', () => {
  // gh CLI honors GH_HOST via env inheritance for `--repo OWNER/REPO` calls.
  // We deliberately do NOT pass --hostname: it's invalid on `gh pr list`,
  // `gh issue list`, etc. (valid only on `gh api`, `gh auth *`, `gh repo *`).
  it('does not pass --hostname when GH_HOST is set (relies on env inheritance)', async () => {
    process.env.GH_HOST = 'github.example.com'
    mockSuccess([])
    await listPRs('owner/repo')
    const [_cmd, args] = execa.mock.calls[0]
    expect(args).not.toContain('--hostname')
    delete process.env.GH_HOST
  })

  it('does not pass --hostname when GH_HOST is not set', async () => {
    delete process.env.GH_HOST
    mockSuccess([])
    await listPRs('owner/repo')
    const [_cmd, args] = execa.mock.calls[0]
    expect(args).not.toContain('--hostname')
  })
})

// ─── Rate limit detection ─────────────────────────────────────────────────────

describe('rate limit detection', () => {
  it('throws GhError with rate limit message', async () => {
    mockFailure('API rate limit exceeded for user', 1)
    await expect(listPRs('owner/repo')).rejects.toMatchObject({
      message: 'GitHub API rate limit exceeded',
    })
  })
})

// ─── 404 / not found detection ────────────────────────────────────────────────

describe('404 / not found detection', () => {
  it('throws GhError with not found message when stderr mentions HTTP 404', async () => {
    execa.mockResolvedValue({ exitCode: 1, stdout: '', stderr: 'HTTP 404: Not Found' })
    await expect(getPR('owner/repo', 999)).rejects.toMatchObject({
      message: 'Resource not found',
    })
  })

  it('throws GhError with not found for stderr "not found"', async () => {
    mockFailure('Could not resolve to a Repository', 1)
    await expect(listPRs('owner/repo')).rejects.toMatchObject({
      message: 'Resource not found',
    })
  })
})

// ─── Raw string return (non-JSON) ─────────────────────────────────────────────

describe('raw string return', () => {
  it('returns raw string when stdout is not JSON', async () => {
    const diff = 'diff --git a/foo.js b/foo.js\n+added line'
    mockSuccess(diff)
    const result = await getPRDiff('owner/repo', 1)
    expect(result).toBe(diff)
  })

  it('returns null for empty stdout', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    const result = await listLabels('owner/repo')
    expect(result).toBeNull()
  })
})

// ─── GhError fields ───────────────────────────────────────────────────────────

describe('GhError fields', () => {
  it('captures stderr, exitCode, and args on failure', async () => {
    execa.mockResolvedValue({ exitCode: 128, stdout: '', stderr: 'authentication required' })
    try {
      await listPRs('owner/repo')
    } catch (err) {
      expect(err).toBeInstanceOf(GhError)
      expect(err.exitCode).toBe(128)
      expect(err.stderr).toBe('authentication required')
      expect(err.message).toBe('authentication required')
    }
  })
})

// ─── Gist functions ───────────────────────────────────────────────────────────

describe('getGist', () => {
  it('calls gh gist view --raw', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: 'const x = 1', stderr: '' })
    const result = await getGist('abc123')
    expect(execa).toHaveBeenCalledWith('gh', expect.arrayContaining(['gist', 'view', 'abc123', '--raw']), expect.anything())
    expect(result).toBe('const x = 1')
  })
})

describe('deleteGist', () => {
  it('calls gh gist delete', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '', stderr: '' })
    await deleteGist('abc123')
    expect(execa).toHaveBeenCalledWith('gh', expect.arrayContaining(['gist', 'delete', 'abc123']), expect.anything())
  })
})

// ─── Phase 2 IPC review functions ────────────────────────────────────────────

describe('getPRReviewComments', () => {
  it('calls gh api graphql and returns shaped comment array', async () => {
    const gqlResponse = {
      data: {
        repository: {
          pullRequest: {
            reviewThreads: {
              nodes: [
                {
                  id: 'PRRT_abc123',
                  isResolved: false,
                  comments: {
                    nodes: [
                      {
                        databaseId: 101,
                        body: 'Please fix this',
                        path: 'src/foo.js',
                        line: 42,
                        originalLine: 42,
                        author: { login: 'alice' },
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    }
    mockSuccess(gqlResponse)
    const result = await getPRReviewComments('owner/repo', 7)
    expect(execa).toHaveBeenCalledWith('gh', expect.arrayContaining(['api', 'graphql']), expect.anything())
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      id:       101,
      threadId: 'PRRT_abc123',
      path:     'src/foo.js',
      line:     42,
      body:     'Please fix this',
      user:     'alice',
      resolved: false,
    })
  })

  it('throws GhError on invalid repo format', async () => {
    await expect(getPRReviewComments('bad repo!', 1)).rejects.toBeInstanceOf(Error)
  })

  it('returns empty array when no threads', async () => {
    mockSuccess({ data: { repository: { pullRequest: { reviewThreads: { nodes: [] } } } } })
    const result = await getPRReviewComments('owner/repo', 1)
    expect(result).toEqual([])
  })
})

describe('addPRReviewThreadReply', () => {
  it('calls gh api graphql with the reply mutation', async () => {
    mockSuccess({
      data: {
        addPullRequestReviewThreadReply: {
          comment: { databaseId: 999 },
        },
      },
    })
    const result = await addPRReviewThreadReply('PRRT_abc123', 'Great point!')
    expect(execa).toHaveBeenCalledWith('gh', expect.arrayContaining(['api', 'graphql']), expect.anything())
    const [, args] = execa.mock.calls[0]
    expect(args).toContain('-f')
    // Verify mutation and thread ID are passed
    const allFArgs = []
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-f' && args[i + 1]) allFArgs.push(args[i + 1])
    }
    expect(allFArgs.some(a => a.startsWith('threadId='))).toBe(true)
    expect(result).toMatchObject({ ok: true, commentId: 999 })
  })
})

describe('swallowed rejections', () => {
  it('getBranchProtection resolves null when gh fails (its catch is meant to do that)', async () => {
    mockFailure('Branch not protected', 1)
    await expect(getBranchProtection('a/b', 'main')).resolves.toBeNull()
  })

  it('getPRChecks resolves [] when the check-runs call fails (its catch is meant to do that)', async () => {
    execa
      .mockResolvedValueOnce({ exitCode: 0, stdout: JSON.stringify({ headRefOid: 'abc123' }), stderr: '' })
      .mockResolvedValueOnce({ exitCode: 1, stdout: '', stderr: 'HTTP 502' })
    await expect(getPRChecks('a/b', 1)).resolves.toEqual([])
  })
})

describe('resolvePRReviewThread', () => {
  it('calls gh api graphql with the resolve mutation', async () => {
    mockSuccess({
      data: {
        resolveReviewThread: { thread: { id: 'PRRT_abc123', isResolved: true } },
      },
    })
    const result = await resolvePRReviewThread('PRRT_abc123')
    expect(execa).toHaveBeenCalledWith('gh', expect.arrayContaining(['api', 'graphql']), expect.anything())
    const [, args] = execa.mock.calls[0]
    const allFArgs = []
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-f' && args[i + 1]) allFArgs.push(args[i + 1])
    }
    expect(allFArgs.some(a => a.startsWith('threadId='))).toBe(true)
    expect(result).toMatchObject({ ok: true })
  })

  it('propagates GhError on gh failure', async () => {
    mockFailure('not found', 1)
    await expect(resolvePRReviewThread('PRRT_bad')).rejects.toBeInstanceOf(Error)
  })
})

// ─── runGh() opts: json / stdin / timeout ────────────────────────────────────

describe('runGh() opts', () => {
  it('passes the default 30s timeout to execa', async () => {
    mockSuccess([])
    await runGh(['pr', 'list'])
    const [, , execaOpts] = execa.mock.calls[0]
    expect(execaOpts).toMatchObject({ reject: false, timeout: 30000 })
  })

  it('honors an explicit timeout override', async () => {
    mockSuccess([])
    await runGh(['pr', 'list'], { timeout: 5000 })
    const [, , execaOpts] = execa.mock.calls[0]
    expect(execaOpts).toMatchObject({ timeout: 5000 })
  })

  it('returns raw stdout (never parses) when json is false', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '{"a":1}', stderr: '' })
    const result = await runGh(['api', 'something'], { json: false })
    expect(result).toBe('{"a":1}')
  })

  it('parses JSON when json is true', async () => {
    execa.mockResolvedValue({ exitCode: 0, stdout: '{"a":1}', stderr: '' })
    const result = await runGh(['api', 'something'], { json: true })
    expect(result).toEqual({ a: 1 })
  })

  it('throws a GhError with a timeout message when execa reports timedOut', async () => {
    execa.mockResolvedValue({ exitCode: 1, stdout: '', stderr: '', timedOut: true })
    await expect(runGh(['pr', 'list'], { timeout: 1000 })).rejects.toMatchObject({
      name: 'GhError',
      message: expect.stringContaining('timed out'),
    })
  })
})

// ─── addPRLineComment routes stdin through runGh ──────────────────────────────

describe('addPRLineComment()', () => {
  it('pipes the JSON payload via stdin (never argv) through the chokepoint', async () => {
    const writes = []
    const proc = {
      stdin: { write: v => writes.push(v), end: () => {} },
      then: (res) => res({ exitCode: 0, stdout: '{"id":1}', stderr: '' }),
    }
    execa.mockReturnValue(proc)
    const result = await addPRLineComment('owner/repo', 7, {
      body: 'nit', path: 'src/foo.js', line: 10, commitId: 'abc',
    })
    const [cmd, args] = execa.mock.calls[0]
    expect(cmd).toBe('gh')
    expect(args).toContain('--input')
    expect(args).toContain('-')
    // the comment body must be on stdin, not in argv
    expect(args.some(a => String(a).includes('nit'))).toBe(false)
    expect(writes.join('')).toContain('"body":"nit"')
    expect(result).toEqual({ id: 1 })
  })
})

// ─── GHES (GH_HOST) regression ────────────────────────────────────────────────

describe('GHES regression (GH_HOST=ghe.example.com)', () => {
  // Sept 2024 bug: a curated env stripped GH_TOKEN/GH_HOST, breaking GHES auth.
  // runGh must inherit process.env (no env override) and add no --hostname flag.
  it('does not strip env and adds no --hostname when targeting a GHES host', async () => {
    process.env.GH_HOST = 'ghe.example.com'
    mockSuccess([])
    await runGh(['pr', 'list', '--repo', 'owner/repo'])
    const [cmd, args, execaOpts] = execa.mock.calls[0]
    expect(cmd).toBe('gh')
    expect(args).not.toContain('--hostname')
    // No `env` key → execa inherits process.env, so gh reads GH_HOST/GH_TOKEN.
    expect(execaOpts).not.toHaveProperty('env')
    delete process.env.GH_HOST
  })
})

// ─── Error message redaction (no over-redaction of repo/branch names) ─────────

describe('error message redaction', () => {
  it('keeps long repo names intact in the user-facing message', async () => {
    mockFailure('failed to access myorg/very-long-repo-name-here', 1)
    try {
      await runGh(['repo', 'view'])
    } catch (err) {
      expect(err.message).toContain('myorg/very-long-repo-name-here')
      expect(err.message).not.toContain('[REDACTED]')
    }
  })

  it('keeps long branch names intact in the user-facing message', async () => {
    mockFailure('cannot push to feature/jira-XYZ-123-stack-rewrite-attempt-2', 1)
    try {
      await runGh(['pr', 'create'])
    } catch (err) {
      expect(err.message).toContain('feature/jira-XYZ-123-stack-rewrite-attempt-2')
      expect(err.message).not.toContain('[REDACTED]')
    }
  })

  it('still redacts token-length secrets (40+ chars) in the message', async () => {
    // ghp_ + 36 chars = 40, the length of a real gh personal access token.
    mockFailure('bad credentials: ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 1)
    try {
      await runGh(['api', 'user'])
    } catch (err) {
      expect(err.message).toContain('[REDACTED]')
      expect(err.message).not.toContain('ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')
    }
  })
})

// Field sets captured from `gh pr list --json zzz` on gh 2.89.0.
const GH_PR_LIST_FIELDS = new Set(['additions', 'assignees', 'author', 'autoMergeRequest', 'baseRefName', 'baseRefOid', 'body', 'changedFiles', 'closed', 'closedAt', 'closingIssuesReferences', 'comments', 'commits', 'createdAt', 'deletions', 'files', 'fullDatabaseId', 'headRefName', 'headRefOid', 'headRepository', 'headRepositoryOwner', 'id', 'isCrossRepository', 'isDraft', 'labels', 'latestReviews', 'maintainerCanModify', 'mergeCommit', 'mergeStateStatus', 'mergeable', 'mergedAt', 'mergedBy', 'milestone', 'number', 'potentialMergeCommit', 'projectCards', 'projectItems', 'reactionGroups', 'reviewDecision', 'reviewRequests', 'reviews', 'state', 'statusCheckRollup', 'title', 'updatedAt', 'url'])

describe('getPRStateForBranch (#438)', () => {
  it('getPRStateForBranch only requests fields `gh pr list --json` accepts', async () => {
    mockSuccess([])
    await getPRStateForBranch('feat/x', 'a/b')
    const [, args] = execa.mock.calls[0]
    const json = args[args.indexOf('--json') + 1] || ''
    const bad = json.split(',').filter(Boolean).filter(f => !GH_PR_LIST_FIELDS.has(f))
    expect(bad).toEqual([]) // reviewThreads is rejected by gh: "Unknown JSON field"
  })

  it('skips a fork PR that shares the branch name and returns the own-repository PR (#757)', async () => {
    mockSuccess([
      { number: 15453, state: 'OPEN', statusCheckRollup: [], isCrossRepository: true },
      { number: 42, state: 'OPEN', statusCheckRollup: [{ conclusion: 'SUCCESS' }], isCrossRepository: false },
    ])
    await expect(getPRStateForBranch('trunk', 'cli/cli')).resolves.toEqual({ prNumber: 42, prState: 'OPEN', ciStatus: 'pass' })
    const [, args] = execa.mock.calls[0]
    expect(args[args.indexOf('--json') + 1]).toContain('isCrossRepository')
  })

  it("accepts a contributor's own fork PR when the branch pushes to that fork (#757)", async () => {
    execa.mockImplementation(async (cmd, args) => {
      if (cmd === 'git') {
        const out = args[0] === 'remote' ? 'fork\tgit@github.com:alice/cli.git (push)\norigin\thttps://github.com/cli/cli.git (push)\n' : 'fork/feat\n'
        return { exitCode: 0, stdout: out, stderr: '' }
      }
      return { exitCode: 0, stderr: '', stdout: JSON.stringify([
        { number: 15453, state: 'OPEN', statusCheckRollup: [], isCrossRepository: true, headRepositoryOwner: { login: 'lingyicute' } },
        { number: 77, state: 'OPEN', statusCheckRollup: [], isCrossRepository: true, headRepositoryOwner: { login: 'alice' } },
      ]) }
    })
    await expect(getPRStateForBranch('feat', 'cli/cli')).resolves.toMatchObject({ prNumber: 77 })
  })

  it('reports no PR when the only match is a fork PR (#757)', async () => {
    mockSuccess([{ number: 15453, state: 'OPEN', statusCheckRollup: [], isCrossRepository: true }])
    await expect(getPRStateForBranch('trunk', 'cli/cli')).resolves.toEqual({ prNumber: null })
  })

  it('resolves { prNumber: null } when runGh rejects', async () => {
    mockFailure('no remote')
    await expect(getPRStateForBranch('feat/x', 'a/b')).resolves.toEqual({ prNumber: null })
  })
})
