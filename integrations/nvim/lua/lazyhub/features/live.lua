-- lazyhub.features.live — live updates from the app's pushed events (review-comment-added,
-- review-thread-resolved, pr-state-changed), plus C6: open a file the app asks for in the
-- parent (non-terminal) window.
--
-- Consumers register with attach(key, { pr, bufs?, refresh }). Events are debounced into one
-- refresh per consumer. A consumer that tracks buffers is dropped when they are all hidden or
-- wiped; one without buffers (the review overlay) stays until detach(key). All state lives in
-- state.lua (key `live`); the ipc listener is installed once.
local M = {}

local ipc = require('lazyhub.ipc')
local state = require('lazyhub.state')
local ctx = require('lazyhub.features.review_ctx')
local view = require('lazyhub.core.reviewview')
local safety = require('lazyhub.core.safety')

M.DEBOUNCE_MS = 300

local function get()
  return state.get('live') or { consumers = {}, pending = {} }
end

local function set(patch)
  state.update('live', function(old)
    return vim.tbl_extend('force', old or { consumers = {}, pending = {} }, patch)
  end)
end

local function run_refresh(key)
  local c = get().consumers[key]
  if c then
    local ok, err = pcall(c.refresh, c.pr)
    if not ok then
      ctx.say('live refresh failed: ' .. tostring(err), ctx.WARN)
    end
  end
end

local function flush()
  local pending = get().pending
  set({ pending = {} })
  for key in pairs(pending) do
    run_refresh(key)
  end
end

local function debounce()
  local s = get()
  if s.timer then
    s.timer:stop()
    return s.timer:start(M.DEBOUNCE_MS, 0, vim.schedule_wrap(flush))
  end
  local timer = vim.uv.new_timer()
  set({ timer = timer })
  timer:start(M.DEBOUNCE_MS, 0, vim.schedule_wrap(flush))
end

--- A window that hosts normal buffers, not the lazyhub terminal or a float.
local function parent_window()
  local function usable(win)
    if not win or win == 0 or not vim.api.nvim_win_is_valid(win) then
      return false
    end
    if vim.api.nvim_win_get_config(win).relative ~= '' then
      return false
    end
    return vim.bo[vim.api.nvim_win_get_buf(win)].buftype ~= 'terminal'
  end
  local prev = vim.fn.win_getid(vim.fn.winnr('#'))
  if usable(prev) then
    return prev
  end
  for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
    if usable(win) then
      return win
    end
  end
  vim.cmd('topleft split')
  return vim.api.nvim_get_current_win()
end

--- C6 + D3.5: open a file the app asked for, in the parent window. Only a path inside the repo
--- root is opened, after symlinks are resolved; anything else is refused with a message. The
--- buffer is attached with bufadd + nvim_win_set_buf, never through `:edit <data>`.
--- Returns true, or false + reason.
function M.open_in_parent(file, line)
  local req = view.open_request({ file = file, line = line })
  if not req then
    ctx.say('refused to open a file: bad request', ctx.WARN)
    return false, 'bad_request'
  end
  local root = ctx.repo_root()
  if not root then
    ctx.say('refused to open a file: no verified lazyhub repository', ctx.WARN)
    return false, 'no_repo_root'
  end
  local cand, why = safety.open_plan(root, req.file)
  local real = cand and vim.uv.fs_realpath(cand) or nil
  local ok, vwhy = safety.verify_open(root, real)
  local st = ok and vim.uv.fs_stat(real) or nil
  if not cand or not ok or not st or st.type ~= 'file' then
    local reason = why or vwhy or 'not_a_file'
    ctx.say(('refused to open a file outside the repository (%s)'):format(reason), ctx.WARN)
    return false, reason
  end
  local win = parent_window()
  local buf = vim.fn.bufadd(real)
  vim.fn.bufload(buf)
  vim.api.nvim_win_set_buf(win, buf)
  vim.api.nvim_set_current_win(win)
  pcall(vim.api.nvim_win_set_cursor, win, { safety.clamp_line(req.line, vim.api.nvim_buf_line_count(buf)), 0 })
  return true
end

--- The ipc listener body (exposed for tests).
function M.on_frame(frame)
  if type(frame) == 'table' and frame.type == 'event' and frame.event == 'open-file' then
    local data = type(frame.data) == 'table' and frame.data or {}
    return M.open_in_parent(data.file, data.line)
  end
  for key, c in pairs(get().consumers) do
    if view.event_action(frame, c.pr) == 'refresh' then
      set({ pending = vim.tbl_extend('force', get().pending, { [key] = true }) })
      debounce()
    end
  end
end

local function ensure_listener()
  if get().listening then
    return
  end
  set({ listening = true })
  ipc.subscribe(function(frame)
    vim.schedule(function()
      M.on_frame(frame)
    end)
  end)
  for _, name in ipairs(view.LIVE_EVENTS) do
    ipc.request({ type = 'subscribe', event = name }, function() end)
  end
end

local function stop_timer_if_idle()
  local s = get()
  if next(s.consumers) == nil and s.timer then
    s.timer:stop()
    if not s.timer:is_closing() then
      s.timer:close()
    end
    set({ timer = false, pending = {} })
  end
end

function M.detach(key)
  local consumers = vim.tbl_extend('force', {}, get().consumers)
  consumers[key] = nil
  local pending = vim.tbl_extend('force', {}, get().pending)
  pending[key] = nil
  set({ consumers = consumers, pending = pending })
  stop_timer_if_idle()
end

--- Register a consumer. spec = { pr, bufs = {bufnr...}?, refresh = function(pr) }.
function M.attach(key, spec)
  ensure_listener()
  local consumers = vim.tbl_extend('force', {}, get().consumers)
  consumers[key] = { pr = spec.pr, bufs = spec.bufs, refresh = spec.refresh }
  set({ consumers = consumers })
  if spec.bufs then
    local group = vim.api.nvim_create_augroup('lazyhub_live_' .. (key:gsub('[^%w]', '_')), { clear = true })
    vim.api.nvim_create_autocmd({ 'BufHidden', 'BufWipeout', 'BufDelete' }, {
      group = group,
      callback = function(ev)
        local c = get().consumers[key]
        if not c then
          return true
        end
        local left = {}
        for _, b in ipairs(c.bufs or {}) do
          if b ~= ev.buf and vim.api.nvim_buf_is_valid(b) then
            left[#left + 1] = b
          end
        end
        if #left == 0 then
          M.detach(key)
          return true
        end
        local next_consumers = vim.tbl_extend('force', {}, get().consumers)
        next_consumers[key] = vim.tbl_extend('force', c, { bufs = left })
        set({ consumers = next_consumers })
      end,
    })
  end
end

--- Names of the attached consumers (tests, :checkhealth).
function M.active()
  local out = {}
  for key in pairs(get().consumers) do
    out[#out + 1] = key
  end
  table.sort(out)
  return out
end

--- Refresh every consumer of `pr` right now (after our own write).
function M.refresh_now(pr)
  for key, c in pairs(get().consumers) do
    if c.pr == pr then
      run_refresh(key)
    end
  end
end

return M
