-- lazyhub.adapters.statusline.lualine — lualine component. `component(s)` is the sanitised
-- string; `spec(get_state)` is a lualine component table (get_state() returns the cache).
local M = {}

local format = require('lazyhub.adapters.statusline.format')

local function colour(group)
  if not group then
    return nil
  end
  local hl = vim.api.nvim_get_hl(0, { name = group, link = false })
  return hl.fg and { fg = string.format('#%06x', hl.fg) } or nil
end

function M.component(s)
  return format.render(s)
end

--- lualine component: { text fn, cond, color }. Colour is read from the highlight group.
function M.spec(get_state)
  return {
    function()
      return format.render(get_state())
    end,
    cond = function()
      return format.render(get_state()) ~= ''
    end,
    color = function()
      return colour(format.group(get_state()))
    end,
  }
end

return M
