-- lazyhub.adapters.whichkey — names the <leader>gh group "lazyhub" when which-key is
-- installed. Uses the v3 add() API and falls back to v2 register(). Does nothing otherwise
-- and never raises.
local M = {}

local LHS = '<leader>gh'
local TITLE = 'lazyhub'

--- @return boolean registered
function M.register()
  local ok, wk = pcall(require, 'which-key')
  if not ok or type(wk) ~= 'table' then
    return false
  end
  if type(wk.add) == 'function' then
    return (pcall(wk.add, { { LHS, group = TITLE } }))
  end
  if type(wk.register) == 'function' then
    return (pcall(wk.register, { [LHS] = { name = TITLE } }))
  end
  return false
end

return M
