-- Distro smoke helper (#716, D6): load the lazyhub plugin through lazy.nvim, run :checkhealth lazyhub and
-- write the report to $SMOKE_OUT. Run as `nvim --headless "+luafile health_dump.lua"` inside a distro config.
local out = assert(vim.env.SMOKE_OUT, 'SMOKE_OUT not set')

local loaded, err = pcall(function()
  require('lazy').load({ plugins = { 'lazyhub' } })
end)
if not loaded then
  vim.fn.writefile({ 'ERROR: lazy.nvim could not load the lazyhub spec: ' .. tostring(err) }, out)
  vim.cmd('cquit 1')
end

vim.cmd('checkhealth lazyhub')
local function lines()
  return vim.api.nvim_buf_get_lines(0, 0, -1, false)
end
-- Newer Neovim renders checkhealth asynchronously: wait for the finished report.
vim.wait(30000, function()
  local text = table.concat(lines(), '\n')
  return text:find('lazyhub', 1, true) ~= nil and text:find('Running healthchecks', 1, true) == nil
end, 50)
vim.fn.writefile(lines(), out)
vim.cmd('qa!')
