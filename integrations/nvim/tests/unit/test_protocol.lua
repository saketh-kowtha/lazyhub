local eq = MiniTest.expect.equality
local pr = require('lazyhub.core.protocol')

local T = MiniTest.new_set()

T['envelope: reserved keys cannot be overridden by params'] = function()
  local e = pr.envelope('7', 'state', { id = 'evil', v = 99, auth = 'x', type = 'x', prNumber = 3 }, 'tok')
  eq(e, { id = '7', v = 1, auth = 'tok', type = 'state', prNumber = 3 })
end

T['encode/decode round trip, newline terminated'] = function()
  local line = pr.encode({ id = '1', type = 'ping' })
  eq(line:sub(-1), '\n')
  eq(pr.decode(line:sub(1, -2)), { id = '1', type = 'ping' })
end

T['decode: rejects non-objects and garbage'] = function()
  eq(select(2, pr.decode('')), 'empty')
  eq(select(2, pr.decode('{nope')), 'malformed')
  eq(select(2, pr.decode('42')), 'malformed')
  eq(select(2, pr.decode('"str"')), 'malformed')
  eq(select(2, pr.decode(nil)), 'empty')
end

T['split: whole frames, partial tail, blank lines'] = function()
  local buf, frames, over = pr.split('', '{"a":1}\n\n{"b":2}\n{"c"')
  eq(frames, { '{"a":1}', '{"b":2}' })
  eq(buf, '{"c"')
  eq(over, false)
  buf, frames = pr.split(buf, ':3}\n')
  eq(frames, { '{"c":3}' })
  eq(buf, '')
end

T['split: byte-at-a-time chunks reassemble'] = function()
  local msg = '{"id":"1","ok":true}\n'
  local buf, all = '', {}
  for i = 1, #msg do
    local frames
    buf, frames = pr.split(buf, msg:sub(i, i))
    vim.list_extend(all, frames)
  end
  eq(all, { '{"id":"1","ok":true}' })
end

T['split: oversize frame and oversize tail overflow'] = function()
  local _, _, over = pr.split('', ('x'):rep(50) .. '\n', 10)
  eq(over, true)
  _, _, over = pr.split('', ('x'):rep(50), 10)
  eq(over, true)
  _, _, over = pr.split('', ('x'):rep(10) .. '\n', 10)
  eq(over, false)
end

T['frame_error: success, D2 shape, legacy shapes, unknown code'] = function()
  eq(pr.frame_error({ id = '1', pong = true }), nil)
  eq(pr.frame_error({ id = '1', ok = true, data = {} }), nil)
  eq(
    pr.frame_error({ ok = false, error = { code = 'writes_disabled', message = 'off' } }),
    { code = 'writes_disabled', message = 'off' }
  )
  eq(pr.frame_error({ error = 'boom' }), { code = 'internal', message = 'boom' })
  eq(pr.frame_error({ ok = false, error = { code = 'made_up', message = 'm' } }).code, 'internal')
  eq(pr.frame_error({ ok = false }).code, 'internal')
  eq(pr.frame_error(nil).code, 'internal')
end

T['compat: legacy server without protocol'] = function()
  local v = pr.compat({ pong = true, pid = 1 })
  eq(v.ok, true)
  eq(v.legacy, true)
  eq(v.level, 'legacy')
  eq(pr.has_capability(v, 'anything'), true)
end

T['compat: matching major, capabilities gate'] = function()
  local v = pr.compat({
    version = '27.1.0',
    protocol = { major = 1, minor = 3 },
    capabilities = { 'ping', 'prs-list' },
    writes = true,
    repo = { owner = 'o', name = 'n', root = '/r' },
  })
  eq(v.ok, true)
  eq(v.minor, 3)
  eq(v.writes, true)
  eq(v.repo.root, '/r')
  eq(pr.has_capability(v, 'prs-list'), true)
  eq(pr.has_capability(v, 'checks'), false)
end

T['compat: newer app major tells the user to upgrade the plugin'] = function()
  local v = pr.compat({ protocol = { major = 2, minor = 0 } })
  eq(v.ok, false)
  eq(v.level, 'major')
  eq(v.side, 'plugin')
  eq(v.msg:find('upgrade the lazyhub.nvim plugin', 1, true) ~= nil, true)
  eq(pr.has_capability(v, 'ping'), false)
end

T['compat: older app major tells the user to upgrade the app'] = function()
  local v = pr.compat({ protocol = { major = 0, minor = 9 } })
  eq(v.side, 'app')
  eq(v.msg:find('upgrade the lazyhub app', 1, true) ~= nil, true)
end

T['compat: invalid pings'] = function()
  eq(pr.compat(nil).level, 'invalid')
  eq(pr.compat('x').level, 'invalid')
  eq(pr.compat({ protocol = 'x' }).level, 'invalid')
  eq(pr.compat({ protocol = { major = 'a' } }).level, 'invalid')
end

T['is_write: gating set'] = function()
  eq(pr.is_write('reply-thread'), true)
  eq(pr.is_write('review-submit'), true)
  eq(pr.is_write('state'), false)
  eq(pr.is_write('ping'), false)
end

T['compat: ping.writeMethods becomes a set; write_allowed gates on it'] = function()
  local v = pr.compat({
    protocol = { major = 1, minor = 3 },
    capabilities = { 'ping' },
    writes = true,
    writeMethods = { 'review-submit', 5 },
  })
  eq(v.write_methods, { ['review-submit'] = true })
  eq(pr.write_allowed(v.write_methods, 'review-submit'), true)
  eq(pr.write_allowed(v.write_methods, 'reviewers-request'), false)
  local off = pr.compat({ protocol = { major = 1, minor = 3 }, writes = false, writeMethods = {} })
  eq(pr.write_allowed(off.write_methods, 'review-submit'), false)
  -- an older app does not report the list: the server gate decides
  local old = pr.compat({ protocol = { major = 1, minor = 2 }, writes = true })
  eq(old.write_methods, nil)
  eq(pr.write_allowed(old.write_methods, 'review-submit'), true)
end

T['error codes include stale'] = function()
  eq(pr.ERROR_CODES.stale, true)
end

return T
