-- lazyhub.features.review_ctx — IMPERATIVE SHELL helpers shared by the review features
-- (diff, comment, evidence, story, live) and review.lua. No state of its own (state.lua
-- holds it); every GitHub-sourced string is sanitised before it reaches a sink (D3.6).
local M = {}

local ipc = require('lazyhub.ipc')
local cli = require('lazyhub.cli')
local state = require('lazyhub.state')
local config = require('lazyhub.core.config')
local sanitize = require('lazyhub.core.sanitize')
local view = require('lazyhub.core.reviewview')
local protocol = require('lazyhub.core.protocol')

local WARN, INFO, ERROR = vim.log.levels.WARN, vim.log.levels.INFO, vim.log.levels.ERROR
M.WARN, M.INFO, M.ERROR = WARN, INFO, ERROR

function M.cfg()
  return state.get('config') or config.merge()
end

--- One sanitised, single-line notification.
function M.say(msg, level)
  require('lazyhub.adapters.notify').notify(msg, level or INFO)
end

--- Report a classified error.
function M.fail(e, what)
  M.say(view.error_text(e, what), (e.code == 'writes_disabled' or e.code == 'rate_limited') and WARN or ERROR)
end

--- Send `type_` and hand back its `data` (new methods) or the whole frame (`opts.raw`, legacy
--- methods). cb(payload | nil, err | nil) where err = { code, message }, always scheduled.
function M.call(type_, params, cb, opts)
  opts = opts or {}
  local caps = ipc.status().capabilities
  if caps ~= nil and caps[type_] ~= true then
    return vim.schedule(function()
      cb(nil, { code = 'unknown_method', message = type_ })
    end)
  end
  if protocol.is_write(type_) and not protocol.write_allowed(ipc.status().write_methods, type_) then
    return vim.schedule(function()
      cb(nil, { code = 'writes_disabled', message = type_ })
    end)
  end
  local msg = vim.tbl_extend('force', {}, params or {}, { type = type_ })
  ipc.request(msg, function(resp, err)
    local e = view.classify(resp, err)
    if e then
      return cb(nil, e)
    end
    if opts.raw then
      return cb(resp)
    end
    if resp.data == nil then
      return cb(nil, { code = 'internal', message = 'response has no data' })
    end
    cb(resp.data)
  end, opts.request)
end

local function git_branch(cb)
  cli.exec({ 'git', 'rev-parse', '--abbrev-ref', 'HEAD' }, { cwd = vim.uv.cwd(), timeout = 5000 }, function(res)
    local branch = res and res.code == 0 and res.stdout:gsub('%s+$', '') or nil
    if branch and branch ~= '' and branch ~= 'HEAD' and #branch < 250 then
      return cb(branch)
    end
    cb(nil)
  end)
end

local NEEDS_APP = 'this needs lazyhub running for this repository: run :LazyHub first, then try again'

--- Resolve the PR to work on: an explicit number, the PR open in the app, then the PR of the
--- current branch. cb(pr | nil, message | nil).
function M.resolve_pr(arg, cb)
  if arg ~= nil and arg ~= '' then
    local n = tonumber(arg)
    if not view.pos_int(n) then
      return cb(nil, 'PR must be a positive number')
    end
    -- Touch the app first so the connection (and with it the repo root) is established.
    return ipc.request({ type = 'state' }, function(resp, err)
      if not resp then
        return cb(nil, err and err.code == 'incompatible' and err.message or NEEDS_APP)
      end
      cb(n)
    end)
  end
  ipc.request({ type = 'state' }, function(resp, err)
    if not resp then
      -- Reviewing from the buffer goes through the running app; say so instead of blaming the PR.
      return cb(nil, err and err.code == 'incompatible' and err.message or NEEDS_APP)
    end
    local s = resp.state
    if s and view.pos_int(s.prNumber) then
      return cb(s.prNumber)
    end
    git_branch(function(branch)
      if not branch then
        return cb(nil, 'no PR given and the branch could not be determined')
      end
      ipc.request({ type = 'pr-for-branch', branch = branch }, function(r)
        if r and view.pos_int(r.prNumber) then
          return cb(r.prNumber)
        end
        cb(nil, 'no open PR for the current branch (pass a PR number)')
      end)
    end)
  end)
end

--- The repo the app runs in: cb({ host, owner, name } | nil).
function M.repo_info(cb)
  ipc.request({ type = 'state' }, function(resp)
    local slug = resp and resp.state and resp.state.repo
    if type(slug) ~= 'string' then
      return cb(nil)
    end
    local owner, name = slug:match('^([%w%-]+)/([%w%-%._]+)$')
    if not owner then
      return cb(nil)
    end
    cb({ host = M.cfg().gh_host or 'github.com', owner = owner, name = name })
  end)
end

--- Review threads of a PR (legacy `review-comments`): cb(comments | nil, err | nil).
function M.threads(pr, cb)
  M.call('review-comments', { prNumber = pr }, function(resp, err)
    if not resp then
      return cb(nil, err)
    end
    cb(type(resp.comments) == 'table' and resp.comments or {}, nil, resp.truncated == true)
  end, { raw = true })
end

--- Realpath of the app's repo root, or nil when no verified instance is attached.
function M.repo_root()
  local root = ipc.status().repo_root
  if type(root) ~= 'string' or root == '' then
    return nil
  end
  return vim.uv.fs_realpath(root)
end

--- A throwaway read-only buffer: nofile, no swap, NO MODELINES (set before the text goes in,
--- D3.6). Returns the buffer number.
function M.scratch(name, lines, ft)
  local buf = vim.api.nvim_create_buf(false, true)
  vim.bo[buf].buftype = 'nofile'
  vim.bo[buf].bufhidden = 'wipe'
  vim.bo[buf].swapfile = false
  vim.bo[buf].modeline = false
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.bo[buf].modifiable = false
  if ft then
    vim.bo[buf].filetype = ft
  end
  if name then
    if not pcall(vim.api.nvim_buf_set_name, buf, name) then
      pcall(vim.api.nvim_buf_set_name, buf, ('%s#%d'):format(name, buf))
    end
  end
  return buf
end

--- Editable scratch float. `on_done(lines)` runs on :write / <C-s>; q or <Esc> in normal mode cancels.
function M.edit_text(title, initial, on_done)
  local buf = vim.api.nvim_create_buf(false, true)
  vim.bo[buf].buftype = 'acwrite'
  vim.bo[buf].bufhidden = 'wipe'
  vim.bo[buf].swapfile = false
  vim.bo[buf].modeline = false
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, initial)
  pcall(vim.api.nvim_buf_set_name, buf, ('lazyhub://edit/%d'):format(buf))
  vim.bo[buf].filetype = 'markdown'
  local ui = vim.api.nvim_list_uis()[1] or { width = 80, height = 24 }
  local width = math.min(80, math.max(ui.width - 4, 20))
  local height = math.min(14, math.max(ui.height - 6, 4))
  local win = vim.api.nvim_open_win(buf, true, {
    relative = 'editor',
    row = math.floor((ui.height - height) / 2),
    col = math.floor((ui.width - width) / 2),
    width = width,
    height = height,
    style = 'minimal',
    border = 'rounded',
    title = ' ' .. sanitize.oneline(title, 60) .. '  (:w or <C-s> to save, q to cancel) ',
    title_pos = 'center',
  })
  local function close()
    if vim.api.nvim_win_is_valid(win) then
      vim.api.nvim_win_close(win, true)
    end
  end
  local function save()
    local lines = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
    close()
    on_done(lines)
  end
  vim.api.nvim_create_autocmd('BufWriteCmd', { buffer = buf, callback = save })
  local o = { buffer = buf, nowait = true, silent = true }
  vim.keymap.set({ 'n', 'i' }, '<C-s>', save, o)
  vim.keymap.set('n', 'q', close, o)
  vim.keymap.set('n', '<Esc>', close, o)
  return buf, win
end

--- Run fn(item, done) over `items`, `limit` at a time; final(results) when all finished.
--- Results keep the input order; `done(value)` stores one.
function M.map_async(items, limit, fn, final)
  local results, next_i, running, finished = {}, 1, 0, 0
  local total = #items
  if total == 0 then
    return vim.schedule(function()
      final(results)
    end)
  end
  local pump
  local function launch(i)
    running = running + 1
    local called = false
    fn(items[i], function(value)
      if called then
        return
      end
      called = true
      results[i] = value
      running, finished = running - 1, finished + 1
      if finished == total then
        final(results)
      else
        pump()
      end
    end)
  end
  pump = function()
    while running < limit and next_i <= total do
      local i = next_i
      next_i = i + 1
      launch(i)
    end
  end
  pump()
end

--- Shared patch cache (state.lua key `patches`): "<pr>:<path>" -> { parsed, map, file }.
function M.cache_get(pr, path)
  local c = state.get('patches') or {}
  return c[('%d:%s'):format(pr, path)]
end

function M.cache_put(pr, path, entry)
  state.update('patches', function(old)
    local out = {}
    local n = 0
    for k, v in pairs(old or {}) do
      n = n + 1
      out[k] = v
    end
    if n >= 60 then
      out = {}
    end
    out[('%d:%s'):format(pr, path)] = entry
    return out
  end)
end

function M.cache_clear()
  state.update('patches', function()
    return {}
  end)
end

return M
