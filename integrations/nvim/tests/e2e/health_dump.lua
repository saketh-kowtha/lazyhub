-- Distro smoke helper (#716, D6): run :checkhealth lazyhub and write the report to $SMOKE_OUT. Run as
-- `nvim --headless "+luafile health_dump.lua"` inside a distro config. The plugin is NOT loaded first: the
-- spec lazy-loads it, and :checkhealth lazyhub must work before the first command does (the spec's `init`
-- puts integrations/nvim on the runtimepath at startup).
local out = assert(vim.env.SMOKE_OUT, 'SMOKE_OUT not set')

vim.cmd('checkhealth lazyhub')
local function lines()
  return vim.api.nvim_buf_get_lines(0, 0, -1, false)
end
-- Newer Neovim renders checkhealth asynchronously: wait for the finished report.
vim.wait(30000, function()
  local text = table.concat(lines(), '\n')
  return text:find('lazyhub', 1, true) ~= nil and text:find('Running healthchecks', 1, true) == nil
end, 50)
local report = lines()
if table.concat(report, '\n'):find('No healthcheck found', 1, true) then
  report[#report + 1] = 'ERROR: :checkhealth lazyhub found no health check before the plugin loaded'
end
vim.fn.writefile(report, out)
vim.cmd('qa!')
