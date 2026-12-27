-- A fake lazyhub IPC server on a real Unix socket, in the test process (uv pipe, NDJSON).
-- Everything lives under a temp directory handed in by the test.
local uv = vim.uv

local F = {}

--- opts:
---   path        socket path (the token is written to path .. '.token', 0600)
---   token       secret clients must send (default 'tok')
---   ping        table merged into the ping response, or false to answer ping like a pre-handshake app
---   handler     function(frame) -> table (reply fields) | false (stay silent) | string[] (raw chunks)
---   token_mode  octal mode for the token file (default 0600)
---   split_ms    when set, replies are written in two halves this many ms apart
function F.start(opts)
  local token = opts.token or 'tok'
  local self = { path = opts.path, frames = {}, conns = {}, token = token }

  -- sun_path is 104 bytes on macOS; a longer path would be silently truncated by older luv.
  assert(#opts.path < 100, 'test socket path too long: ' .. #opts.path)
  vim.fn.mkdir(vim.fs.dirname(opts.path), 'p', tonumber('700', 8))
  vim.uv.fs_chmod(vim.fs.dirname(opts.path), tonumber('700', 8))
  local tf = assert(io.open(opts.path .. '.token', 'w'))
  tf:write(token .. '\n')
  tf:close()
  uv.fs_chmod(opts.path .. '.token', opts.token_mode or tonumber('600', 8))

  local function default_ping()
    if opts.ping == false then
      return { pong = true, pid = 1 }
    end
    return vim.tbl_extend('force', {
      pong = true,
      pid = 1,
      version = '27.0.0',
      protocol = { major = 1, minor = 0 },
      capabilities = { 'ping', 'state' },
      writes = true,
      repo = { owner = 'o', name = 'n', root = opts.repo_root or '/nonexistent' },
    }, opts.ping or {})
  end

  local function write(conn, str)
    if opts.split_ms then
      local half = math.floor(#str / 2)
      conn:write(str:sub(1, half))
      vim.defer_fn(function()
        if not conn:is_closing() then
          conn:write(str:sub(half + 1))
        end
      end, opts.split_ms)
    else
      conn:write(str)
    end
  end

  local function reply(conn, frame)
    if frame.auth ~= token then
      return write(
        conn,
        vim.json.encode({ id = frame.id, ok = false, error = { code = 'unauthorized', message = 'request denied' } })
          .. '\n'
      )
    end
    local out
    if opts.handler then
      out = opts.handler(frame)
    end
    if out == false then
      return
    end
    if type(out) == 'table' and out[1] ~= nil then
      for _, raw in ipairs(out) do
        conn:write(raw)
      end
      return
    end
    if out == nil then
      if frame.type == 'ping' then
        out = default_ping()
      elseif frame.type == 'state' then
        out = { state = { repo = 'o/n', pane = 'prs', view = 'list' } }
      else
        out = { ok = true }
      end
    end
    out = vim.tbl_extend('force', { id = frame.id }, out)
    write(conn, vim.json.encode(out) .. '\n')
  end

  local server = uv.new_pipe(false)
  assert(server:bind(opts.path))
  uv.fs_chmod(opts.path, tonumber('600', 8))
  server:listen(16, function()
    local conn = uv.new_pipe(false)
    server:accept(conn)
    self.conns[#self.conns + 1] = conn
    local buf = ''
    conn:read_start(function(err, data)
      if err or not data then
        if not conn:is_closing() then
          conn:close()
        end
        return
      end
      buf = buf .. data
      while true do
        local nl = buf:find('\n', 1, true)
        if not nl then
          break
        end
        local line = buf:sub(1, nl - 1)
        buf = buf:sub(nl + 1)
        local ok, frame = pcall(vim.json.decode, line)
        if ok and type(frame) == 'table' then
          self.frames[#self.frames + 1] = frame
          reply(conn, frame)
        end
      end
    end)
  end)

  function self.stop()
    for _, c in ipairs(self.conns) do
      if not c:is_closing() then
        c:close()
      end
    end
    if not server:is_closing() then
      server:close()
    end
    os.remove(opts.path)
  end

  --- Frames of a given type that carried a valid token.
  function self.of_type(t)
    local out = {}
    for _, f in ipairs(self.frames) do
      if f.type == t then
        out[#out + 1] = f
      end
    end
    return out
  end

  return self
end

return F
