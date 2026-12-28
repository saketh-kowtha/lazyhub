local eq = MiniTest.expect.equality
local branch_pr = require('lazyhub.core.branch_pr')

local T = MiniTest.new_set()

T['picks the first own-repository PR, never a fork PR (#757)'] = function()
  local fork = { number = 15453, isCrossRepository = true }
  local own = { number = 42, isCrossRepository = false }
  eq(branch_pr.pick({ fork, own }), own)
  eq(branch_pr.pick({ fork }), nil)
end

T['a missing flag or a malformed list is no PR'] = function()
  eq(branch_pr.pick({ { number = 1 } }), nil)
  eq(branch_pr.pick({}), nil)
  eq(branch_pr.pick(nil), nil)
  eq(branch_pr.pick('x'), nil)
end

T['argv is a list with the branch as one argument'] = function()
  eq(
    branch_pr.argv('gh', 'a b;c', 'number'),
    { 'gh', 'pr', 'list', '--head', 'a b;c', '--json', 'number,isCrossRepository', '--limit', '30' }
  )
end

return T
