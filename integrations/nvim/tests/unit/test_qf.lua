local eq = MiniTest.expect.equality
local qf = require('lazyhub.core.qf')

local T = MiniTest.new_set()

local ESC = string.char(27)
local HOSTILE = ESC .. ']0;pwned' .. string.char(7) .. 'evil' .. ESC .. '[31m red\n\226\128\174rtl'

T['entries: unknown kind is refused'] = function()
  eq({ qf.entries('nope', {}) }, { nil, 'unknown_kind' })
end

T['checks: only failing or running checks, text only'] = function()
  local res = qf.entries('checks', {
    checks = {
      { name = 'lint', status = 'completed', conclusion = 'success' },
      { name = 'test', status = 'completed', conclusion = 'failure' },
      { name = 'e2e', status = 'in_progress' },
      { name = 'warn', status = 'incomplete' },
    },
  })
  eq(#res.items, 2)
  eq(res.items[1], { text = 'test: failure', type = 'E', valid = 1 })
  eq(res.items[2].type, 'W')
end

local WHY = {
  schema_version = 1,
  tool = 'why_ci_red',
  data = {
    checks = {
      {
        name = 'test',
        failing_step = 'Run tests',
        excerpt = {
          locations = {
            { path = 'src/a.js', line = 10, col = 3 },
            { path = '../../etc/passwd', line = 1 },
            { path = '/abs', line = 1 },
          },
        },
        likely_changed_lines = {
          items = { { path = 'src/b.js', line = 7, code = 'x = 1' }, { path = 'a\\b', line = 1, code = '' } },
        },
      },
      { name = 'lint', failing_step = 'ESLint', excerpt = vim.NIL },
    },
  },
}

T['why-red: locations and changed lines become file entries; unsafe paths are dropped and counted'] = function()
  local res = qf.entries('why-red', WHY)
  eq(res.skipped, 3)
  eq(res.items[1], { filename = 'src/a.js', lnum = 10, col = 3, text = 'test / Run tests', type = 'E' })
  eq(res.items[2].filename, 'src/b.js')
  eq(res.items[2].type, 'W')
  eq(res.items[2].text, 'changed (test): x = 1')
  -- A check with no location still shows up, text only.
  eq(res.items[#res.items].filename, nil)
  eq(res.items[#res.items].text, 'lint / ESLint (no source location)')
end

T['why-red: IPC data (the envelope) and the bare data decode the same'] = function()
  eq(qf.entries('why-red', WHY).items, qf.entries('why-red', WHY.data).items)
end

T['claims: evidence paths locate, status sets the type'] = function()
  local res = qf.entries('claims', {
    claims = {
      {
        status = 'contradicted',
        reason = 'not found',
        untrusted = { text = 'adds tests' },
        evidence = { { path = 'test/x.js', line = 3 } },
      },
      { status = 'unverifiable', reason = 'cannot tell', untrusted = { text = 'faster' }, evidence = {} },
      { status = 'verified', reason = 'ok', untrusted = { text = 'docs' }, evidence = { { path = '../x' } } },
    },
  })
  eq(
    res.items[1],
    { filename = 'test/x.js', lnum = 3, col = 1, text = '[contradicted] adds tests: not found', type = 'E' }
  )
  eq(res.items[2].filename, nil)
  eq(res.items[2].type, 'W')
  eq(res.items[3].filename, nil) -- unsafe evidence path dropped, claim kept as text
  eq(res.skipped, 1)
end

T['comments: IPC reply and bare arrays decode; paths validated'] = function()
  local rows = {
    { path = 'a/b.lua', line = 4, user = 'bob', body = 'nit' },
    { path = '../x', line = 1, user = 'm', body = 'z' },
    { path = 'c', line = 'x', user = 'm', body = 'z' },
  }
  local a = qf.entries('comments', { comments = rows })
  local b = qf.entries('comments', rows)
  eq(a.items, b.items)
  eq(a.items[1], { filename = 'a/b.lua', lnum = 4, col = 1, text = '[bob] nit', type = 'I' })
  eq(a.skipped, 1)
  eq(#a.items, 2)
end

T['hostile text never reaches a qf entry unsanitised'] = function()
  local data = {
    checks = { { name = HOSTILE, failing_step = HOSTILE, excerpt = { locations = { { path = 'a.js', line = 1 } } } } },
  }
  for _, it in ipairs(qf.entries('why-red', data).items) do
    assert(not it.text:find('[%z\1-\31\127]'), 'unsafe text')
    assert(not it.text:find('\226\128\174', 1, true), 'unsafe text')
  end
  local c = qf.entries('comments', { { path = 'a.js', line = 1, user = HOSTILE, body = HOSTILE } })
  assert(not c.items[1].text:find('[%z\1-\31\127]'), 'unsafe text')
  local cl = qf.entries(
    'claims',
    { claims = { { status = HOSTILE, reason = HOSTILE, untrusted = { text = HOSTILE }, evidence = {} } } }
  )
  assert(not cl.items[1].text:find('[%z\1-\31\127]'), 'unsafe text')
end

return T
