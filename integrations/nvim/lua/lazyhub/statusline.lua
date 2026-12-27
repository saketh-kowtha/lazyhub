-- lazyhub.statusline — ambient PR status for lualine / heirline / mini / NvChad.
-- Imperative shell: fetches, polls and caches. Formatting and sanitising live in
-- adapters/statusline/*; the cache and timers live in lazyhub.state (no module-level state).
--
-- Exports:
--   require('lazyhub.statusline').setup(opts)            kick off polling + IPC fetches
--   require('lazyhub.statusline').component(state?, adapter?)  sanitised string (default cache,
--                                                        default adapter 'lualine')
--   require('lazyhub.statusline').heirline()             heirline component table
--   require('lazyhub.statusline').state()                copy of the cached state table
--
-- Display format (when a PR exists):
--   " PR #123 ✓ CI 💬 2"  (single-line sink: runs of whitespace collapse to one space)
--   CI:    ✓ pass / ✗ fail / ● pending / (omitted when null)
--   Threads: 💬 N (omitted when 0 or null)
--   When no PR: empty string (lualine hides the segment automatically)
--
-- Data sources (in priority order):
--   1. IPC `pr-for-branch` request (when lazyhub is running)
--   2. Fallback: `gh pr list --head <branch> --json ...` via vim.fn.jobstart
--
-- Polling:
--   - Every 30 seconds unconditionally
--   - On BufEnter (debounced 5 s) so the indicator refreshes as you navigate files

local M = {}

local state = require('lazyhub.state')

local POLL_INTERVAL_MS = 30 * 1000 -- 30 s
local BUFENTER_DEBOUNCE = 5 * 1000 -- 5 s

local CACHE = 'statusline'
local RUNTIME = 'statusline.runtime'

local ADAPTERS = { lualine = true, heirline = true, mini = true, nvchad = true }

-- ─── State helpers ───────────────────────────────────────────────────────────

local function cache()
  return state.get(CACHE) or {}
end

local function runtime()
  return state.get(RUNTIME) or {}
end

local function set_runtime(fields)
  state.update(RUNTIME, function(old)
    return vim.tbl_extend('force', old or {}, fields)
  end)
end

local function current_branch()
  -- vim.fn.system is acceptable for fast git reads (spec invariant 3 caveat)
  local b = vim.fn.system('git rev-parse --abbrev-ref HEAD 2>/dev/null'):gsub('%s+$', '')
  if b == '' or b == 'HEAD' then
    return nil
  end
  return b
end

local function update_cache(data)
  if not data then
    return
  end
  state.update(CACHE, function()
    return {
      prNumber = data.prNumber or nil,
      prState = data.prState or nil,
      ciStatus = data.ciStatus or nil,
      unresolvedThreads = data.unresolvedThreads or nil,
    }
  end)
end

-- ─── Fallback: gh pr list via jobstart ───────────────────────────────────────

local function ci_from_rollup(rollup)
  if type(rollup) ~= 'table' then
    return nil
  end
  local has_fail, has_pending, all_pass = false, false, true
  for _, c in ipairs(rollup) do
    local s = (c.conclusion or c.state or ''):upper()
    if s == 'FAILURE' or s == 'ERROR' or s == 'TIMED_OUT' or s == 'CANCELLED' then
      has_fail = true
      all_pass = false
    elseif s ~= 'SUCCESS' then
      has_pending = true
      all_pass = false
    end
  end
  if has_fail then
    return 'fail'
  elseif has_pending then
    return 'pending'
  elseif all_pass and #rollup > 0 then
    return 'pass'
  end
  return nil
end

local function fetch_via_gh(branch)
  if not branch then
    return
  end
  vim.fn.jobstart({
    'gh',
    'pr',
    'list',
    '--head',
    branch,
    '--json',
    'number,state,statusCheckRollup',
    '--limit',
    '1',
  }, {
    stdout_buffered = true,
    on_stdout = function(_, data)
      local json = table.concat(data, '')
      if json == '' then
        return
      end
      local ok, parsed = pcall(vim.json.decode, json)
      if not ok or type(parsed) ~= 'table' then
        return
      end
      if #parsed == 0 then
        update_cache({ prNumber = nil })
        return
      end
      local pr = parsed[1]
      update_cache({
        prNumber = pr.number,
        prState = pr.state,
        ciStatus = ci_from_rollup(pr.statusCheckRollup),
      })
    end,
  })
end

-- ─── Primary fetch via IPC ────────────────────────────────────────────────────

local function fetch(branch)
  branch = branch or current_branch()
  if not branch then
    return
  end
  set_runtime({ last_branch = branch })
  local ipc = require('lazyhub.ipc')
  ipc.request({ type = 'pr-for-branch', branch = branch }, function(resp)
    if resp and resp.prNumber ~= nil then
      -- IPC responded (even prNumber=null is a valid authoritative answer)
      update_cache(resp)
    else
      -- IPC unavailable — fall back to gh
      fetch_via_gh(branch)
    end
  end)
end

-- ─── Polling timers ──────────────────────────────────────────────────────────

local function start_poll_timer()
  if runtime().poll then
    return
  end
  local uv = vim.uv or vim.loop
  local timer = uv.new_timer()
  timer:start(
    POLL_INTERVAL_MS,
    POLL_INTERVAL_MS,
    vim.schedule_wrap(function()
      fetch()
    end)
  )
  set_runtime({ poll = timer })
end

local function schedule_bufenter_fetch()
  local uv = vim.uv or vim.loop
  local timer = runtime().debounce
  if not timer then
    timer = uv.new_timer()
    set_runtime({ debounce = timer })
  else
    timer:stop()
  end
  timer:start(
    BUFENTER_DEBOUNCE,
    0,
    vim.schedule_wrap(function()
      fetch()
    end)
  )
end

-- ─── Public API ──────────────────────────────────────────────────────────────

--- Returns a copy of the cached state table.
--- @return table  { prNumber, prState, ciStatus, unresolvedThreads }
function M.state()
  return vim.deepcopy(cache())
end

--- Statusline string for `s` (default: the cache), rendered by adapter `adapter`
--- ('lualine' | 'heirline' | 'mini' | 'nvchad'). Empty when no PR is open.
--- @param s? table
--- @param adapter? string
--- @return string
function M.component(s, adapter)
  local name = adapter or 'lualine'
  if not ADAPTERS[name] then
    return ''
  end
  return require('lazyhub.adapters.statusline.' .. name).component(s or cache())
end

--- Returns a heirline component table.
--- @return table  heirline component spec
function M.heirline()
  return require('lazyhub.adapters.statusline.heirline').spec(cache)
end

--- Kick off polling and the BufEnter refresh. Idempotent.
--- @param opts? table  (reserved for future options; unused)
function M.setup(_opts)
  if state.get('statusline.started') then
    return
  end
  state.update('statusline.started', function()
    return true
  end)

  require('lazyhub.adapters.highlights').setup()
  fetch()
  start_poll_timer()

  vim.api.nvim_create_autocmd('BufEnter', {
    group = vim.api.nvim_create_augroup('lazyhub_statusline', { clear = true }),
    callback = function()
      schedule_bufenter_fetch()
    end,
  })
end

return M
