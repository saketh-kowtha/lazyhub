// The issue header rides on the first timeline page (#622): the node mapping, and getIssueHeader()
// answered from the page in flight, falling back to `gh issue view` exactly as before.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GhError } from './gh-error.js'

const runGh = vi.fn()
vi.mock('./core.js', () => ({ getRepo: r => r, repoPath: r => r, runGh: (...a) => runGh(...a) }))

const { getIssueHeader, issueHeaderFromNode, listIssueTimelinePage } = await import('./issue-timeline.js')

const node = (extra = {}) => ({
  number: 7, title: 'Bug', state: 'OPEN', url: 'https://github.com/o/r/issues/7', updatedAt: '2026-01-01T00:00:00Z', body: 'text',
  author: { __typename: 'User', login: 'octocat' },
  labels: { nodes: [{ name: 'bug', color: 'ff0000' }] },
  assignees: { nodes: [{ __typename: 'User', login: 'hubot', name: null }] },
  milestone: { title: 'v1' },
  timelineItems: { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
  ...extra,
})
const page = issue => ({ data: { viewer: { login: 'me' }, repository: { issue } } })
const ghView = { number: 7, title: 'from gh issue view' }
const kinds = () => runGh.mock.calls.map(([args]) => args.slice(0, 2).join(' '))

beforeEach(() => { runGh.mockReset() })

describe('issueHeaderFromNode', () => {
  it('gives the gh issue view shape', () => {
    expect(issueHeaderFromNode(node())).toEqual({
      number: 7, title: 'Bug', state: 'OPEN', author: { login: 'octocat' }, body: 'text',
      labels: [{ name: 'bug', color: 'ff0000' }], assignees: [{ login: 'hubot', name: '' }],
      updatedAt: '2026-01-01T00:00:00Z', milestone: { title: 'v1' }, url: 'https://github.com/o/r/issues/7',
    })
    expect(issueHeaderFromNode(node({ milestone: null })).milestone).toBeNull()
  })

  it.each([
    ['a missing node', null],
    ['a bot author', node({ author: { __typename: 'Bot', login: 'dependabot' } })],
    ['a deleted author', node({ author: null })],
    ['a bot assignee', node({ assignees: { nodes: [{ __typename: 'Bot', login: 'x' }] } })],
    ['no milestone field', (() => { const n = node(); delete n.milestone; return n })()],
    ['a label list at the 100 cap', node({ labels: { nodes: Array.from({ length: 100 }, (_, i) => ({ name: `l${i}`, color: '' })) } })],
    ['a missing body', node({ body: undefined })],
  ])('is null for %s, so gh issue view answers instead', (_name, input) => {
    expect(issueHeaderFromNode(input)).toBeNull()
  })
})

describe('getIssueHeader beside the first timeline page', () => {
  it('is answered from the page, in one gh call', async () => {
    runGh.mockResolvedValue(page(node()))
    const [first, header] = await Promise.all([listIssueTimelinePage('o/r', 7), getIssueHeader('o/r', 7)])
    expect(kinds()).toEqual(['api graphql'])
    expect(header.title).toBe('Bug')
    expect(first.viewer).toBe('me')
  })

  it('asks for the header fields on the first page only', async () => {
    runGh.mockResolvedValue(page(node()))
    await listIssueTimelinePage('o/r', 7)
    await listIssueTimelinePage('o/r', 7, { after: 'c1' })
    const queryOf = i => runGh.mock.calls[i][0].find(a => a.startsWith('query='))
    expect(queryOf(0)).toMatch(/author \{ __typename login \}/)
    expect(queryOf(1)).not.toMatch(/author \{ __typename login \}/)
  })

  it('runs gh issue view as before when nothing is in flight, another issue is, or the page cannot answer', async () => {
    runGh.mockResolvedValue(ghView)
    expect(await getIssueHeader('o/r', 7)).toEqual(ghView)
    expect(kinds()).toEqual(['issue view'])

    runGh.mockReset()
    runGh.mockImplementation(async args => (args[0] === 'issue' ? ghView : page(node())))
    await Promise.all([listIssueTimelinePage('o/r', 8), getIssueHeader('o/r', 7)])
    expect(kinds().sort()).toEqual(['api graphql', 'issue view'])

    runGh.mockReset()
    runGh.mockImplementation(async args => (args[0] === 'issue' ? ghView : page(node({ author: { __typename: 'Bot', login: 'b' } }))))
    const [, header] = await Promise.all([listIssueTimelinePage('o/r', 7), getIssueHeader('o/r', 7)])
    expect(header).toEqual(ghView)
    expect(kinds().sort()).toEqual(['api graphql', 'issue view'])
  })

  it('keeps its own error when the page fails', async () => {
    runGh.mockImplementation(async args => {
      if (args[0] === 'issue') return ghView
      throw new GhError({ message: 'boom', stderr: 'boom', exitCode: 1, args })
    })
    const [list, header] = await Promise.allSettled([listIssueTimelinePage('o/r', 7), getIssueHeader('o/r', 7)])
    expect(list.status).toBe('rejected')
    expect(header).toEqual({ status: 'fulfilled', value: ghView })
  })
})
