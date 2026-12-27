-- lazyhub.core.config — PURE. Defaults, merge and validation of setup(opts).
-- validate() only reports; the shell (init.lua) raises through vim.validate.
local M = {}

local BORDERS = { none = true, single = true, double = true, rounded = true, solid = true, shadow = true }

--- Documented defaults. Every key is also the schema: see `M.schema`.
M.defaults = {
  -- Floating window (0..1 = fraction of the screen, larger = absolute cells)
  width = 0.9,
  height = 0.9,
  border = 'rounded', -- none | single | double | rounded | solid | shadow
  close_key = '<C-q>', -- fallback close key inside the float

  -- Binary discovery (D3.7): PATH first, then opts.cmd, then (opt-in) pinned npx.
  cmd = nil, -- argv list, e.g. { 'lazyhub' } or { '/opt/bin/lazyhub' }
  allow_npx = false, -- opt-in: run `npx lazyhub@<npx_version>`
  npx_version = nil, -- exact version for the npx fallback; defaults to the plugin's own

  -- IPC
  socket = nil, -- explicit socket path (otherwise discovered; $LAZYHUB_SOCKET wins)
  request_timeout_ms = 10000,
  gh_host = 'github.com', -- only https://<gh_host>/ URLs are opened in a browser

  -- Behaviour
  auto_diagnostics = false, -- load PR review comments as diagnostics on BufEnter
  diagnostics_severity = 'INFO', -- ERROR | WARN | INFO | HINT
  statusline = false, -- start the statusline poller (opt-in)
  debug = false, -- redacted frame logging via vim.notify at DEBUG

  -- Adapter overrides ('auto' detects the best installed backend)
  picker = 'auto', -- auto | snacks | telescope | fzf_lua | select
  terminal = 'auto', -- auto | snacks | toggleterm | float

  -- Opt-in keymaps: action -> lhs (false to leave unmapped). Empty by default.
  keymaps = {},

  -- Per-feature switch. `features = { review = false }` turns one off.
  features = {},
}

local function is_list(t)
  if type(t) ~= 'table' then
    return false
  end
  local n = 0
  for _ in pairs(t) do
    n = n + 1
  end
  for i = 1, n do
    if t[i] == nil then
      return false
    end
  end
  return true
end

M.is_list = is_list

--- Allowed value types per key (for vim.validate in the shell).
M.schema = {
  width = { 'number' },
  height = { 'number' },
  border = { 'string' },
  close_key = { 'string' },
  cmd = { 'table', optional = true },
  allow_npx = { 'boolean' },
  npx_version = { 'string', optional = true },
  socket = { 'string', optional = true },
  request_timeout_ms = { 'number' },
  gh_host = { 'string' },
  auto_diagnostics = { 'boolean' },
  diagnostics_severity = { 'string' },
  statusline = { 'boolean' },
  debug = { 'boolean' },
  picker = { 'string' },
  terminal = { 'string' },
  keymaps = { 'table' },
  features = { 'table' },
}

M.PICKERS = { 'auto', 'snacks', 'telescope', 'fzf_lua', 'select' }
M.TERMINALS = { 'auto', 'snacks', 'toggleterm', 'float' }

local function one_of(list, v)
  for _, x in ipairs(list) do
    if x == v then
      return true
    end
  end
  return false
end

local SEVERITIES = { ERROR = true, WARN = true, INFO = true, HINT = true }

--- merge(user) -> cfg. `user` may be nil. Unknown keys are kept (and reported by validate).
function M.merge(user)
  local out = vim.deepcopy(M.defaults)
  if type(user) ~= 'table' then
    return out
  end
  for k, v in pairs(user) do
    if type(v) == 'table' and (k == 'keymaps' or k == 'features') then
      local merged = {}
      for kk, vv in pairs(out[k] or {}) do
        merged[kk] = vv
      end
      for kk, vv in pairs(v) do
        merged[kk] = vv
      end
      out[k] = merged
    else
      out[k] = vim.deepcopy(v)
    end
  end
  return out
end

--- validate(cfg) -> ok, errs. errs is a list of strings.
function M.validate(cfg)
  local errs = {}
  local function err(msg)
    errs[#errs + 1] = msg
  end
  if type(cfg) ~= 'table' then
    return false, { 'opts must be a table' }
  end
  for key, spec in pairs(M.schema) do
    local v = cfg[key]
    if v == nil then
      if not spec.optional and M.defaults[key] ~= nil then
        err(key .. ' must not be nil')
      end
    elseif type(v) ~= spec[1] then
      err(('%s must be a %s, got %s'):format(key, spec[1], type(v)))
    end
  end
  for key in pairs(cfg) do
    if M.schema[key] == nil then
      err('unknown option: ' .. tostring(key))
    end
  end
  if type(cfg.border) == 'string' and not BORDERS[cfg.border] then
    err('border must be one of none, single, double, rounded, solid, shadow')
  end
  if type(cfg.width) == 'number' and cfg.width <= 0 then
    err('width must be > 0')
  end
  if type(cfg.height) == 'number' and cfg.height <= 0 then
    err('height must be > 0')
  end
  if type(cfg.request_timeout_ms) == 'number' and cfg.request_timeout_ms < 100 then
    err('request_timeout_ms must be >= 100')
  end
  if cfg.cmd ~= nil then
    -- D3.7: the command is an argv LIST, never a shell string.
    if type(cfg.cmd) == 'string' then
      err('cmd must be a list of strings (argv), not a string')
    elseif type(cfg.cmd) == 'table' then
      if not is_list(cfg.cmd) or #cfg.cmd == 0 then
        err('cmd must be a non-empty list of strings')
      else
        for _, a in ipairs(cfg.cmd) do
          if type(a) ~= 'string' or a == '' or a:find('%z') then
            err('cmd entries must be non-empty strings without NUL')
            break
          end
        end
      end
    end
  end
  if type(cfg.diagnostics_severity) == 'string' and not SEVERITIES[cfg.diagnostics_severity] then
    err('diagnostics_severity must be ERROR, WARN, INFO or HINT')
  end
  if type(cfg.picker) == 'string' and not one_of(M.PICKERS, cfg.picker) then
    err('picker must be one of ' .. table.concat(M.PICKERS, ', '))
  end
  if type(cfg.terminal) == 'string' and not one_of(M.TERMINALS, cfg.terminal) then
    err('terminal must be one of ' .. table.concat(M.TERMINALS, ', '))
  end
  if type(cfg.gh_host) == 'string' and not cfg.gh_host:match('^[%w%.%-]+$') then
    err('gh_host must be a bare host name')
  end
  if type(cfg.npx_version) == 'string' and not cfg.npx_version:match('^%d+%.%d+%.%d+[%w%.%-]*$') then
    err('npx_version must be an exact version like 27.0.0')
  end
  if type(cfg.keymaps) == 'table' then
    for action, lhs in pairs(cfg.keymaps) do
      if lhs ~= false and type(lhs) ~= 'string' then
        err('keymaps.' .. tostring(action) .. ' must be a string or false')
      end
    end
  end
  if type(cfg.features) == 'table' then
    for name, on in pairs(cfg.features) do
      if type(on) ~= 'boolean' then
        err('features.' .. tostring(name) .. ' must be a boolean')
      end
    end
  end
  return #errs == 0, errs
end

return M
