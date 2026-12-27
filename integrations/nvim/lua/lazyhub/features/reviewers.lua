-- lazyhub.features.reviewers — :LazyHubReviewers: pick an open PR, then request reviewers.
--
-- A write: needs the `reviewers-request` capability (the command says so and stops when the
-- app does not advertise it). The client asks for confirmation (UX only); the server's
-- [ipc].allow_writes gate is the real one and its `writes_disabled` answer is shown as is (D3.1).
local common = require('lazyhub.features.common')
local items = require('lazyhub.core.items')

local M = {}

M.CAPABILITY = 'reviewers-request'

local function request(it)
  local pr = it.payload.number
  require('lazyhub.adapters.input').input(
    { prompt = 'Reviewers for #' .. pr .. ' (logins, comma or space separated): ' },
    function(text)
      if text == '' then
        return
      end
      local logins, rejected = items.parse_logins(text)
      if #rejected > 0 then
        return common.say('ignored invalid or extra logins: ' .. table.concat(rejected, ', '), vim.log.levels.WARN)
      end
      if #logins == 0 then
        return
      end
      common.confirm(('Request review on #%d from %s?'):format(pr, table.concat(logins, ', ')), function()
        common.write({ type = M.CAPABILITY, pr = pr, reviewers = logins }, ('requested review on #%d'):format(pr))
      end)
    end
  )
end

function M.run()
  common.with_status(function(status)
    if not common.supports(status, M.CAPABILITY) then
      return common.say(
        'this lazyhub app does not offer reviewer requests (needs the ' .. M.CAPABILITY .. ' capability)',
        vim.log.levels.WARN
      )
    end
    if not require('lazyhub.core.protocol').write_allowed(status.write_methods, M.CAPABILITY) then
      return common.report({ code = 'writes_disabled' })
    end
    common.list('LazyHub request reviewers', 'prs', { state = 'open' }, { default = request, request = request })
  end)
end

function M.setup()
  common.command('LazyHubReviewers', M.run, 'Request reviewers on a PR (needs write support)')
end

return M
