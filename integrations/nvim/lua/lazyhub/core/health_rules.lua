-- lazyhub.core.health_rules — PURE. Facts -> report lines for :checkhealth lazyhub.
-- Facts never contain secrets (token contents, gh output); only booleans, perms and names.
--
-- facts = {
--   nvim    = { ok = bool, version = 'x.y.z' },
--   cmd     = { found = bool, source = 'path'|'opts'|'npx'|nil, path = str|nil, version = str|nil,
--               npx_blocked = bool|nil },
--   gh      = { found = bool, authed = bool|nil, host = str },
--   socket  = { candidates = n, valid = n, rejected = { {path, reason}... }, reachable = bool,
--               status = str, matched = 'single'|'multiple'|'unverified'|'none'|nil },
--   protocol = verdict from core.protocol.compat or nil,
--   backends = { picker = str, terminal = str, whichkey = bool, statusline = str },
-- }
local M = {}

local REASONS = {
  socket_symlink = 'socket is a symlink',
  socket_wrong_owner = 'socket is owned by another user',
  socket_bad_mode = 'socket is accessible to group/other',
  socket_not_a_socket = 'path is not a socket',
  socket_missing = 'socket is missing',
  token_missing = 'token file is missing',
  token_symlink = 'token file is a symlink',
  token_wrong_owner = 'token file is owned by another user',
  token_bad_mode = 'token file mode is not 0600',
  token_not_a_file = 'token path is not a regular file',
}

local function line(level, msg, advice)
  return { level = level, msg = msg, advice = advice }
end

function M.reason_text(reason)
  return REASONS[reason] or 'rejected'
end

--- Evaluate facts into an ordered list of { level = 'ok'|'info'|'warn'|'error', msg, advice? }.
function M.evaluate(facts)
  local out = {}
  local function add(level, msg, advice)
    out[#out + 1] = line(level, msg, advice)
  end
  facts = facts or {}

  local nv = facts.nvim or {}
  if nv.ok then
    add('ok', 'Neovim ' .. tostring(nv.version) .. ' (>= 0.10)')
  else
    add(
      'error',
      'Neovim ' .. tostring(nv.version or '?') .. ' is too old',
      { 'lazyhub.nvim needs Neovim 0.10 or newer' }
    )
  end

  local cmd = facts.cmd or {}
  if cmd.found then
    local where = cmd.source == 'npx' and 'npx (opt-in, pinned)' or tostring(cmd.path or '?')
    add('ok', 'lazyhub binary: ' .. where .. (cmd.version and (' ' .. cmd.version) or ''))
  elseif cmd.npx_blocked then
    add('warn', 'lazyhub binary not found; npx fallback needs a pinned version', {
      'Set opts.npx_version to an exact version, or install: npm install -g lazyhub',
    })
  else
    add('error', 'lazyhub binary not found', {
      'Install it: npm install -g lazyhub',
      'Or set opts.cmd = { "/path/to/lazyhub" }, or opts.allow_npx = true with opts.npx_version',
    })
  end

  local gh = facts.gh or {}
  if not gh.found then
    add('warn', 'gh CLI not found', { 'Install GitHub CLI: https://cli.github.com' })
  elseif gh.authed == true then
    add('ok', 'gh is authenticated for ' .. tostring(gh.host or 'github.com'))
  elseif gh.authed == false then
    add('warn', 'gh is not authenticated for ' .. tostring(gh.host or 'github.com'), { 'Run: gh auth login' })
  else
    add('info', 'gh auth status was not checked')
  end

  local sock = facts.socket or {}
  if (sock.valid or 0) == 0 and (sock.candidates or 0) == 0 then
    add('info', 'no running lazyhub instance found (start `lazyhub` in a terminal or use :LazyHub)')
  end
  for _, r in ipairs(sock.rejected or {}) do
    add('warn', ('ignored endpoint %s: %s'):format(tostring(r.path), M.reason_text(r.reason)), {
      'Only sockets and token files owned by you with mode 0600 are trusted',
    })
  end
  if (sock.valid or 0) > 0 then
    if sock.reachable then
      add('ok', ('connected (%s)'):format(tostring(sock.status or 'ready')))
    else
      add(
        'warn',
        ('found %d endpoint(s) but could not connect (%s)'):format(sock.valid, tostring(sock.status or 'unreachable'))
      )
    end
    if sock.matched == 'none' then
      add('warn', 'no running lazyhub instance is for the repo containing the current directory', {
        'Commands that write are blocked; start lazyhub inside this repository',
      })
    elseif sock.matched == 'multiple' then
      add('info', 'several lazyhub instances match this directory; you are asked to choose')
    elseif sock.matched == 'unverified' then
      add('warn', 'running lazyhub does not report its repo (older app); writes are blocked')
    end
  end

  local p = facts.protocol
  if p then
    if p.level == 'major' then
      add('error', p.msg or 'protocol mismatch')
    elseif p.level == 'invalid' then
      add('warn', 'unexpected handshake response')
    elseif p.legacy then
      add('warn', 'lazyhub app is older than the handshake (no protocol info); upgrade for new features')
    else
      add('ok', ('protocol 1.%d%s'):format(p.minor or 0, p.version and (', app ' .. p.version) or ''))
    end
    if p.ok and p.writes ~= nil then
      if p.writes then
        add('info', 'writes are enabled in the app ([ipc].allow_writes)')
      else
        add('info', 'writes are disabled in the app (enable with [ipc].allow_writes = true)')
      end
    end
  end

  local b = facts.backends or {}
  add('info', 'picker backend: ' .. tostring(b.picker or 'select'))
  add('info', 'terminal backend: ' .. tostring(b.terminal or 'float'))
  add('info', 'which-key: ' .. (b.whichkey and 'found' or 'not found'))
  if b.statusline then
    add('info', 'statusline: ' .. tostring(b.statusline))
  end
  return out
end

return M
