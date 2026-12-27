-- lazyhub.adapters.terminal.toggleterm — akinsho/toggleterm.nvim floating terminal.
-- toggleterm takes its command as a string, so the argv is joined with vim.fn.shellescape
-- (one quoted word per argv element); the argv list itself stays the source of truth. The
-- Terminal object lives in lazyhub.state and is reused while the argv is unchanged.
local M = {}

local state = require('lazyhub.state')
local spec = require('lazyhub.adapters.terminal.spec')
local float = require('lazyhub.adapters.terminal.float')

local KEY = 'terminal.toggleterm'

local function escaped(argv)
  return table.concat(vim.tbl_map(vim.fn.shellescape, argv), ' ')
end

function M.toggle(s)
  local ok, mod = pcall(require, 'toggleterm.terminal')
  if not ok or type(mod) ~= 'table' or type(mod.Terminal) ~= 'table' then
    return float.toggle(s)
  end
  local cmd = escaped(s.cmd)
  local cur = state.get(KEY) or {}
  if cur.cmd ~= cmd or not cur.term then
    local d = spec.dims(s.size, vim.o.columns, vim.o.lines)
    cur = {
      cmd = cmd,
      term = mod.Terminal:new({
        cmd = cmd,
        dir = s.cwd,
        direction = 'float',
        hidden = true,
        float_opts = { border = s.border or 'rounded', width = d.width, height = d.height },
      }),
    }
    state.update(KEY, function()
      return cur
    end)
  end
  cur.term:toggle()
  return cur.term
end

return M
