-- lazyhub.adapters.terminal.snacks — folke/snacks.nvim terminal (Snacks.terminal.toggle).
-- Snacks keeps one terminal per cmd+cwd, so toggling reuses the same instance. Holds no state
-- of its own. Falls back to the built-in float when Snacks.terminal is not there.
local M = {}

local spec = require('lazyhub.adapters.terminal.spec')
local float = require('lazyhub.adapters.terminal.float')

function M.toggle(s)
  local ok, snacks = pcall(require, 'snacks')
  if not ok or type(snacks) ~= 'table' or type(snacks.terminal) ~= 'table' then
    return float.toggle(s)
  end
  local d = spec.dims(s.size, vim.o.columns, vim.o.lines)
  local shown, win = pcall(snacks.terminal.toggle, s.cmd, {
    cwd = s.cwd,
    interactive = true,
    win = {
      position = 'float',
      width = d.width,
      height = d.height,
      border = s.border or 'rounded',
    },
  })
  if not shown then
    return float.toggle(s)
  end
  return win
end

return M
