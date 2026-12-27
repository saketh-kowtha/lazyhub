-- Shared test helpers (loaded with require('helpers') from the tests dir).
local H = {}

local env = require('lazyhub_test_env')
H.tmp = env.tmp
H.root = env.root

--- Drop every lazyhub module and its state so each case starts clean.
function H.reset()
  pcall(function()
    require('lazyhub.ipc').close()
  end)
  for name in pairs(package.loaded) do
    if name:match('^lazyhub%.') or name == 'lazyhub' then
      package.loaded[name] = nil
    end
  end
end

--- Fresh directory under the test tmp tree.
function H.mkdir(name)
  H.counter = (H.counter or 0) + 1
  local dir = H.tmp .. '/' .. name .. H.counter
  vim.fn.mkdir(dir, 'p', tonumber('700', 8))
  return dir
end

function H.write(path, content, mode)
  local f = assert(io.open(path, 'w'))
  f:write(content)
  f:close()
  vim.uv.fs_chmod(path, mode or tonumber('600', 8))
end

--- Guard (D3.11): the environment must be the throwaway one.
function H.assert_sandbox()
  assert(vim.env.HOME:sub(1, #H.tmp) == H.tmp, 'HOME escaped the test sandbox')
end

return H
