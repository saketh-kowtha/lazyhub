import { describe, expect, it } from 'vitest'
import { ownerFromRemoteUrl, pickBranchPR, pushOwnerFrom } from './branch-pr.js'

const stranger = { number: 15453, isCrossRepository: true, headRepositoryOwner: { login: 'lingyicute' } }
const own = { number: 42, isCrossRepository: false, headRepositoryOwner: { login: 'cli' } }
const mine = { number: 77, isCrossRepository: true, headRepositoryOwner: { login: 'Alice' } }

describe('pickBranchPR (#757)', () => {
  it('takes the own-repository PR over a stranger fork PR', () => {
    expect(pickBranchPR([stranger, own], 'cli')).toBe(own)
  })

  it('rejects a stranger fork PR, with or without a push owner', () => {
    expect(pickBranchPR([stranger], 'cli')).toBeNull()
    expect(pickBranchPR([stranger], null)).toBeNull()
  })

  it("accepts a contributor's own fork PR when the branch pushes to that fork (case-insensitive)", () => {
    expect(pickBranchPR([stranger, mine], 'alice')).toBe(mine)
    expect(pickBranchPR([mine], 'cli')).toBeNull()
  })

  it('is no PR for malformed input', () => {
    expect(pickBranchPR(null, 'a')).toBeNull()
    expect(pickBranchPR([null, 3, {}], 'a')).toBeNull()
  })
})

describe('remote owner (#757)', () => {
  it.each([
    ['https://github.com/alice/cli.git', 'alice'],
    ['https://github.com/alice/cli', 'alice'],
    ['https://user@ghe.example.com/team/repo.git', 'team'],
    ['git@github.com:alice/cli.git', 'alice'],
    ['ssh://git@github.com/alice/cli.git', 'alice'],
    ['nonsense', null],
    [undefined, null],
  ])('%s -> %s', (url, owner) => {
    expect(ownerFromRemoteUrl(url)).toBe(owner)
  })

  const remotes = [
    'origin\thttps://github.com/cli/cli.git (fetch)',
    'origin\thttps://github.com/cli/cli.git (push)',
    'fork\tgit@github.com:alice/cli.git (fetch)',
    'fork\tgit@github.com:alice/cli.git (push)',
  ].join('\n')

  it('finds the owner of the remote a branch pushes to', () => {
    expect(pushOwnerFrom('fork/feat\n', remotes)).toBe('alice')
    expect(pushOwnerFrom('origin/trunk\n', remotes)).toBe('cli')
    expect(pushOwnerFrom('nowhere/x', remotes)).toBeNull()
    expect(pushOwnerFrom('', remotes)).toBeNull()
  })
})
