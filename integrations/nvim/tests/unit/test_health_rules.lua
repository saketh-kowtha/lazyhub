local eq = MiniTest.expect.equality
local h = require('lazyhub.core.health_rules')

local T = MiniTest.new_set()

local function levels(lines)
  local out = {}
  for _, l in ipairs(lines) do
    out[#out + 1] = l.level
  end
  return out
end

local function find(lines, needle)
  for _, l in ipairs(lines) do
    if l.msg:find(needle, 1, true) then
      return l
    end
  end
end

local HEALTHY = {
  nvim = { ok = true, version = '0.11.6' },
  cmd = { found = true, source = 'path', path = '/usr/bin/lazyhub', version = '27.0.0' },
  gh = { found = true, authed = true, host = 'github.com' },
  socket = { candidates = 1, valid = 1, rejected = {}, reachable = true, status = 'ready', matched = 'single' },
  protocol = { ok = true, level = 'ok', minor = 2, version = '27.0.0', writes = false },
  backends = { picker = 'select', terminal = 'float', whichkey = false },
}

T['healthy facts produce no warn or error'] = function()
  for _, l in ipairs(h.evaluate(HEALTHY)) do
    eq(l.level == 'warn' or l.level == 'error', false)
  end
end

T['old neovim is an error'] = function()
  local f = vim.deepcopy(HEALTHY)
  f.nvim = { ok = false, version = '0.9.5' }
  eq(h.evaluate(f)[1].level, 'error')
end

T['missing binary: error with the install command'] = function()
  local f = vim.deepcopy(HEALTHY)
  f.cmd = { found = false }
  local l = find(h.evaluate(f), 'binary not found')
  eq(l.level, 'error')
  eq(l.advice[1]:find('npm install -g lazyhub', 1, true) ~= nil, true)
end

T['npx without a pinned version is a warning, not a run'] = function()
  local f = vim.deepcopy(HEALTHY)
  f.cmd = { found = false, npx_blocked = true }
  eq(find(h.evaluate(f), 'pinned').level, 'warn')
end

T['gh states: missing, unauthenticated, authenticated'] = function()
  local f = vim.deepcopy(HEALTHY)
  f.gh = { found = false, host = 'github.com' }
  eq(find(h.evaluate(f), 'gh CLI not found').level, 'warn')
  f.gh = { found = true, authed = false, host = 'ghe.example.com' }
  local l = find(h.evaluate(f), 'not authenticated')
  eq(l.level, 'warn')
  eq(l.msg:find('ghe.example.com', 1, true) ~= nil, true)
end

T['rejected endpoints explain why and never leak contents'] = function()
  local f = vim.deepcopy(HEALTHY)
  f.socket = { candidates = 1, valid = 0, rejected = { { path = '/run/ipc-1.sock', reason = 'token_bad_mode' } } }
  local l = find(h.evaluate(f), 'ignored endpoint')
  eq(l.msg, 'ignored endpoint /run/ipc-1.sock: token file mode is not 0600')
end

T['no instance running is informational'] = function()
  local f = vim.deepcopy(HEALTHY)
  f.socket = { candidates = 0, valid = 0, rejected = {} }
  f.protocol = nil
  eq(find(h.evaluate(f), 'no running lazyhub instance').level, 'info')
end

T['non-matching instance warns that writes are blocked'] = function()
  local f = vim.deepcopy(HEALTHY)
  f.socket.matched = 'none'
  eq(find(h.evaluate(f), 'for the repo containing the current directory').level, 'warn')
end

T['protocol: major mismatch is an error, legacy a warning'] = function()
  local f = vim.deepcopy(HEALTHY)
  f.protocol = { ok = false, level = 'major', msg = 'upgrade the lazyhub app' }
  eq(find(h.evaluate(f), 'upgrade the lazyhub app').level, 'error')
  f.protocol = { ok = true, legacy = true, level = 'legacy' }
  eq(find(h.evaluate(f), 'older than the handshake').level, 'warn')
end

T['writes flag is reported both ways'] = function()
  local f = vim.deepcopy(HEALTHY)
  eq(find(h.evaluate(f), 'writes are disabled') ~= nil, true)
  f.protocol.writes = true
  eq(find(h.evaluate(f), 'writes are enabled') ~= nil, true)
end

T['empty facts do not crash'] = function()
  eq(type(levels(h.evaluate({}))), 'table')
  eq(type(levels(h.evaluate(nil))), 'table')
end

return T
