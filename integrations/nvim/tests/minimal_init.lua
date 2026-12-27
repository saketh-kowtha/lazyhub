-- Test bootstrap (D3.11, D6): a throwaway HOME / XDG tree and stub executables, so no test
-- can touch the real ~/.config/lazyhub, ~/.lazyhub-socket, gh, git or a browser.
local root = vim.fn.fnamemodify(debug.getinfo(1, 'S').source:sub(2), ':p:h:h')
local tmp = vim.fn.resolve(vim.fn.tempname())
vim.fn.mkdir(tmp, 'p', tonumber('700', 8))

local function env(name, sub)
  vim.fn.mkdir(tmp .. '/' .. sub, 'p', tonumber('700', 8))
  vim.env[name] = tmp .. '/' .. sub
end
env('HOME', 'home')
env('XDG_CONFIG_HOME', 'xdg/config')
env('XDG_DATA_HOME', 'xdg/data')
env('XDG_STATE_HOME', 'xdg/state')
env('XDG_CACHE_HOME', 'xdg/cache')
env('XDG_RUNTIME_DIR', 'r')
vim.env.LAZYHUB_SOCKET = nil
vim.env.GH_HOST = nil

-- Stub executables first on PATH; /usr/bin:/bin only for coreutils such as env.
local bin = tmp .. '/bin'
vim.fn.mkdir(bin, 'p', tonumber('700', 8))
for _, name in ipairs({ 'gh', 'git', 'open', 'xdg-open', 'pbcopy', 'npx' }) do
  local f = assert(io.open(bin .. '/' .. name, 'w'))
  f:write('#!/bin/sh\nexit 0\n')
  f:close()
  vim.uv.fs_chmod(bin .. '/' .. name, tonumber('755', 8))
end
vim.env.PATH = bin .. ':/usr/bin:/bin'

package.path = root .. '/tests/?.lua;' .. root .. '/scripts/?.lua;' .. package.path
vim.opt.rtp:prepend(root)
vim.opt.rtp:prepend(vim.env.MINI_PATH or (root .. '/.deps/mini.nvim'))
vim.opt.swapfile = false

package.loaded['lazyhub_test_env'] = { tmp = tmp, bin = bin, root = root }
require('mini.test').setup()
