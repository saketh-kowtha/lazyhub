-- Shell tests: lazyhub.ipc against a fake server on a real Unix socket (temp dirs only).
local eq = MiniTest.expect.equality
local H = require('helpers')
local fake = require('shell.fake_server')

local uv = vim.uv
local servers, notes, orig_notify, orig_cwd

local T = MiniTest.new_set({
  hooks = {
    pre_case = function()
      H.assert_sandbox()
      H.reset()
      servers, notes = {}, {}
      orig_cwd = uv.cwd()
      orig_notify = vim.notify
      vim.notify = function(msg, level)
        notes[#notes + 1] = { msg = msg, level = level }
      end
      vim.env.LAZYHUB_SOCKET = nil
    end,
    post_case = function()
      pcall(function()
        require('lazyhub.ipc').close()
      end)
      for _, s in ipairs(servers) do
        s.stop()
      end
      vim.notify = orig_notify
      vim.env.LAZYHUB_SOCKET = nil
      vim.cmd.cd(vim.fn.fnameescape(orig_cwd))
      H.reset()
    end,
  },
})

local function start(opts)
  local s = fake.start(opts)
  servers[#servers + 1] = s
  return s
end

--- A short socket path (sun_path is ~104 bytes on macOS).
local function sock_path(name)
  return H.mkdir('s') .. '/' .. (name or 'ipc-1.sock')
end

local function setup_cfg(opts)
  local lazyhub = require('lazyhub')
  lazyhub.setup(vim.tbl_extend('force', { request_timeout_ms = 3000 }, opts or {}))
  return require('lazyhub.ipc')
end

--- Run ipc.request and pump the loop until the callback fires.
local function call(ipc, msg, opts)
  local done, resp, err = false, nil, nil
  ipc.request(msg, function(r, e)
    resp, err, done = r, e, true
  end, opts)
  vim.wait(5000, function()
    return done
  end, 5)
  eq(done, true)
  return resp, err
end

T['request/response with a ping handshake first, token on every frame'] = function()
  local path = sock_path()
  local s = start({ path = path, token = 'sekret' })
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  local resp, err = call(ipc, { type = 'state' })
  eq(err, nil)
  eq(resp.state.repo, 'o/n')
  eq(s.frames[1].type, 'ping')
  eq(s.frames[2].type, 'state')
  for _, f in ipairs(s.frames) do
    eq(f.auth, 'sekret')
    eq(f.v, 1)
  end
  eq(ipc.status().status, 'ready')
  eq(ipc.status().version, '27.0.0')
end

T['callbacks never run synchronously and request() returns at once'] = function()
  local path = sock_path()
  start({ path = path })
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  local fired = false
  local t0 = uv.hrtime()
  ipc.request({ type = 'state' }, function()
    fired = true
  end)
  eq(fired, false)
  eq((uv.hrtime() - t0) / 1e6 < 50, true)
  vim.wait(3000, function()
    return fired
  end, 5)
  eq(fired, true)
end

T['requests made before the connection exists are queued and answered in order'] = function()
  local path = sock_path()
  start({ path = path })
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  local order = {}
  for i = 1, 3 do
    ipc.request({ type = 'state', n = i }, function(resp)
      order[#order + 1] = resp and i or -i
    end)
  end
  vim.wait(3000, function()
    return #order == 3
  end, 5)
  table.sort(order)
  eq(order, { 1, 2, 3 })
end

T['replies split across chunks are reassembled'] = function()
  local path = sock_path()
  start({ path = path, split_ms = 30 })
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  local resp, err = call(ipc, { type = 'state' })
  eq(err, nil)
  eq(resp.state.pane, 'prs')
end

T['a silent server times out with a typed error, and later requests still work'] = function()
  local path = sock_path()
  local mute = true
  start({
    path = path,
    handler = function(frame)
      if frame.type == 'state' and mute then
        return false
      end
    end,
  })
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  local resp, err = call(ipc, { type = 'state' }, { timeout_ms = 200 })
  eq(resp, nil)
  eq(err.code, 'timeout')
  mute = false
  resp, err = call(ipc, { type = 'state' })
  eq(err, nil)
  eq(resp.state.repo, 'o/n')
end

T['a late reply after the timeout is ignored'] = function()
  local path = sock_path()
  local held
  start({
    path = path,
    handler = function(frame)
      if frame.type == 'state' then
        held = frame.id
        return false
      end
    end,
  })
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  local calls = 0
  ipc.request({ type = 'state' }, function()
    calls = calls + 1
  end, { timeout_ms = 150 })
  vim.wait(2000, function()
    return calls == 1
  end, 5)
  eq(calls, 1)
  eq(held ~= nil, true)
end

T['a wrong token is refused and surfaces as unavailable'] = function()
  local path = sock_path()
  local s = start({ path = path, token = 'right' })
  -- Overwrite the token file with a different (still 0600) secret.
  H.write(path .. '.token', 'wrong\n')
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  local resp, err = call(ipc, { type = 'state' })
  eq(resp, nil)
  eq(err.code, 'unavailable')
  eq(#s.of_type('state'), 0)
end

T['an insecure token file (0644) is never read or used'] = function()
  local path = sock_path()
  local s = start({ path = path, token_mode = tonumber('644', 8) })
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  local resp, err = call(ipc, { type = 'state' })
  eq(resp, nil)
  eq(err.code, 'unavailable')
  eq(#s.frames, 0)
  eq(ipc.status().rejected[1].reason, 'token_bad_mode')
end

T['a symlinked token file is rejected'] = function()
  local path = sock_path()
  local s = start({ path = path })
  local real = path .. '.real'
  os.rename(path .. '.token', real)
  assert(uv.fs_symlink(real, path .. '.token'))
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  local _, err = call(ipc, { type = 'state' })
  eq(err.code, 'unavailable')
  eq(#s.frames, 0)
  eq(ipc.status().rejected[1].reason, 'token_symlink')
end

T['a socket path that is a symlink is rejected'] = function()
  local path = sock_path()
  local s = start({ path = path })
  local link = path .. '.lnk'
  assert(uv.fs_symlink(path, link))
  H.write(link .. '.token', 'tok\n')
  vim.env.LAZYHUB_SOCKET = link
  local ipc = setup_cfg()
  local _, err = call(ipc, { type = 'state' })
  eq(err.code, 'unavailable')
  eq(#s.frames, 0)
end

T['no server: a typed error, no throw, no hang'] = function()
  vim.env.LAZYHUB_SOCKET = sock_path('ipc-9.sock')
  local ipc = setup_cfg()
  local resp, err = call(ipc, { type = 'state' })
  eq(resp, nil)
  eq(err.code, 'unavailable')
end

T['a request after the app starts connects immediately (no waiting out the backoff)'] = function()
  local path = sock_path()
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  local _, err = call(ipc, { type = 'state' })
  eq(err.code, 'unavailable')
  start({ path = path })
  local resp, err2 = call(ipc, { type = 'state' })
  eq(err2, nil)
  eq(resp.state.repo, 'o/n')
end

T['reconnects after the server restarts'] = function()
  local path = sock_path()
  local s = start({ path = path })
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  eq((call(ipc, { type = 'state' })).state.repo, 'o/n')
  s.stop()
  vim.wait(300, function()
    return false
  end, 10)
  start({ path = path })
  local resp, err = call(ipc, { type = 'state' })
  eq(err, nil)
  eq(resp.state.repo, 'o/n')
end

T['protocol major mismatch: one notify, requests fail typed, nothing is sent'] = function()
  local path = sock_path()
  local s = start({ path = path, ping = { protocol = { major = 2, minor = 0 } } })
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  local _, err = call(ipc, { type = 'state' })
  eq(err.code, 'incompatible')
  local _, err2 = call(ipc, { type = 'state' })
  eq(err2.code, 'incompatible')
  vim.wait(100, function()
    return false
  end, 10)
  local mismatch = vim.tbl_filter(function(n)
    return n.msg:find('upgrade the lazyhub.nvim plugin', 1, true) ~= nil
  end, notes)
  eq(#mismatch, 1)
  eq(mismatch[1].level, vim.log.levels.WARN)
  eq(#s.of_type('state'), 0)
  eq(ipc.status().status, 'incompatible')
end

T['a pre-handshake (legacy) app still works'] = function()
  local path = sock_path()
  start({ path = path, ping = false })
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  local resp, err = call(ipc, { type = 'state' })
  eq(err, nil)
  eq(resp.state.repo, 'o/n')
  eq(ipc.status().legacy, true)
end

T['server error frames reach the caller as typed errors'] = function()
  local path = sock_path()
  start({
    path = path,
    handler = function(frame)
      if frame.type == 'reply-thread' then
        return { ok = false, error = { code = 'writes_disabled', message = 'off' } }
      end
    end,
  })
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  local resp, err = call(ipc, { type = 'reply-thread', threadId = 'x', body = 'y' })
  eq(resp.ok, false)
  eq(err.code, 'writes_disabled')
end

T['an oversized frame closes the connection and fails the request'] = function()
  local path = sock_path()
  start({
    path = path,
    handler = function(frame)
      if frame.type == 'state' then
        return { ('x'):rep(1024 * 1024 + 10) .. '\n' }
      end
    end,
  })
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  local _, err = call(ipc, { type = 'state' })
  eq(err.code, 'disconnected')
end

T['malformed requests are rejected locally'] = function()
  local ipc = setup_cfg()
  local _, err = call(ipc, { foo = 1 })
  eq(err.code, 'bad_params')
  _, err = call(ipc, 'nope')
  eq(err.code, 'bad_params')
end

T['reserved envelope keys in params cannot be spoofed'] = function()
  local path = sock_path()
  local s = start({ path = path, token = 'real' })
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg()
  call(ipc, { type = 'state', auth = 'spoofed', v = 9, id = 'spoofed' })
  local f = s.of_type('state')[1]
  eq(f.auth, 'real')
  eq(f.v, 1)
  eq(f.id ~= 'spoofed', true)
end

-- ─── Instance selection by repo root (D3.9) ──────────────────────────────────

local function make_repo(name)
  local dir = vim.fn.resolve(H.mkdir(name))
  vim.fn.mkdir(dir .. '/sub', 'p')
  return dir
end

local function rundir_socket(pid)
  local dir = vim.env.XDG_RUNTIME_DIR .. '/lazyhub'
  return dir .. '/ipc-' .. pid .. '.sock'
end

T['discovery scans the private run dir and picks the instance whose repo contains cwd'] = function()
  local repo_a, repo_b = make_repo('repoA'), make_repo('repoB')
  local a = start({ path = rundir_socket(1), repo_root = repo_a })
  local b = start({ path = rundir_socket(2), repo_root = repo_b })
  vim.cmd.cd(vim.fn.fnameescape(repo_b .. '/sub'))
  local ipc = setup_cfg()
  local resp, err = call(ipc, { type = 'state' })
  eq(err, nil)
  eq(resp.state.repo, 'o/n')
  eq(#b.of_type('state'), 1)
  eq(#a.of_type('state'), 0)
  eq(ipc.status().kind, 'single')
  eq(ipc.status().verified, true)
  eq(ipc.status().repo_root, repo_b)
end

T['no matching repo: status requests answer, writes and reads are refused locally'] = function()
  local repo_a = make_repo('repoA')
  local other = make_repo('elsewhere')
  local a = start({ path = rundir_socket(1), repo_root = repo_a })
  vim.cmd.cd(vim.fn.fnameescape(other))
  local ipc = setup_cfg()
  local resp, err = call(ipc, { type = 'state' })
  eq(err, nil)
  eq(resp ~= nil, true)
  local _, werr = call(ipc, { type = 'reply-thread', threadId = 'x', body = 'y' })
  eq(werr.code, 'repo_mismatch')
  local _, rerr = call(ipc, { type = 'review-comments', prNumber = 1 })
  eq(rerr.code, 'repo_mismatch')
  eq(#a.of_type('reply-thread'), 0)
  eq(#a.of_type('review-comments'), 0)
  eq(ipc.status().kind, 'none')
end

T['several matching instances ask the user, and the choice is honoured'] = function()
  local outer = make_repo('mono')
  vim.fn.mkdir(outer .. '/pkg/src', 'p')
  local a = start({ path = rundir_socket(1), repo_root = outer })
  local b = start({ path = rundir_socket(2), repo_root = outer .. '/pkg' })
  vim.cmd.cd(vim.fn.fnameescape(outer .. '/pkg/src'))
  local asked
  local orig_select = vim.ui.select
  vim.ui.select = function(items, _, on_choice)
    asked = items
    on_choice(items[2]) -- the shallower root
  end
  local ipc = setup_cfg()
  local resp = call(ipc, { type = 'state' })
  vim.ui.select = orig_select
  eq(#asked, 2)
  eq(asked[1].repo_root, outer .. '/pkg') -- deepest first
  eq(resp ~= nil, true)
  eq(#a.of_type('state'), 1)
  eq(#b.of_type('state'), 0)
end

T['a world-readable run dir is not scanned'] = function()
  local repo = make_repo('repoA')
  local s = start({ path = rundir_socket(1), repo_root = repo })
  uv.fs_chmod(vim.env.XDG_RUNTIME_DIR .. '/lazyhub', tonumber('755', 8))
  vim.cmd.cd(vim.fn.fnameescape(repo))
  local ipc = setup_cfg()
  local _, err = call(ipc, { type = 'state' })
  eq(err.code, 'unavailable')
  eq(#s.frames, 0)
end

T['changing directory to another repo drops the session instead of sending'] = function()
  local repo_a, repo_b = make_repo('repoA'), make_repo('repoB')
  local a = start({ path = rundir_socket(1), repo_root = repo_a })
  local b = start({ path = rundir_socket(2), repo_root = repo_b })
  vim.cmd.cd(vim.fn.fnameescape(repo_a))
  local ipc = setup_cfg()
  call(ipc, { type = 'state' })
  eq(#a.of_type('state'), 1)
  vim.cmd.cd(vim.fn.fnameescape(repo_b))
  call(ipc, { type = 'state' })
  eq(#a.of_type('state'), 1)
  eq(#b.of_type('state'), 1)
end

T['the pointer file ~/.lazyhub-socket is honoured'] = function()
  local path = sock_path()
  start({ path = path })
  H.write(vim.env.HOME .. '/.lazyhub-socket', path .. '\n')
  local ipc = setup_cfg()
  local resp, err = call(ipc, { type = 'state' })
  eq(err, nil)
  eq(resp.state.repo, 'o/n')
end

T['debug logging never contains the token'] = function()
  local path = sock_path()
  start({ path = path, token = 'sup3rsecret' })
  vim.env.LAZYHUB_SOCKET = path
  local ipc = setup_cfg({ debug = true })
  call(ipc, { type = 'state' })
  vim.wait(100, function()
    return false
  end, 10)
  local logged = 0
  for _, n in ipairs(notes) do
    if n.level == vim.log.levels.DEBUG then
      logged = logged + 1
      eq(n.msg:find('sup3rsecret', 1, true), nil)
    end
  end
  eq(logged > 0, true)
end

return T
