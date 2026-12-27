-- lazyhub.core.protocol — PURE. IPC framing, envelope and handshake rules (D2).
-- No I/O: data in, data out.

local M = {}

--- The frame format version this client speaks (envelope `v`).
M.FRAME_VERSION = 1
--- The protocol major this client supports (ping `protocol.major`).
M.SUPPORTED_MAJOR = 1
--- An inbound frame larger than this closes the connection (D3.4).
M.MAX_FRAME = 1024 * 1024

--- Closed error-code enum the server may return (D2).
M.ERROR_CODES = {
  unknown_method = true,
  bad_params = true,
  unauthorized = true,
  writes_disabled = true,
  not_found = true,
  rate_limited = true,
  stale = true,
  upstream = true,
  internal = true,
}

--- Methods that change GitHub state. Used only to refuse them on a non-matching
--- instance (D3.9); the server's `allow_writes` gate stays authoritative.
M.WRITE_TYPES = {
  ['reply-thread'] = true,
  ['resolve-thread'] = true,
  ['review-submit'] = true,
  ['reviewers-request'] = true,
  ['run-rerun-failed'] = true,
  ['notification-mark-read'] = true,
}

--- Methods allowed against an instance whose repo does not contain cwd (status only).
M.STATUS_TYPES = { ping = true, state = true }

--- Every method this client sends, with the protocol minor it needs (`since`).
--- The contract test compares this table with test/fixtures/ipc-contract.json.
M.CLIENT_METHODS = {
  ping = { since = 0 },
  state = { since = 0 },
  navigate = { since = 0 },
  ['open-file'] = { since = 0 },
  ['pr-for-branch'] = { since = 0 },
  ['review-comments'] = { since = 0 },
  ['reply-thread'] = { since = 0 },
  ['resolve-thread'] = { since = 0 },
}

--- PURE. May the client offer write method `type_`? `write_methods` is the set from `ping`
--- (nil for an older app: the server gate stays authoritative, so allow the attempt).
function M.write_allowed(write_methods, type_)
  if write_methods == nil then
    return true
  end
  return write_methods[type_] == true
end

function M.is_write(type_)
  return M.WRITE_TYPES[type_] == true
end

--- Build a request envelope. Params are flat, as the server expects. Reserved keys
--- (id, v, auth, type) can never be overridden by params.
---@return table
function M.envelope(id, type_, params, auth)
  local out = {}
  for k, v in pairs(params or {}) do
    out[k] = v
  end
  out.id = id
  out.v = M.FRAME_VERSION
  out.auth = auth
  out.type = type_
  return out
end

--- Encode one frame as NDJSON. Returns nil, err when the table cannot be encoded.
function M.encode(frame)
  local ok, json = pcall(vim.json.encode, frame)
  if not ok then
    return nil, 'encode_failed'
  end
  return json .. '\n'
end

--- Decode one frame line. Only JSON objects are frames.
function M.decode(line)
  if type(line) ~= 'string' or line == '' then
    return nil, 'empty'
  end
  local ok, parsed = pcall(vim.json.decode, line)
  if not ok or type(parsed) ~= 'table' then
    return nil, 'malformed'
  end
  return parsed
end

--- NDJSON splitter. (buf, chunk) -> buf', frames, overflow.
--- `frames` are complete lines (no newline, blanks dropped). `overflow` is true when
--- the unfinished tail or a line exceeds `max`; the caller must close the connection.
function M.split(buf, chunk, max)
  max = max or M.MAX_FRAME
  local data = (buf or '') .. (chunk or '')
  local frames = {}
  local pos = 1
  while true do
    local nl = data:find('\n', pos, true)
    if not nl then
      break
    end
    if nl - pos > max then
      return '', frames, true
    end
    local line = data:sub(pos, nl - 1)
    if line ~= '' then
      frames[#frames + 1] = line
    end
    pos = nl + 1
  end
  local rest = data:sub(pos)
  if #rest > max then
    return '', frames, true
  end
  return rest, frames, false
end

--- Normalise an error out of a response frame, or nil when the frame is a success.
--- Handles the D2 shape `{ok=false,error={code,message}}` and the legacy shapes
--- `{error='text'}` and `{error={code=...}}`. Codes outside the closed enum map to
--- `internal`. Messages are returned as-is: sanitise them before display.
function M.frame_error(frame)
  if type(frame) ~= 'table' then
    return { code = 'internal', message = 'no response' }
  end
  local e = frame.error
  if frame.ok == false or e ~= nil then
    if type(e) == 'table' then
      local code = M.ERROR_CODES[e.code] and e.code or 'internal'
      return { code = code, message = type(e.message) == 'string' and e.message or '' }
    end
    return { code = 'internal', message = type(e) == 'string' and e or '' }
  end
  return nil
end

--- Handshake verdict for a ping response (D2 client rule).
--- Returns { ok, legacy, level, side, msg, minor, capabilities (set|nil), write_methods (set|nil), writes, repo, version }.
---   level: 'ok' | 'legacy' | 'major' | 'invalid'
--- A server older than the handshake (no `protocol` key) is `legacy`: usable, no gating.
function M.compat(ping, supported_major)
  supported_major = supported_major or M.SUPPORTED_MAJOR
  if type(ping) ~= 'table' then
    return { ok = false, level = 'invalid', msg = 'unexpected ping response' }
  end
  local version = type(ping.version) == 'string' and ping.version or nil
  local repo = type(ping.repo) == 'table' and ping.repo or nil
  local proto = ping.protocol
  if proto == nil then
    return { ok = true, legacy = true, level = 'legacy', version = version, repo = repo, writes = ping.writes }
  end
  if type(proto) ~= 'table' or type(proto.major) ~= 'number' then
    return { ok = false, level = 'invalid', msg = 'unexpected ping response' }
  end
  local caps
  if type(ping.capabilities) == 'table' then
    caps = {}
    for _, name in ipairs(ping.capabilities) do
      if type(name) == 'string' then
        caps[name] = true
      end
    end
  end
  local write_methods
  if type(ping.writeMethods) == 'table' then
    write_methods = {}
    for _, name in ipairs(ping.writeMethods) do
      if type(name) == 'string' then
        write_methods[name] = true
      end
    end
  end
  local out = {
    ok = true,
    level = 'ok',
    write_methods = write_methods,
    minor = tonumber(proto.minor) or 0,
    capabilities = caps,
    writes = ping.writes == true,
    repo = repo,
    version = version,
  }
  if proto.major ~= supported_major then
    out.ok = false
    out.level = 'major'
    if proto.major > supported_major then
      out.side = 'plugin'
      out.msg = ('lazyhub app speaks protocol %d, this plugin supports %d: upgrade the lazyhub.nvim plugin'):format(
        proto.major,
        supported_major
      )
    else
      out.side = 'app'
      out.msg = ('lazyhub app speaks protocol %d, this plugin needs %d: upgrade the lazyhub app (npm i -g lazyhub)'):format(
        proto.major,
        supported_major
      )
    end
  end
  return out
end

--- True when `name` may be offered. Legacy servers (no capability list) allow every
--- method the client already knew; a missing capability hides, never errors.
function M.has_capability(verdict, name)
  if not verdict or not verdict.ok then
    return false
  end
  if verdict.capabilities == nil then
    return true
  end
  return verdict.capabilities[name] == true
end

return M
