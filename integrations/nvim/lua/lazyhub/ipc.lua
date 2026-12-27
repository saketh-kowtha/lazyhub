-- lazyhub.ipc — IMPERATIVE SHELL. NDJSON Unix-socket client for the running TUI.
--
-- Public API (stable; review.lua / statusline.lua / init.lua use it):
--   request(msg, cb, opts?)  msg = { type = 'state', ...flat params }; cb(resp|nil, err|nil)
--                            Never blocks. Queued while connecting. Fails with a typed error
--                            { code, message }: unavailable | timeout | disconnected | incompatible
--                            | repo_mismatch | cancelled | bad_params | unsupported | <server code>.
--   connect(cb?)             (re)discover, validate, ping, select by repo root. Idempotent.
--   status()                 { status, kind, verified, version, repo_root, minor, writes }
--   subscribe(fn)            fn(frame) for server pushes (frames that answer no request)
--   inspect()                synchronous, read-only facts for :checkhealth
--   close()
--
-- All decisions live in lazyhub.core.* (protocol, discovery, backoff); this file owns the
-- handles, timers and the one mutable state table (lazyhub.state, key 'ipc').
--
-- Security (D3.8, D3.9): the socket and its `.token` must be owned by the current user, not
-- symlinks, and private (token 0600); the token is read only after those checks and never
-- logged. The instance whose repo root contains cwd is chosen; a non-matching instance only
-- answers status requests. Reconnect re-validates, re-pings and re-selects.
--
-- The few filesystem calls (lstat, readdir, a <=4 KiB token read) hit a private 0700 local
-- directory and are microsecond-scale; every network-shaped operation is asynchronous.

local M = {}

local state = require('lazyhub.state')
local config = require('lazyhub.core.config')
local protocol = require('lazyhub.core.protocol')
local discovery = require('lazyhub.core.discovery')
local backoff = require('lazyhub.core.backoff')
local sanitize = require('lazyhub.core.sanitize')

local uv = vim.uv or vim.loop
local PING_TIMEOUT_MS = 3000

-- ─── State access ────────────────────────────────────────────────────────────

local function fresh()
  return { status = 'idle', attempt = 0, queue = {}, listeners = {}, seq = 0, notified = false, demanded = false }
end

local function get()
  local s = state.get('ipc')
  if not s then
    s = state.update('ipc', function()
      return fresh()
    end)
  end
  return s
end

local function set(fields)
  return state.update('ipc', function(s)
    return vim.tbl_extend('force', s or fresh(), fields)
  end)
end

local function cfg()
  return state.get('config') or config.merge()
end

local function log(dir, frame)
  if not cfg().debug then
    return
  end
  local ok, json = pcall(vim.json.encode, sanitize.redact(frame))
  if ok then
    vim.schedule(function()
      vim.notify('[lazyhub] ' .. dir .. ' ' .. sanitize.oneline(json, 500), vim.log.levels.DEBUG)
    end)
  end
end

-- ─── Requests ────────────────────────────────────────────────────────────────

--- Settle a request exactly once; the callback always runs scheduled, off the libuv callback.
local function settle(req, resp, err)
  if req.done then
    return
  end
  req.done = true
  if req.timer then
    req.timer:stop()
    if not req.timer:is_closing() then
      req.timer:close()
    end
  end
  if req.conn and req.conn.reqs then
    req.conn.reqs[req.id] = nil
  end
  if req.cb then
    vim.schedule(function()
      req.cb(resp, err)
    end)
  end
end

local function new_req(type_, params, cb, timeout_ms)
  local s = set({ seq = get().seq + 1 })
  local req = { id = tostring(s.seq), type = type_, params = params, cb = cb, done = false }
  req.timer = uv.new_timer()
  req.timer:start(timeout_ms, 0, function()
    settle(req, nil, { code = 'timeout', message = 'request timed out: ' .. type_ })
  end)
  return req
end

local function send(conn, req)
  req.conn = conn
  conn.reqs[req.id] = req
  local frame = protocol.envelope(req.id, req.type, req.params, conn.token)
  log('->', frame)
  local line, enc_err = protocol.encode(frame)
  if not line then
    settle(req, nil, { code = 'bad_params', message = enc_err })
    return
  end
  conn.pipe:write(line, function(werr)
    if werr then
      settle(req, nil, { code = 'disconnected', message = 'write failed' })
    end
  end)
end

local function fail_all(conn, err)
  for _, req in pairs(conn.reqs) do
    settle(req, nil, err)
  end
end

-- ─── Connections ─────────────────────────────────────────────────────────────

local function close_conn(conn)
  if conn.closed then
    return
  end
  conn.closed = true
  conn.token = nil
  if conn.pipe and not conn.pipe:is_closing() then
    conn.pipe:read_stop()
    conn.pipe:close()
  end
end

local function emit(frame)
  for _, fn in ipairs(get().listeners) do
    pcall(fn, frame)
  end
end

--- Open a pipe to `path`; cb(conn|nil, err). `on_close(conn, reason)` fires on EOF or error.
local function open_conn(path, token, on_close, cb)
  local pipe = uv.new_pipe(false)
  local conn = { pipe = pipe, path = path, token = token, buf = '', reqs = {}, closed = false }
  pipe:connect(path, function(err)
    if err then
      close_conn(conn)
      vim.schedule(function()
        cb(nil, err)
      end)
      return
    end
    pipe:read_start(vim.schedule_wrap(function(rerr, chunk)
      if conn.closed then
        return
      end
      if rerr or not chunk then
        close_conn(conn)
        fail_all(conn, { code = 'disconnected', message = 'connection closed' })
        on_close(conn, rerr or 'eof')
        return
      end
      local rest, frames, overflow = protocol.split(conn.buf, chunk)
      conn.buf = rest
      for _, line in ipairs(frames) do
        local frame = protocol.decode(line)
        if frame then
          log('<-', frame)
          local req = frame.id ~= nil and conn.reqs[tostring(frame.id)] or nil
          if req then
            settle(req, frame, protocol.frame_error(frame))
          else
            emit(frame)
          end
        end
      end
      if overflow then
        close_conn(conn)
        fail_all(conn, { code = 'disconnected', message = 'frame too large' })
        on_close(conn, 'overflow')
      end
    end))
    vim.schedule(function()
      cb(conn)
    end)
  end)
end

-- ─── Discovery (facts for core.discovery) ────────────────────────────────────

local function my_uid()
  if uv.getuid then
    return uv.getuid()
  end
  local pw = uv.os_get_passwd and uv.os_get_passwd()
  return pw and pw.uid or -1
end

local function stat_of(path)
  local st = uv.fs_lstat(path)
  if not st then
    return nil
  end
  return { type = st.type, uid = st.uid, mode = st.mode, is_symlink = st.type == 'link' }
end

local function valid_path(p)
  return type(p) == 'string' and p:sub(1, 1) == '/' and #p < 1024 and not p:find('[%z\1-\31\127]')
end

local function read_first_line(path, max)
  local fd = uv.fs_open(path, 'r', 384)
  if not fd then
    return nil
  end
  local data = uv.fs_read(fd, max, 0)
  uv.fs_close(fd)
  if type(data) ~= 'string' then
    return nil
  end
  return (data:match('^[^\r\n]*'))
end

local function run_dir()
  local base = uv.os_getenv('XDG_RUNTIME_DIR')
  if base and base ~= '' then
    return base .. '/lazyhub'
  end
  return (uv.os_homedir() or '') .. '/.config/lazyhub/run'
end

--- Endpoint paths to consider, plus rejected ones: env/opts override wins exclusively.
local function candidate_paths()
  local rejected = {}
  local env = uv.os_getenv('LAZYHUB_SOCKET')
  if env and env ~= '' then
    return { env }, rejected
  end
  if cfg().socket then
    return { cfg().socket }, rejected
  end
  local paths, seen = {}, {}
  local function add(p)
    if valid_path(p) and not seen[p] then
      seen[p] = true
      paths[#paths + 1] = p
    end
  end
  local home = uv.os_homedir()
  if home then
    local pointer = read_first_line(home .. '/.lazyhub-socket', 4096)
    if pointer then
      add(pointer)
    end
  end
  local dir = run_dir()
  local dst = stat_of(dir)
  if dst then
    local ok, reason = discovery.check_file(dst, my_uid(), 'dir')
    if ok then
      local handle = uv.fs_scandir(dir)
      local names = {}
      while handle do
        local name = uv.fs_scandir_next(handle)
        if not name then
          break
        end
        names[#names + 1] = name
      end
      for _, name in ipairs(discovery.socket_names(names)) do
        add(dir .. '/' .. name)
      end
    else
      rejected[#rejected + 1] = { path = dir, reason = 'socket_' .. reason }
    end
  end
  return paths, rejected
end

--- Stat facts for each path, validated; returns valid candidates and rejections.
local function gather()
  local paths, rejected = candidate_paths()
  local facts = {}
  for _, p in ipairs(paths) do
    facts[#facts + 1] = { path = p, sock = stat_of(p), token = stat_of(p .. '.token') }
  end
  local valid, bad = discovery.partition(facts, my_uid())
  for _, r in ipairs(bad) do
    rejected[#rejected + 1] = r
  end
  return valid, rejected
end

--- Read the token of a validated candidate (post-lstat, with an fstat re-check).
local function read_token(path)
  local file = path .. '.token'
  local fd = uv.fs_open(file, 'r', 384)
  if not fd then
    return nil
  end
  local st = uv.fs_fstat(fd)
  local ok = st and discovery.check_file({ type = st.type, uid = st.uid, mode = st.mode }, my_uid(), 'token')
  local data = ok and uv.fs_read(fd, 4096, 0) or nil
  uv.fs_close(fd)
  if type(data) ~= 'string' then
    return nil
  end
  local token = data:match('^[^\r\n]+')
  return token
end

function M.inspect()
  local valid, rejected = gather()
  return { candidates = #valid + #rejected, valid = #valid, rejected = rejected }
end

-- ─── Handshake and selection ─────────────────────────────────────────────────

local function notify_once(msg)
  if get().notified then
    return
  end
  set({ notified = true })
  vim.schedule(function()
    vim.notify('[lazyhub] ' .. sanitize.oneline(msg, 300), vim.log.levels.WARN)
  end)
end

--- Ping one validated candidate; cb(result|nil, reason). A result keeps its open conn.
local function probe(candidate, on_close, cb)
  local token = read_token(candidate.path)
  if not token then
    return cb(nil, 'token_unreadable')
  end
  open_conn(candidate.path, token, on_close, function(conn, err)
    if not conn then
      return cb(nil, err or 'connect_failed')
    end
    local req = new_req('ping', {}, function(resp, rerr)
      if not resp or rerr then
        close_conn(conn)
        return cb(nil, (rerr and rerr.code) or 'no_response')
      end
      local verdict = protocol.compat(resp)
      if not verdict.ok then
        close_conn(conn)
        return cb(nil, verdict.level, verdict)
      end
      local root
      if verdict.repo and type(verdict.repo.root) == 'string' and valid_path(verdict.repo.root) then
        root = uv.fs_realpath(verdict.repo.root)
      end
      cb({ path = candidate.path, conn = conn, verdict = verdict, repo_root = root })
    end, PING_TIMEOUT_MS)
    send(conn, req)
  end)
end

local function flush_queue(err)
  local q = get().queue
  set({ queue = {} })
  for _, req in ipairs(q) do
    settle(req, nil, err)
  end
end

local schedule_reconnect

local function on_conn_close(conn)
  local s = get()
  if s.conn ~= conn then
    return
  end
  set({ conn = false, status = 'idle' })
  schedule_reconnect(false)
end

local function adopt(result, kind, verified)
  local s = get()
  if s.repo_root and result.repo_root and s.repo_root ~= result.repo_root then
    -- A different repo behind the endpoint: the previous session is dropped.
    log('session', { event = 'repo_root_changed' })
  end
  result.conn.reqs = result.conn.reqs or {}
  set({
    conn = result.conn,
    status = 'ready',
    kind = kind,
    verified = verified,
    verdict = result.verdict,
    repo_root = result.repo_root,
    attempt = 0,
    cwd = uv.cwd(),
  })
  local q = get().queue
  set({ queue = {} })
  for _, req in ipairs(q) do
    if not req.done then
      M._dispatch(req)
    end
  end
end

--- Run the whole connect sequence once. cb(status).
local function do_connect(cb)
  local valid, rejected = gather()
  set({ status = 'connecting', rejected = rejected })
  if #valid == 0 then
    set({ status = 'idle' })
    return cb('unavailable')
  end
  local results, pending, major_verdict = {}, #valid, nil
  local function done_one()
    pending = pending - 1
    if pending > 0 then
      return
    end
    local cwd = uv.fs_realpath(uv.cwd() or '.') or uv.cwd() or ''
    local sel = discovery.select(results, cwd)
    local function pick(c)
      for _, r in ipairs(results) do
        if r ~= c then
          close_conn(r.conn)
        end
      end
      adopt(c, sel.kind, sel.verified ~= false and c.repo_root ~= nil)
      cb('ready')
    end
    if #results == 0 then
      if major_verdict then
        set({ status = 'incompatible', verdict = major_verdict })
        notify_once(major_verdict.msg)
        return cb('incompatible')
      end
      set({ status = 'idle' })
      return cb('unavailable')
    end
    if sel.kind == 'multiple' then
      local items = sel.matches
      vim.ui.select(items, {
        prompt = 'lazyhub: several instances match this directory',
        format_item = function(item)
          return sanitize.oneline(item.repo_root or item.path, 200)
        end,
      }, function(choice)
        if choice then
          pick(choice)
        else
          for _, r in ipairs(results) do
            close_conn(r.conn)
          end
          set({ status = 'idle' })
          cb('cancelled')
        end
      end)
    elseif sel.kind == 'none' then
      -- Nothing matches cwd: keep the first for read-only status; writes are refused in dispatch.
      local first = results[1]
      for _, r in ipairs(results) do
        if r ~= first then
          close_conn(r.conn)
        end
      end
      adopt(first, 'none', false)
      cb('ready')
    else
      pick(sel.matches[1])
    end
  end
  for _, c in ipairs(valid) do
    probe(c, function(conn)
      on_conn_close(conn)
    end, function(result, reason, verdict)
      if result then
        results[#results + 1] = result
      elseif reason == 'major' then
        major_verdict = verdict
      end
      done_one()
    end)
  end
end

function M.connect(cb)
  local s = get()
  if s.status == 'ready' and s.conn and not s.conn.closed then
    if cb then
      vim.schedule(function()
        cb('ready')
      end)
    end
    return
  end
  if s.status == 'connecting' then
    set({ waiters = vim.list_extend(vim.list_slice(s.waiters or {}), { cb }) })
    return
  end
  if uv.os_uname().sysname == 'Windows_NT' then
    flush_queue({ code = 'unsupported', message = 'IPC is not available on Windows; use the CLI fallback' })
    if cb then
      cb('unsupported')
    end
    return
  end
  set({ waiters = { cb } })
  do_connect(function(result)
    local waiters = get().waiters or {}
    set({ waiters = {} })
    if result ~= 'ready' then
      local code = result == 'incompatible' and 'incompatible' or result == 'cancelled' and 'cancelled' or 'unavailable'
      local msg = code == 'incompatible' and (get().verdict and get().verdict.msg) or 'lazyhub is not running'
      flush_queue({ code = code, message = msg })
      if code == 'unavailable' then
        M._schedule_reconnect(false)
      end
    end
    for _, w in ipairs(waiters) do
      if w then
        w(result)
      end
    end
  end)
end

function schedule_reconnect(demanded)
  M._schedule_reconnect(demanded)
end

function M._schedule_reconnect(demanded)
  local s = get()
  if s.retry_timer or s.status == 'incompatible' then
    return
  end
  local attempt = s.attempt + 1
  if not backoff.should_retry(attempt, demanded) then
    return
  end
  local delay = backoff.delay(attempt, math.random)
  local timer = uv.new_timer()
  set({ attempt = attempt, retry_timer = timer })
  timer:start(delay, 0, function()
    timer:stop()
    if not timer:is_closing() then
      timer:close()
    end
    vim.schedule(function()
      set({ retry_timer = false })
      M.connect()
    end)
  end)
end

-- ─── Request dispatch ────────────────────────────────────────────────────────

--- Send a queued request on the adopted connection, enforcing the D3.9 rule.
function M._dispatch(req)
  local s = get()
  local conn = s.conn
  if not conn or conn.closed then
    return settle(req, nil, { code = 'disconnected', message = 'connection closed' })
  end
  local allowed = discovery.may_send(s.kind, req.type, protocol.is_write(req.type), protocol.STATUS_TYPES)
  if not allowed then
    return settle(req, nil, { code = 'repo_mismatch', message = 'no lazyhub instance is running for this repository' })
  end
  send(conn, req)
end

--- After a :cd, make sure the connection still belongs to the repo containing cwd.
local function cwd_still_matches(s)
  local cwd = uv.cwd()
  if s.cwd == cwd then
    return true
  end
  if s.repo_root and s.verified then
    local real = uv.fs_realpath(cwd or '.') or cwd or ''
    if not discovery.contains(s.repo_root, real) then
      return false
    end
  end
  set({ cwd = cwd })
  return true
end

function M.request(msg, cb, opts)
  local function fail(err)
    if cb then
      vim.schedule(function()
        cb(nil, err)
      end)
    end
  end
  if type(msg) ~= 'table' or type(msg.type) ~= 'string' or msg.type == '' then
    return fail({ code = 'bad_params', message = 'request needs a string type' })
  end
  local params = {}
  for k, v in pairs(msg) do
    if k ~= 'type' and k ~= 'id' and k ~= 'v' and k ~= 'auth' then
      params[k] = v
    end
  end
  local timeout_ms = (opts and opts.timeout_ms) or cfg().request_timeout_ms
  local s = get()
  if s.status == 'incompatible' then
    return fail({ code = 'incompatible', message = s.verdict and s.verdict.msg or 'protocol mismatch' })
  end
  if s.status == 'ready' and s.conn and not s.conn.closed and not cwd_still_matches(s) then
    local old = s.conn
    set({ conn = false, status = 'idle' })
    close_conn(old)
    fail_all(old, { code = 'disconnected', message = 'working directory changed repository' })
    s = get()
  end
  local req = new_req(msg.type, params, cb, timeout_ms)
  set({ demanded = true })
  if s.status == 'ready' and s.conn and not s.conn.closed then
    return M._dispatch(req)
  end
  set({ queue = vim.list_extend(vim.list_slice(s.queue), { req }) })
  if s.retry_timer then
    -- A caller is waiting now: do not sit out the backoff.
    s.retry_timer:stop()
    if not s.retry_timer:is_closing() then
      s.retry_timer:close()
    end
    set({ retry_timer = false, attempt = 0 })
  end
  M.connect()
end

function M.subscribe(fn)
  set({ listeners = vim.list_extend(vim.list_slice(get().listeners), { fn }) })
end

function M.status()
  local s = get()
  local v = s.verdict or {}
  return {
    status = s.status,
    kind = s.kind,
    verified = s.verified,
    version = v.version,
    minor = v.minor,
    writes = v.writes,
    write_methods = v.write_methods,
    legacy = v.legacy,
    repo_root = s.repo_root,
    level = v.level,
    msg = v.msg,
    capabilities = v.capabilities,
    rejected = s.rejected,
  }
end

function M.close()
  local s = get()
  if s.retry_timer and not s.retry_timer:is_closing() then
    s.retry_timer:stop()
    s.retry_timer:close()
  end
  if s.conn then
    close_conn(s.conn)
    fail_all(s.conn, { code = 'disconnected', message = 'closed' })
  end
  for _, req in ipairs(s.queue) do
    settle(req, nil, { code = 'cancelled', message = 'closed' })
  end
  state.update('ipc', function()
    return fresh()
  end)
end

return M
