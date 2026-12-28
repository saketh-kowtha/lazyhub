local eq = MiniTest.expect.equality
local branch_pr = require('lazyhub.core.branch_pr')

local T = MiniTest.new_set()

local stranger = { number = 15453, isCrossRepository = true, headRepositoryOwner = { login = 'lingyicute' } }
local own = { number = 42, isCrossRepository = false, headRepositoryOwner = { login = 'cli' } }
local mine = { number = 77, isCrossRepository = true, headRepositoryOwner = { login = 'Alice' } }

T['picks the own-repository PR over a stranger fork PR (#757)'] = function()
  eq(branch_pr.pick({ stranger, own }, 'cli'), own)
end

T['rejects a stranger fork PR, with or without a push owner'] = function()
  eq(branch_pr.pick({ stranger }, 'cli'), nil)
  eq(branch_pr.pick({ stranger }, nil), nil)
end

T['accepts the contributor s own fork PR when the branch pushes to that fork'] = function()
  eq(branch_pr.pick({ stranger, mine }, 'alice'), mine)
  eq(branch_pr.pick({ mine }, 'cli'), nil)
end

T['a missing flag or a malformed list is no PR'] = function()
  eq(branch_pr.pick({ { number = 1 } }, 'x'), nil)
  eq(branch_pr.pick({}), nil)
  eq(branch_pr.pick(nil), nil)
  eq(branch_pr.pick('x'), nil)
end

T['has_cross sees a fork PR'] = function()
  eq(branch_pr.has_cross({ own }), false)
  eq(branch_pr.has_cross({ own, stranger }), true)
end

T['owner_from_url reads https, ssh:// and scp-like remotes'] = function()
  eq(branch_pr.owner_from_url('https://github.com/alice/cli.git'), 'alice')
  eq(branch_pr.owner_from_url('https://github.com/alice/cli'), 'alice')
  eq(branch_pr.owner_from_url('https://user@ghe.example.com/team/repo.git'), 'team')
  eq(branch_pr.owner_from_url('git@github.com:alice/cli.git'), 'alice')
  eq(branch_pr.owner_from_url('ssh://git@github.com/alice/cli.git'), 'alice')
  eq(branch_pr.owner_from_url('nonsense'), nil)
  eq(branch_pr.owner_from_url(nil), nil)
end

T['push_owner picks the remote the branch pushes to'] = function()
  local remotes = table.concat({
    'origin\thttps://github.com/cli/cli.git (push)',
    'fork\tgit@github.com:alice/cli.git (push)',
  }, '\n')
  eq(branch_pr.push_owner('fork/feat\n', remotes), 'alice')
  eq(branch_pr.push_owner('origin/trunk', remotes), 'cli')
  eq(branch_pr.push_owner('nowhere/x', remotes), nil)
  eq(branch_pr.push_owner('', remotes), nil)
end

T['argv is a list with the branch as one argument'] = function()
  eq(
    branch_pr.argv('gh', 'a b;c', 'number'),
    { 'gh', 'pr', 'list', '--head', 'a b;c', '--json', 'number,isCrossRepository,headRepositoryOwner', '--limit', '30' }
  )
end

return T
