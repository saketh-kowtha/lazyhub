-- lazyhub.features.checks — :LazyHubChecks [pr]: CI checks of a PR (default: the current
-- branch's PR) in a picker. Actions: browser (default), copy URL.
local common = require('lazyhub.features.common')

local M = {}

function M.run(fargs)
  common.resolve_pr(fargs[1], function(pr)
    if not pr then
      return
    end
    common.list(('LazyHub checks #%d'):format(pr), 'checks', { pr = pr }, common.actions_for('check'))
  end)
end

function M.setup()
  common.command('LazyHubChecks', M.run, 'Pick a CI check of a PR')
end

return M
