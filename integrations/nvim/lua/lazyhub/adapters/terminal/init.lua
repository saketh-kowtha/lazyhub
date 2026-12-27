-- lazyhub.adapters.terminal — terminal dispatch (D4). `toggle(spec)` shows or hides the same
-- terminal instance every time. detect() is PURE and takes the table of available backends;
-- probe() is the shell that finds them. Preference: snacks, then toggleterm, then float,
-- which always works (built-in nvim_open_win + jobstart with an argv list).
local M = {}

local spec = require('lazyhub.adapters.terminal.spec')

local PREFERENCE = { 'snacks', 'toggleterm' }

--- PURE. Pick the first available backend in preference order; `float` is the fallback.
--- @param available table<string, boolean>  e.g. { snacks = true, toggleterm = false }
--- @param preferred? string  honoured only when installed (`float` always is)
--- @return string  'snacks' | 'toggleterm' | 'float'
function M.detect(available, preferred)
  available = available or {}
  if preferred == 'float' then
    return 'float'
  end
  if preferred and available[preferred] == true then
    return preferred
  end
  for _, name in ipairs(PREFERENCE) do
    if available[name] == true then
      return name
    end
  end
  return 'float'
end

--- Shell. Which optional backends can be required right now.
--- @return table<string, boolean>
function M.probe()
  return {
    snacks = pcall(require, 'snacks'),
    toggleterm = pcall(require, 'toggleterm.terminal'),
  }
end

--- Show or hide the terminal described by `s` = {cmd=argv, cwd?, size?, border?, close_key?}.
--- @return any|nil handle  backend window/terminal handle (nil when hidden)
--- @return string? err     validation or start error
function M.toggle(s)
  local ok, err = spec.validate(s)
  if not ok then
    return nil, err
  end
  local cfg = require('lazyhub.state').get('config') or {}
  local name = M.detect(M.probe(), cfg.terminal ~= 'auto' and cfg.terminal or nil)
  local adapter = require('lazyhub.adapters.terminal.' .. name)
  return adapter.toggle(s)
end

return M
