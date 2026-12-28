local eq = MiniTest.expect.equality
local target = require('lazyhub.core.target')

local T = MiniTest.new_set()

T['parse: no args opens the current repository'] = function()
  eq(target.parse({}), { path = nil, line = nil })
  eq(target.action(target.parse({}), nil), 'repo')
end

T['parse: path, path line and path:line'] = function()
  eq(target.parse({ '.' }), { path = '.', line = nil })
  eq(target.parse({ 'src/app.js', '42' }), { path = 'src/app.js', line = 42 })
  eq(target.parse({ 'src/app.js:42' }), { path = 'src/app.js', line = 42 })
  -- a name that is only digits after the colon prefix stays a path
  eq(target.parse({ ':42' }), { path = ':42', line = nil })
end

T['parse: rejects bad lines and too many words'] = function()
  for _, bad in ipairs({ { 'a', '0' }, { 'a', '-3' }, { 'a', 'x' }, { 'a', '1', '2' }, { '' }, { 'a\nb' } }) do
    local t, msg = target.parse(bad)
    eq(t, nil)
    eq(type(msg), 'string')
  end
end

T['action: directory -> repo, file -> file or line, missing -> error'] = function()
  eq(target.action({ path = '.' }, 'directory'), 'repo')
  eq(target.action({ path = 'a.js' }, 'file'), 'file')
  eq(target.action({ path = 'a.js', line = 3 }, 'file'), 'line')
  local a, msg = target.action({ path = 'dir', line = 3 }, 'directory')
  eq(a, nil)
  eq(msg:find('needs a file') ~= nil, true)
  a, msg = target.action({ path = 'nope' }, nil)
  eq(a, nil)
  eq(msg, 'no such file or directory')
end

return T
