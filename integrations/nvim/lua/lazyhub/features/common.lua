-- lazyhub.features.common — IMPERATIVE SHELL shared by the P6 picker/quickfix features.
--
-- fetch (IPC when the app is connected and the capability is present, else
-- `lazyhub <kind> --json` through lazyhub.cli) -> core transform -> adapter render.
-- No state of its own (lazyhub.state holds the one cached login). Every process is an argv
-- list; nothing here puts data into vim.cmd (D3.6, D3.7).
local M = {}

local ipc = require('lazyhub.ipc')
local cli = require('lazyhub.cli')
local state = require('lazyhub.state')
local config = require('lazyhub.core.config')
local branch_pr = require('lazyhub.core.branch_pr')
local items = require('lazyhub.core.items')
local sanitize = require('lazyhub.core.sanitize')
local protocol = require('lazyhub.core.protocol')

local WARN, INFO = vim.log.levels.WARN, vim.log.levels.INFO

function M.say(msg, level)
  require('lazyhub.adapters.notify').notify(msg, level or INFO)
end

local function host()
  return (state.get('config') or config.merge()).gh_host
end

--- Read sources: IPC method, the CLI argv tail (nil = no CLI equivalent), and whether a
--- legacy server (no capability list) is known to serve the method.
M.SOURCES = {
  prs = { method = 'prs-list' },
  queue = {
    method = 'review-queue',
    cli = function()
      return { 'queue', '--json' }
    end,
  },
  issues = { method = 'issues-list' },
  checks = { method = 'checks' },
  notifs = { method = 'notifications-list' },
  runs = { method = 'runs-list' },
  ['why-red'] = {
    method = 'why-red',
    cli = function(p)
      return { 'why-red', tostring(p.pr), '--json' }
    end,
  },
  claims = {
    method = 'claims',
    cli = function(p)
      return { 'claims', tostring(p.pr), '--json' }
    end,
  },
  comments = { method = 'review-comments', legacy_ok = true },
}

-- Transport failures that mean "no usable app here": fall back to the CLI when there is one.
local NO_APP = { unavailable = true, unsupported = true, repo_mismatch = true, disconnected = true }

--- True when the connected app advertises `method` (nil caps = legacy server).
function M.supports(status, method, legacy_ok)
  if not status or status.status ~= 'ready' then
    return false
  end
  if status.capabilities == nil then
    return legacy_ok == true
  end
  return status.capabilities[method] == true
end

local function from_cli(src, params, cb)
  if not src.cli then
    return cb(
      nil,
      { code = 'no_app', message = 'this needs a running lazyhub app for this repository (start :LazyHub)' }
    )
  end
  cli.json(src.cli(params), nil, cb)
end

--- fetch(kind, params, cb): cb(data, err). `data` is what core.items/core.qf decode.
function M.fetch(kind, params, cb)
  local src = M.SOURCES[kind]
  if not src then
    return cb(nil, { code = 'bad_params', message = 'unknown kind' })
  end
  ipc.connect(function(result)
    if result ~= 'ready' or not M.supports(ipc.status(), src.method, src.legacy_ok) then
      return from_cli(src, params, cb)
    end
    local msg = vim.tbl_extend('force', { type = src.method }, params or {})
    ipc.request(msg, function(resp, err)
      if err and NO_APP[err.code] then
        return from_cli(src, params, cb)
      end
      if err then
        return cb(nil, err)
      end
      if type(resp) ~= 'table' then
        return cb(nil, { code = 'internal', message = 'unexpected response' })
      end
      if resp.ok == false then
        if type(resp.error) == 'table' and resp.error.code == 'unknown_method' then
          return from_cli(src, params, cb)
        end
        return cb(nil, resp.error or { code = 'internal', message = 'request failed' })
      end
      cb(resp.ok == true and resp.data or resp)
    end)
  end)
end

--- Show an error cleanly: the server's writes_disabled message gets its own wording.
function M.report(err)
  err = type(err) == 'table' and err or {}
  if err.code == 'writes_disabled' then
    return M.say('writes are disabled in lazyhub; set [ipc].allow_writes = true in its config to enable them', WARN)
  end
  M.say(
    ('%s: %s'):format(sanitize.oneline(err.code or 'error', 40), sanitize.oneline(err.message or 'request failed', 200)),
    WARN
  )
end

-- ─── Pickers ─────────────────────────────────────────────────────────────────

function M.pick(title, kind, data, actions)
  local rows, meta = items.build(kind, data, { host = host() })
  if #rows == 0 then
    return M.say('nothing to show for ' .. title)
  end
  if meta.truncated then
    M.say(title .. ': showing the first page only; more exist')
  end
  require('lazyhub.adapters.picker').pick({
    title = title,
    items = rows,
    preview = function(it)
      return it.preview_lines
    end,
    actions = actions,
  })
end

--- Fetch then open a picker. `actions` may be a function(status) -> table (for capability gating).
function M.list(title, kind, params, actions)
  M.fetch(kind, params, function(data, err)
    if err then
      return M.report(err)
    end
    M.pick(title, kind, data, type(actions) == 'function' and actions(ipc.status()) or actions)
  end)
end

-- ─── Actions on a payload ────────────────────────────────────────────────────

local function pos_int(n)
  return type(n) == 'number' and n == math.floor(n) and n > 0 and n < 2 ^ 31
end

--- Navigate the running TUI to the PR/issue; with no app, start one on it.
function M.open_tui(it)
  local p = it.payload
  if not pos_int(p.number) then
    return M.say('nothing to open in lazyhub for this row', WARN)
  end
  local msg = p.kind == 'issue' and { type = 'navigate', issueNumber = p.number }
    or { type = 'navigate', view = 'diff', prNumber = p.number }
  ipc.request(msg, function(resp, err)
    if err or (type(resp) == 'table' and resp.ok == false) then
      require('lazyhub.commands').open(p.kind == 'issue' and {} or { pr = p.number })
    else
      M.say('opened #' .. p.number .. ' in lazyhub')
    end
  end)
end

function M.open_browser(it)
  local url = it.payload.url
  if not items.safe_url(url, host()) then
    return M.say('no safe https://' .. host() .. '/ URL for this row', WARN)
  end
  vim.ui.open(url)
end

function M.copy_url(it)
  local url = it.payload.url
  if not items.safe_url(url, host()) then
    return M.say('no safe https://' .. host() .. '/ URL for this row', WARN)
  end
  vim.fn.setreg('"', url)
  pcall(vim.fn.setreg, '+', url)
  M.say('copied ' .. url)
end

function M.checkout(it)
  local n = it.payload.number
  local gh = vim.fn.exepath('gh')
  if not pos_int(n) or it.payload.kind ~= 'pr' then
    return M.say('checkout needs a pull request', WARN)
  end
  if gh == '' then
    return M.say('gh not found on PATH', WARN)
  end
  cli.exec({ gh, 'pr', 'checkout', tostring(n) }, { timeout = 60000 }, function(res, err)
    if res and res.code == 0 then
      M.say('checked out PR #' .. n)
    else
      M.say('gh pr checkout failed' .. (err and (': ' .. tostring(err.message)) or ''), WARN)
    end
  end)
end

--- Standard actions per payload kind; Enter = default.
function M.actions_for(kind)
  local a = { default = M.open_browser, browser = M.open_browser, copy_url = M.copy_url }
  if kind == 'pr' then
    a.default = M.open_tui
    a.open_tui = M.open_tui
    a.checkout = M.checkout
  elseif kind == 'issue' then
    a.default = M.open_tui
    a.open_tui = M.open_tui
  end
  return a
end

-- ─── Write actions (client confirmation is UX only; the server is the gate, D3.1) ─────

--- Confirm through the input adapter, then run fn().
function M.confirm(prompt, fn)
  require('lazyhub.adapters.input').select({ 'Yes', 'Cancel' }, { prompt = prompt }, function(choice)
    if choice == 'Yes' then
      fn()
    end
  end)
end

--- Send a write request and report the server's answer.
function M.write(msg, done_text)
  if not protocol.write_allowed(ipc.status().write_methods, msg.type) then
    return M.report({ code = 'writes_disabled' })
  end
  ipc.request(msg, function(resp, err)
    if err then
      return M.report(err)
    end
    if type(resp) == 'table' and resp.ok == false then
      return M.report(resp.error)
    end
    M.say(done_text)
  end)
end

--- Ensure a handshake, then call cb(status).
function M.with_status(cb)
  ipc.connect(function()
    cb(ipc.status())
  end)
end

-- ─── Current-user login and PR resolution ────────────────────────────────────

--- The signed-in login (cached in state). `gh api user`; only exit status and the login are used.
function M.login(cb)
  local cached = state.get('gh_login')
  if cached then
    return cb(cached)
  end
  local gh = vim.fn.exepath('gh')
  if gh == '' then
    return cb(nil)
  end
  cli.exec({ gh, 'api', 'user', '--jq', '.login' }, { timeout = 15000 }, function(res)
    local login = res and res.code == 0 and vim.trim(res.stdout) or nil
    if login and items.valid_login(login) then
      state.update('gh_login', function()
        return login
      end)
      return cb(login)
    end
    cb(nil)
  end)
end

--- arg (PR number text, or nil for the current branch's PR) -> cb(number|nil).
function M.resolve_pr(arg, cb)
  local n = type(arg) == 'string' and tonumber(arg:match('^#?(%d+)$')) or nil
  if pos_int(n) then
    return cb(n)
  end
  if arg and arg ~= '' then
    M.say('usage: <pr number>', WARN)
    return cb(nil)
  end
  cli.exec({ 'git', 'rev-parse', '--abbrev-ref', 'HEAD' }, { cwd = vim.uv.cwd(), timeout = 5000 }, function(res)
    local branch = res and res.code == 0 and vim.trim(res.stdout) or ''
    if branch == '' or branch == 'HEAD' then
      M.say('not on a branch; pass a PR number', WARN)
      return cb(nil)
    end
    ipc.request({ type = 'pr-for-branch', branch = branch }, function(resp)
      local pr = resp and resp.prNumber
      if pos_int(pr) then
        return cb(pr)
      end
      local gh = vim.fn.exepath('gh')
      if gh == '' then
        M.say('no PR found for this branch', WARN)
        return cb(nil)
      end
      cli.exec(branch_pr.argv(gh, branch, 'number'), nil, function(r)
        local ok, parsed = pcall(vim.json.decode, r and r.code == 0 and r.stdout or '')
        local pick = ok and branch_pr.pick(parsed)
        local num = pick and pick.number
        if pos_int(num) then
          return cb(num)
        end
        M.say('no open PR for this branch; pass a PR number', WARN)
        cb(nil)
      end)
    end)
  end)
end

--- Register a user command (idempotent: force).
function M.command(name, handler, desc, complete)
  vim.api.nvim_create_user_command(name, function(o)
    handler(o.fargs)
  end, { nargs = '*', desc = desc, force = true, complete = complete and function()
    return complete
  end or nil })
end

return M
