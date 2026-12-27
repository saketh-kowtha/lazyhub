-- lazyhub.adapters.statusline.heirline — heirline component. `component(s)` is the sanitised
-- string; `spec(get_state)` is a heirline component table (get_state() returns the cache).
local M = {}

local format = require('lazyhub.adapters.statusline.format')

function M.component(s)
  return format.render(s)
end

--- heirline component: provider, hl (group foreground) and update event.
function M.spec(get_state)
  return {
    provider = function()
      return format.render(get_state())
    end,
    hl = function()
      local group = format.group(get_state())
      return group and { fg = group } or {}
    end,
    update = { 'User', pattern = 'LazyhubStatusUpdate' },
  }
end

return M
