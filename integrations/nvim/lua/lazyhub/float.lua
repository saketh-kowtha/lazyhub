-- lazyhub.float — floating terminal entry point, kept for existing callers.
-- The window is now owned by lazyhub.adapters.terminal (snacks, toggleterm or the built-in
-- float). This module only maps the legacy config onto a terminal spec.
--
-- open_float(argv) takes an argv LIST (never a shell string).

local M = {}

-- Reference to the parent config; set by init.lua after setup().
M._config = nil

--- Show or hide the lazyhub terminal running `argv` (a list) in `cwd`. Returns the window or nil.
--- @param argv string[]
--- @param cwd string|nil the repository to run in (nil: Neovim's working directory)
--- @return integer|nil win
function M.open_float(argv, cwd)
  local cfg = M._config or {
    width = 0.9,
    height = 0.9,
    border = 'rounded',
    close_key = '<C-q>',
  }
  require('lazyhub.adapters.highlights').setup()
  require('lazyhub.adapters.whichkey').register()

  local win, err = require('lazyhub.adapters.terminal').toggle({
    cmd = argv,
    cwd = cwd,
    size = { width = cfg.width, height = cfg.height },
    border = cfg.border,
    close_key = cfg.close_key,
  })
  if err then
    require('lazyhub.adapters.notify').notify('could not open the terminal: ' .. err, vim.log.levels.WARN)
  end
  return win
end

return M
