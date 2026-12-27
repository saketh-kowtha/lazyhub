-- lazyhub.core.discovery — PURE. Which IPC endpoint to talk to (D3.8, D3.9).
-- The shell gathers facts (lstat results, ping repo roots, realpaths); this module only decides.
local M = {}

--- ipc-<pid>.sock in the private run dir.
function M.is_socket_name(name)
  return type(name) == 'string' and name:match('^ipc%-%d+%.sock$') ~= nil
end

--- Entries of a directory listing that look like endpoints, sorted for stable output.
--- `names` is a list of file names.
function M.socket_names(names)
  local out = {}
  for _, n in ipairs(names or {}) do
    if M.is_socket_name(n) then
      out[#out + 1] = n
    end
  end
  table.sort(out)
  return out
end

-- Permission bits from a stat mode (works without bit ops).
local function perms(mode)
  return (tonumber(mode) or 0) % 512
end

--- Validate one stat fact. `st` = { type, uid, mode, is_symlink }.
--- kind 'token' needs a regular file with mode exactly 0600;
--- kind 'socket' needs a socket with no group/other access;
--- kind 'dir' needs a directory with no group/other access.
--- Returns ok, reason.
function M.check_file(st, uid, kind)
  if type(st) ~= 'table' then
    return false, 'missing'
  end
  if st.is_symlink or st.type == 'link' then
    return false, 'symlink'
  end
  if st.uid ~= uid then
    return false, 'wrong_owner'
  end
  local p = perms(st.mode)
  if kind == 'token' then
    if st.type ~= 'file' then
      return false, 'not_a_file'
    end
    if p ~= 384 then -- 0600
      return false, 'bad_mode'
    end
  elseif kind == 'socket' then
    if st.type ~= 'socket' then
      return false, 'not_a_socket'
    end
    if p % 64 ~= 0 then
      return false, 'bad_mode'
    end
  elseif kind == 'dir' then
    if st.type ~= 'directory' then
      return false, 'not_a_dir'
    end
    if p % 64 ~= 0 then
      return false, 'bad_mode'
    end
  end
  return true
end

--- Validate a candidate's facts: { path, sock = stat, token = stat|nil }.
--- A candidate is usable only when both socket and token pass.
function M.validate(candidate, uid)
  local ok, reason = M.check_file(candidate.sock, uid, 'socket')
  if not ok then
    return false, 'socket_' .. reason
  end
  ok, reason = M.check_file(candidate.token, uid, 'token')
  if not ok then
    return false, 'token_' .. reason
  end
  return true
end

--- Partition candidates into valid and rejected (with reasons).
function M.partition(candidates, uid)
  local valid, rejected = {}, {}
  for _, c in ipairs(candidates or {}) do
    local ok, reason = M.validate(c, uid)
    if ok then
      valid[#valid + 1] = c
    else
      rejected[#rejected + 1] = { path = c.path, reason = reason }
    end
  end
  return valid, rejected
end

--- True when `cwd` equals `root` or is below it (both realpath'd by the caller).
function M.contains(root, cwd)
  if type(root) ~= 'string' or type(cwd) ~= 'string' or root == '' or cwd == '' then
    return false
  end
  root = root:gsub('/+$', '')
  if root == '' then
    return cwd:sub(1, 1) == '/'
  end
  return cwd == root or cwd:sub(1, #root + 1) == root .. '/'
end

--- Choose among pinged candidates: { path, repo_root (realpath, nil when the server is a
--- legacy build that does not report it) }.
---   kind 'single'     exactly one repo root contains cwd
---   kind 'multiple'   several do; `matches` is ordered deepest root first (picker shows them)
---   kind 'unverified' several legacy servers and none verified: reads only
---   (a lone legacy server is 'single' with verified=false)
---   kind 'none'       nothing matches: read-only status, never writes
function M.select(pinged, cwd)
  local matches, unverified = {}, {}
  for _, c in ipairs(pinged or {}) do
    if c.repo_root == nil then
      unverified[#unverified + 1] = c
    elseif M.contains(c.repo_root, cwd) then
      matches[#matches + 1] = c
    end
  end
  table.sort(matches, function(a, b)
    if #a.repo_root ~= #b.repo_root then
      return #a.repo_root > #b.repo_root
    end
    return a.path < b.path
  end)
  if #matches == 1 then
    return { kind = 'single', matches = matches }
  elseif #matches > 1 then
    return { kind = 'multiple', matches = matches }
  elseif #unverified == 1 then
    -- One legacy server and nothing else: the only possible target. Its own
    -- allow_writes gate stays authoritative.
    return { kind = 'single', verified = false, matches = unverified }
  elseif #unverified > 1 then
    return { kind = 'unverified', matches = unverified }
  end
  return { kind = 'none', matches = {} }
end

--- May `type_` be sent over a connection with this selection kind (D3.9)?
--- A non-matching instance only answers status requests.
function M.may_send(kind, type_, is_write, status_types)
  if kind == 'single' or kind == 'multiple' then
    return true
  end
  if kind == 'unverified' then
    return not is_write
  end
  return status_types[type_] == true
end

return M
