-- lazyhub.adapters.statusline.nvchad — NvChad statusline segment. `component(s)` returns the
-- sanitised text wrapped in a statusline highlight item (`%#Group#` ... `%*`). The group
-- names are constants from adapters/highlights, never GitHub text.
local M = {}

local format = require('lazyhub.adapters.statusline.format')

function M.component(s)
  local text = format.render(s)
  local group = format.group(s)
  if text == '' or not group then
    return text
  end
  return '%#' .. group .. '#' .. text .. '%*'
end

return M
