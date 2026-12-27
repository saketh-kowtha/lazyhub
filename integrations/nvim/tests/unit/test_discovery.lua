local eq = MiniTest.expect.equality
local d = require('lazyhub.core.discovery')
local pr = require('lazyhub.core.protocol')

local T = MiniTest.new_set()

local UID = 501
local function sock(o)
  return vim.tbl_extend('force', { type = 'socket', uid = UID, mode = 32768 + 384 }, o or {})
end
local function tok(o)
  return vim.tbl_extend('force', { type = 'file', uid = UID, mode = 33152 }, o or {}) -- 0100600
end

T['socket_names: only ipc-<pid>.sock, sorted'] = function()
  eq(
    d.socket_names({ 'ipc-2.sock', 'ipc-10.sock.token', 'x', 'ipc-abc.sock', 'ipc-1.sock', '../ipc-3.sock' }),
    { 'ipc-1.sock', 'ipc-2.sock' }
  )
end

T['check_file: accepts a private socket and a 0600 token'] = function()
  eq(d.check_file(sock(), UID, 'socket'), true)
  eq(d.check_file(tok(), UID, 'token'), true)
end

T['check_file: rejections carry a reason'] = function()
  eq({ d.check_file(nil, UID, 'token') }, { false, 'missing' })
  eq({ d.check_file(tok({ type = 'link' }), UID, 'token') }, { false, 'symlink' })
  eq({ d.check_file(tok({ is_symlink = true }), UID, 'token') }, { false, 'symlink' })
  eq({ d.check_file(tok({ uid = 0 }), UID, 'token') }, { false, 'wrong_owner' })
  eq({ d.check_file(tok({ mode = 33188 }), UID, 'token') }, { false, 'bad_mode' }) -- 0644
  eq({ d.check_file(tok({ mode = 33152 + 8 }), UID, 'token') }, { false, 'bad_mode' }) -- 0610
  eq({ d.check_file(tok({ mode = 33024 }), UID, 'token') }, { false, 'bad_mode' }) -- 0400 is not 0600
  eq({ d.check_file(tok({ type = 'directory' }), UID, 'token') }, { false, 'not_a_file' })
  eq({ d.check_file(sock({ type = 'file' }), UID, 'socket') }, { false, 'not_a_socket' })
  eq({ d.check_file(sock({ mode = 32768 + 493 }), UID, 'socket') }, { false, 'bad_mode' }) -- 0755
  eq({ d.check_file({ type = 'directory', uid = UID, mode = 16877 }, UID, 'dir') }, { false, 'bad_mode' }) -- 0755
  eq({ d.check_file({ type = 'directory', uid = UID, mode = 16832 }, UID, 'dir') }, { true }) -- 0700
end

T['validate/partition: needs both socket and token'] = function()
  local good = { path = '/r/ipc-1.sock', sock = sock(), token = tok() }
  local no_tok = { path = '/r/ipc-2.sock', sock = sock(), token = nil }
  local bad_tok = { path = '/r/ipc-3.sock', sock = sock(), token = tok({ mode = 33188 }) }
  local foreign = { path = '/r/ipc-4.sock', sock = sock({ uid = 0 }), token = tok() }
  local valid, rejected = d.partition({ good, no_tok, bad_tok, foreign }, UID)
  eq(#valid, 1)
  eq(valid[1].path, '/r/ipc-1.sock')
  eq(rejected, {
    { path = '/r/ipc-2.sock', reason = 'token_missing' },
    { path = '/r/ipc-3.sock', reason = 'token_bad_mode' },
    { path = '/r/ipc-4.sock', reason = 'socket_wrong_owner' },
  })
end

T['contains: path boundary, not string prefix'] = function()
  eq(d.contains('/work/app', '/work/app'), true)
  eq(d.contains('/work/app', '/work/app/src/x'), true)
  eq(d.contains('/work/app', '/work/application'), false)
  eq(d.contains('/work/app/', '/work/app/src'), true)
  eq(d.contains('/', '/x'), true)
  eq(d.contains(nil, '/x'), false)
end

T['select: single match by repo root'] = function()
  local sel = d.select({ { path = 'a', repo_root = '/w/a' }, { path = 'b', repo_root = '/w/b' } }, '/w/b/src')
  eq(sel.kind, 'single')
  eq(sel.matches[1].path, 'b')
end

T['select: several matches, deepest root first'] = function()
  local sel = d.select({
    { path = 'outer', repo_root = '/w' },
    { path = 'inner', repo_root = '/w/mono/pkg' },
  }, '/w/mono/pkg/src')
  eq(sel.kind, 'multiple')
  eq(sel.matches[1].path, 'inner')
end

T['select: no match is none (read-only status)'] = function()
  eq(d.select({ { path = 'a', repo_root = '/w/a' } }, '/elsewhere').kind, 'none')
  eq(d.select({}, '/x').kind, 'none')
end

T['select: a lone legacy server is the only target, unverified'] = function()
  local sel = d.select({ { path = 'old' } }, '/anywhere')
  eq(sel.kind, 'single')
  eq(sel.verified, false)
end

T['select: several legacy servers are reads only'] = function()
  eq(d.select({ { path = 'o1' }, { path = 'o2' } }, '/x').kind, 'unverified')
end

T['select: a verified match beats legacy servers'] = function()
  local sel = d.select({ { path = 'old' }, { path = 'new', repo_root = '/w' } }, '/w/x')
  eq(sel.kind, 'single')
  eq(sel.matches[1].path, 'new')
  eq(sel.verified, nil)
end

T['may_send: writes are never sent to a non-matching instance (D3.9)'] = function()
  local function may(kind, t)
    return d.may_send(kind, t, pr.is_write(t), pr.STATUS_TYPES)
  end
  eq(may('single', 'reply-thread'), true)
  eq(may('multiple', 'review-submit'), true)
  eq(may('none', 'reply-thread'), false)
  eq(may('none', 'review-comments'), false)
  eq(may('none', 'state'), true)
  eq(may('none', 'ping'), true)
  eq(may('unverified', 'resolve-thread'), false)
  eq(may('unverified', 'review-comments'), true)
end

return T
