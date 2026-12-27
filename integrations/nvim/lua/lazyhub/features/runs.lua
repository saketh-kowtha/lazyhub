-- lazyhub.features.runs — :LazyHubRuns [branch]: recent workflow runs in a picker.
-- Actions: browser (default), copy URL, rerun failed jobs (write; needs the `run-rerun-failed`
-- capability, confirmed client-side, gated by the server).
local common = require('lazyhub.features.common')
local items = require('lazyhub.core.items')

local M = {}

M.CAPABILITY = 'run-rerun-failed'

local function rerun(it)
  local id = it.payload.run
  common.confirm(('Re-run failed jobs of run #%d?'):format(id), function()
    common.write({ type = M.CAPABILITY, run = id }, ('re-running failed jobs of run #%d'):format(id))
  end)
end

function M.run(fargs)
  local spec, usage = items.params('runs', fargs[1])
  if not spec then
    return common.say(usage, vim.log.levels.WARN)
  end
  common.with_status(function(status)
    local actions = common.actions_for('run')
    if common.supports(status, M.CAPABILITY) then
      actions.rerun = rerun
    end
    common.list('LazyHub runs', 'runs', spec.params, actions)
  end)
end

function M.setup()
  common.command('LazyHubRuns', M.run, 'Pick a workflow run')
end

return M
