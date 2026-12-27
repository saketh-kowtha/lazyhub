local eq = MiniTest.expect.equality
local s = require('lazyhub.core.safety')

local T = MiniTest.new_set()

T['valid_ref accepts branch names and SHAs'] = function()
  for _, ok in ipairs({
    'main',
    'feat/716-p7',
    'release/27.0.0',
    'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
    'user_name/topic.v2',
  }) do
    eq(s.valid_ref(ok), true)
  end
end

T['valid_ref rejects anything that could be an option, a range or an expression'] = function()
  for _, bad in ipairs({
    '',
    '-rf',
    '--output=/x',
    'a..b',
    'a...b',
    '/abs',
    'trail/',
    'a//b',
    'a b',
    'a;b',
    'a|b',
    'a`b`',
    'a$(b)',
    'a\nb',
    'a\0b',
    'a\\b',
    'a:b',
    'a~1',
    'a^',
    'a?',
    'a*',
    'a[0]',
    'x.lock',
    'dot.',
    string.rep('a', 201),
  }) do
    eq({ bad, s.valid_ref(bad) }, { bad, false })
  end
  eq(s.valid_ref(nil), false)
  eq(s.valid_ref(12), false)
  eq(s.valid_ref({}), false)
end

T['diffview_range joins validated refs only'] = function()
  eq(s.diffview_range('main', 'abc123'), 'origin/main...abc123')
  eq(s.diffview_range('feat/x', 'a1b2'), 'origin/feat/x...a1b2')
  eq(select(2, s.diffview_range('--evil', 'abc')), 'bad_base_ref')
  eq(select(2, s.diffview_range('main', 'a;b')), 'bad_head_ref')
  eq(select(2, s.diffview_range(nil, 'abc')), 'bad_base_ref')
  eq(select(2, s.diffview_range('main', nil)), 'bad_head_ref')
end

T['open_plan: repo-relative paths are joined under the root'] = function()
  eq(s.open_plan('/repo', 'src/a.lua'), '/repo/src/a.lua')
  eq(s.open_plan('/repo/', './src//a.lua'), '/repo/src/a.lua')
end

T['open_plan: absolute paths must already be inside the root'] = function()
  eq(s.open_plan('/repo', '/repo/src/a.lua'), '/repo/src/a.lua')
  eq(s.open_plan('/repo', '/repo//src/./a.lua'), '/repo/src/a.lua')
  eq(select(2, s.open_plan('/repo', '/etc/passwd')), 'outside_repo')
  eq(select(2, s.open_plan('/repo', '/repository/x')), 'outside_repo') -- prefix, not a child
  eq(select(2, s.open_plan('/repo', '/repo')), 'outside_repo')
  eq(select(2, s.open_plan('/repo', '/repo/../etc/passwd')), 'unsafe_path')
end

T['open_plan: hostile input is refused'] = function()
  for _, bad in ipairs({ '', '../x', 'a/../../x', 'a\\b', 'a\0b', 'a\nb', '/repo/a\0b', '/repo/a\\b' }) do
    local r = s.open_plan('/repo', bad)
    eq({ bad, r }, { bad, nil })
  end
  eq(select(2, s.open_plan('relative', 'a')), 'no_repo_root')
  eq(select(2, s.open_plan(nil, 'a')), 'no_repo_root')
  eq(s.open_plan('/repo', nil), nil)
  eq(s.open_plan('/repo', string.rep('a', 5000)), nil)
end

T['verify_open: the resolved target must stay in the resolved root'] = function()
  eq(s.verify_open('/repo', '/repo/src/a.lua'), true)
  local ok, why = s.verify_open('/repo', '/elsewhere/secret') -- a symlink that resolved outside
  eq({ ok, why }, { false, 'outside_repo' })
  ok, why = s.verify_open('/repo', nil) -- realpath failed
  eq({ ok, why }, { false, 'not_found' })
  ok, why = s.verify_open('/repo', '/repo')
  eq({ ok, why }, { false, 'outside_repo' })
  ok, why = s.verify_open('/repo', '/repository/x')
  eq({ ok, why }, { false, 'outside_repo' })
end

T['rel_under gives the repo-relative path or nil'] = function()
  eq(s.rel_under('/repo', '/repo/src/a.lua'), 'src/a.lua')
  eq(s.rel_under('/repo/', '/repo/a.lua'), 'a.lua')
  eq(s.rel_under('/repo', '/other/a.lua'), nil)
  eq(s.rel_under('/repo', '/repo'), nil)
  eq(s.rel_under('/repo', nil), nil)
end

T['clamp_line keeps cursor input sane'] = function()
  eq(s.clamp_line(5, 100), 5)
  eq(s.clamp_line(500, 100), 100)
  eq(s.clamp_line(0, 100), 1)
  eq(s.clamp_line(-3, 100), 1)
  eq(s.clamp_line(nil, 100), 1)
  eq(s.clamp_line(0 / 0, 100), 1)
  eq(s.clamp_line(2 ^ 40, 10), 10)
  eq(s.clamp_line(7.9, 100), 7)
  eq(s.clamp_line(5, 0), 1)
end

return T
