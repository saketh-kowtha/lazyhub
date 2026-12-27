-- lazyhub.nvim — plugin entry point.
-- Registers the commands only (no setup, no I/O). Commands run setup() with defaults on
-- first use, so the plugin works even if the user never calls setup().
-- Under lazy.nvim this file is not sourced (the plugin lives in a subdirectory of the
-- monorepo and the spec appends it to the rtp); setup() registers the same commands.
if vim.g.loaded_lazyhub then
  return
end
if vim.fn.has('nvim-0.10') == 0 then
  vim.notify('[lazyhub] requires Neovim 0.10 or newer', vim.log.levels.WARN)
  return
end
vim.g.loaded_lazyhub = true

require('lazyhub').register_commands()
