local eq = MiniTest.expect.equality
local p = require('lazyhub.core.paths')

local T = MiniTest.new_set()

T['is_safe_rel: accepts normal repo paths'] = function()
  for _, ok in ipairs({
    'a.lua',
    'src/ipc.js',
    'dir/sub dir/file name.txt',
    '.github/workflows/ci.yml',
    'a..b/c',
    '~tilde',
  }) do
    eq(p.is_safe_rel(ok), true)
  end
end

T['is_safe_rel: rejects hostile paths'] = function()
  local bad = {
    '',
    '/etc/passwd',
    '../x',
    'a/../../x',
    'a/..',
    '..',
    'a\\b',
    'C:\\x',
    'c:/x',
    'a\0b',
    'a\nb',
    'a\27[31m',
    'a\127',
    ('x'):rep(5000),
  }
  for _, b in ipairs(bad) do
    eq(p.is_safe_rel(b), false)
  end
  eq(p.is_safe_rel(nil), false)
  eq(p.is_safe_rel(12), false)
  eq(p.is_safe_rel({}), false)
end

T['join_under: joins and normalises'] = function()
  eq(p.join_under('/repo', 'a/./b//c.lua'), '/repo/a/b/c.lua')
  eq(p.join_under('/repo/', 'x.lua'), '/repo/x.lua')
end

T['join_under: refuses escapes and bad roots'] = function()
  local r, e = p.join_under('/repo', '../etc/passwd')
  eq(r, nil)
  eq(e, 'unsafe_path')
  r, e = p.join_under('relative', 'x')
  eq(e, 'root_not_absolute')
  r, e = p.join_under('/repo', '.')
  eq(e, 'unsafe_path')
end

T['within: prefix must end at a path boundary'] = function()
  eq(p.within('/repo', '/repo'), true)
  eq(p.within('/repo', '/repo/a/b'), true)
  eq(p.within('/repo/', '/repo/a'), true)
  eq(p.within('/repo', '/repository'), false)
  eq(p.within('/repo', '/other'), false)
  eq(p.within('/', '/anything'), true)
  eq(p.within('', '/x'), false)
  eq(p.within('/repo', nil), false)
end

T['within: a realpath that left the root is rejected (symlink escape)'] = function()
  -- The shell passes realpath()s; a symlink pointing outside resolves outside the root.
  eq(p.within('/repo', '/tmp/secret'), false)
end

return T
