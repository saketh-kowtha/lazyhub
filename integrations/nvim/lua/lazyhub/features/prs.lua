-- lazyhub.features.prs — :LazyHubPRs [open|mine|review]: pull requests in a picker.
-- Actions: open in TUI (default), browser, copy URL, checkout.
local common = require('lazyhub.features.common')
local items = require('lazyhub.core.items')

local M = {}

function M.run(fargs)
  local spec, usage = items.params('prs', fargs[1])
  if not spec then
    return common.say(usage, vim.log.levels.WARN)
  end
  local title = 'LazyHub PRs' .. (fargs[1] and (' (' .. fargs[1] .. ')') or '')
  common.list(title, 'prs', spec.params, common.actions_for('pr'))
end

function M.setup()
  common.command('LazyHubPRs', M.run, 'Pick a pull request (open|mine|review)', { 'open', 'mine', 'review' })
end

return M
