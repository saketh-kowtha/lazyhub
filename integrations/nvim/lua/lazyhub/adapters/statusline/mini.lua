-- lazyhub.adapters.statusline.mini — mini.statusline section. `component(s)` is the sanitised
-- string; `section(get_state)` returns the function mini.statusline calls for a section.
local M = {}

local format = require('lazyhub.adapters.statusline.format')

function M.component(s)
  return format.render(s)
end

--- Section function for mini.statusline: `section = require(...).section(get_state)`.
function M.section(get_state)
  return function()
    return format.render(get_state())
  end
end

return M
