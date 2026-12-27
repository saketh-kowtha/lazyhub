-- lazyhub.health — IMPERATIVE SHELL. `:checkhealth lazyhub`.
-- Gathers facts, hands them to core.health_rules, prints through vim.health.
-- Never prints secrets: token-file permissions only, and `gh auth status` reports only
-- its exit status and the host (its output is discarded). `gh auth token` is never run.
local M = {}

local state = require('lazyhub.state')
local config = require('lazyhub.core.config')
local rules = require('lazyhub.core.health_rules')
local sanitize = require('lazyhub.core.sanitize')

local function detect_backends()
  local function has(mod)
    -- Look on the runtimepath instead of require()-ing (loading a plugin from a health check is rude).
    if package.loaded[mod] ~= nil then
      return true
    end
    return #vim.api.nvim_get_runtime_file('lua/' .. mod .. '.lua', false) > 0
      or #vim.api.nvim_get_runtime_file('lua/' .. mod .. '/init.lua', false) > 0
  end
  local picker = 'select'
  for _, p in ipairs({ { 'snacks', 'snacks' }, { 'telescope', 'telescope' }, { 'fzf-lua', 'fzf_lua' } }) do
    if has(p[1]) then
      picker = p[2]
      break
    end
  end
  local terminal = 'float'
  if has('snacks') then
    terminal = 'snacks'
  elseif has('toggleterm') then
    terminal = 'toggleterm'
  end
  return {
    picker = picker,
    terminal = terminal,
    whichkey = has('which-key'),
    statusline = (state.get('config') or {}).statusline and 'poller on' or 'off (opts.statusline = true to enable)',
  }
end

local function gh_facts(host)
  local exe = vim.fn.exepath('gh')
  if exe == '' then
    return { found = false, host = host }
  end
  local ok, res = pcall(function()
    return vim.system({ exe, 'auth', 'status', '--hostname', host }, { text = true, timeout = 5000 }):wait()
  end)
  return { found = true, host = host, authed = ok and res.code == 0 }
end

local function gather()
  local cfg = state.get('config') or config.merge()
  local cli = require('lazyhub.cli')
  local ipc = require('lazyhub.ipc')
  local v = vim.version()
  local facts = {
    nvim = { ok = vim.fn.has('nvim-0.10') == 1, version = ('%d.%d.%d'):format(v.major, v.minor, v.patch) },
  }
  local plan, reason = cli.resolve()
  facts.cmd = plan and { found = true, source = plan.source, path = plan.path, version = cli.version() }
    or { found = false, npx_blocked = reason == 'npx_unpinned' }
  facts.gh = gh_facts(cfg.gh_host)

  local insp = ipc.inspect()
  facts.socket = { candidates = insp.candidates, valid = insp.valid, rejected = insp.rejected, reachable = false }
  if insp.valid > 0 then
    ipc.connect()
    vim.wait(2500, function()
      return ipc.status().status ~= 'connecting' and ipc.status().status ~= 'idle' or false
    end, 25)
    local st = ipc.status()
    facts.socket.reachable = st.status == 'ready'
    facts.socket.status = st.status
    facts.socket.matched = st.kind
    if st.verified == false and st.kind == 'single' then
      facts.socket.matched = nil
    end
    facts.protocol = state.get('ipc') and state.get('ipc').verdict or nil
  end
  facts.backends = detect_backends()
  return facts
end

function M.check()
  vim.health.start('lazyhub')
  local ok, facts = pcall(gather)
  if not ok then
    vim.health.error('could not gather facts: ' .. sanitize.oneline(tostring(facts), 200))
    return
  end
  for _, l in ipairs(rules.evaluate(facts)) do
    local fn = vim.health[l.level] or vim.health.info
    if l.level == 'ok' then
      vim.health.ok(l.msg)
    elseif l.level == 'info' then
      vim.health.info(l.msg)
    else
      fn(l.msg, l.advice)
    end
  end
end

return M
