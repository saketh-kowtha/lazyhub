-- lazyhub.features.notifs — :LazyHubNotifs: unread notifications in a picker.
-- Actions: browser (default), copy URL, open in TUI when the subject is a PR/issue.
local common = require('lazyhub.features.common')

local M = {}

function M.run()
  local actions = common.actions_for('notif')
  actions.open_tui = function(it)
    -- Notification subjects are PRs or issues; the web URL tells which.
    local url = it.payload.url or ''
    common.open_tui({
      payload = { kind = url:find('/issues/', 1, true) and 'issue' or 'pr', number = it.payload.number },
    })
  end
  common.list('LazyHub notifications', 'notifs', {}, actions)
end

function M.setup()
  common.command('LazyHubNotifs', M.run, 'Pick a GitHub notification')
end

return M
