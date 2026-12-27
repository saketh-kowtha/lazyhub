-- lazyhub.cli — IMPERATIVE SHELL. Finds the lazyhub binary and runs it with vim.system.
--
-- D3.7: argv LISTS only (a string command is a bug), binary resolved with exepath,
-- the npx fallback is opt-in and pinned to an exact version. Nothing here goes through a shell.
local M = {}

local state = require('lazyhub.state')
local config = require('lazyhub.core.config')

local function cfg()
  return state.get('config') or config.merge()
end

--- The plugin's own version: the monorepo package.json two levels above integrations/nvim.
--- nil when the plugin was installed without the monorepo (then npx needs opts.npx_version).
function M.plugin_version()
  local src = debug.getinfo(1, 'S').source:gsub('^@', '')
  local root = vim.fs.dirname(vim.fs.dirname(vim.fs.dirname(vim.fs.dirname(vim.fs.dirname(src)))))
  local f = root and io.open(root .. '/package.json', 'r')
  if not f then
    return nil
  end
  local data = f:read(65536)
  f:close()
  local ok, pkg = pcall(vim.json.decode, data or '')
  if ok and type(pkg) == 'table' and pkg.name == 'lazyhub' and type(pkg.version) == 'string' then
    return pkg.version
  end
  return nil
end

--- Decide the argv prefix. Data in, data out: facts are gathered by `resolve`.
--- facts = { cmd_path = exepath of opts.cmd[1] or '', path_bin = exepath('lazyhub') or '',
---           npx = exepath('npx') or '', plugin_version = str|nil }
--- Order: explicit opts.cmd, then PATH, then (opt-in) pinned npx.
--- Returns { argv, source, path } or nil, reason ('not_found' | 'npx_unpinned').
function M.plan(opts, facts)
  if opts.cmd then
    if facts.cmd_path ~= '' then
      local argv = { facts.cmd_path }
      for i = 2, #opts.cmd do
        argv[#argv + 1] = opts.cmd[i]
      end
      return { argv = argv, source = 'opts', path = facts.cmd_path }
    end
    return nil, 'not_found'
  end
  if facts.path_bin ~= '' then
    return { argv = { facts.path_bin }, source = 'path', path = facts.path_bin }
  end
  if opts.allow_npx and facts.npx ~= '' then
    local version = opts.npx_version or facts.plugin_version
    if not version then
      return nil, 'npx_unpinned'
    end
    return { argv = { facts.npx, '--yes', 'lazyhub@' .. version }, source = 'npx', path = facts.npx }
  end
  return nil, 'not_found'
end

function M.resolve()
  local opts = cfg()
  local facts = {
    cmd_path = opts.cmd and vim.fn.exepath(opts.cmd[1]) or '',
    path_bin = vim.fn.exepath('lazyhub'),
    npx = opts.allow_npx and vim.fn.exepath('npx') or '',
    plugin_version = opts.allow_npx and M.plugin_version() or nil,
  }
  return M.plan(opts, facts)
end

--- Argv for a lazyhub invocation: resolved prefix + `args` (a list of strings).
--- Optional `env` (name -> value) is applied through `env(1)`, never through a shell.
function M.argv(args, env)
  local plan, reason = M.resolve()
  if not plan then
    return nil, reason
  end
  local argv = {}
  local names = {}
  for k in pairs(env or {}) do
    names[#names + 1] = k
  end
  table.sort(names)
  if #names > 0 then
    argv[1] = 'env'
    for _, k in ipairs(names) do
      if k:match('^[A-Z_][A-Z0-9_]*$') then
        argv[#argv + 1] = k .. '=' .. tostring(env[k])
      end
    end
  end
  vim.list_extend(argv, plan.argv)
  vim.list_extend(argv, args or {})
  return argv, plan
end

local function valid_args(args)
  if type(args) ~= 'table' then
    return false
  end
  for _, a in ipairs(args) do
    if type(a) ~= 'string' or a:find('%z') then
      return false
    end
  end
  return true
end

--- Run an argv list asynchronously. cb(result|nil, err|nil); cb always runs scheduled.
--- result = { code, stdout, stderr }. The full command must be a list.
function M.exec(argv, opts, cb)
  opts = opts or {}
  if not valid_args(argv) or #argv == 0 then
    vim.schedule(function()
      cb(nil, { code = 'bad_params', message = 'argv must be a list of strings' })
    end)
    return
  end
  local ok, err = pcall(
    vim.system,
    argv,
    {
      text = true,
      cwd = opts.cwd,
      timeout = opts.timeout or 15000,
      stdin = false,
    },
    vim.schedule_wrap(function(res)
      cb({ code = res.code, stdout = res.stdout or '', stderr = res.stderr or '' })
    end)
  )
  if not ok then
    vim.schedule(function()
      cb(nil, { code = 'spawn_failed', message = tostring(err):sub(1, 200) })
    end)
  end
end

--- Run lazyhub with `args` and decode its stdout as JSON (the `--json` fallback).
function M.json(args, opts, cb)
  local argv, plan = M.argv(args)
  if not argv then
    vim.schedule(function()
      cb(nil, { code = 'not_found', message = 'lazyhub binary not found (' .. tostring(plan) .. ')' })
    end)
    return
  end
  M.exec(argv, opts, function(res, err)
    if not res then
      return cb(nil, err)
    end
    if res.code ~= 0 then
      return cb(nil, { code = 'upstream', message = 'lazyhub exited with ' .. tostring(res.code) })
    end
    local ok, data = pcall(vim.json.decode, res.stdout)
    if not ok then
      return cb(nil, { code = 'internal', message = 'lazyhub returned invalid JSON' })
    end
    cb(data)
  end)
end

--- Blocking version probe for :checkhealth only (3 s cap).
function M.version()
  local argv = M.argv({ '--version' })
  if not argv then
    return nil
  end
  local ok, res = pcall(function()
    return vim.system(argv, { text = true, timeout = 3000 }):wait()
  end)
  if not ok or res.code ~= 0 then
    return nil
  end
  return (res.stdout or ''):match('%d+%.%d+%.%d+[%w%.%-]*')
end

return M
