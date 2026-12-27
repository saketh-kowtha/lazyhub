local eq = MiniTest.expect.equality
local check = require('check_core')
local env = require('lazyhub_test_env')

local T = MiniTest.new_set()

T['the real core directory is pure'] = function()
  eq(check.run(env.root .. '/lua/lazyhub/core'), 0)
end

T['detects side effects'] = function()
  local bad = {
    'local x = vim.api.nvim_get_current_buf()',
    'vim.fn.system("ls")',
    'local u = vim.uv.new_timer()',
    'vim.system({ "x" })',
    'io.open("f")',
    'os.execute("x")',
    'vim.cmd("edit x")',
    'print("x")',
    'local ipc = vim.loop.new_pipe()',
    'vim.notify("x")',
  }
  for _, src in ipairs(bad) do
    eq(#check.check(src) > 0, true)
  end
end

T['detects non-core requires'] = function()
  eq(#check.check("local ipc = require('lazyhub.ipc')") > 0, true)
  eq(#check.check('local s = require("lazyhub.state")') > 0, true)
  eq(#check.check("local x = require('lazyhub.adapters.notify')") > 0, true)
  eq(#check.check("local c = require('lazyhub.core.config')"), 0)
end

T['allows pure vim helpers and ignores comments and strings'] = function()
  local ok = {
    'local j = vim.json.encode({})',
    'local t = vim.tbl_extend("force", {}, {})',
    'local d = vim.deepcopy(x)',
    '-- vim.api is mentioned in a comment',
    'local s = "vim.fn.system and io.open in a string"',
    '--[[ vim.uv\nblock comment ]] local y = 1',
    'local audio = radio.x', -- `io.` inside an identifier is not io.
  }
  for _, src in ipairs(ok) do
    eq(check.check(src), {})
  end
end

return T
