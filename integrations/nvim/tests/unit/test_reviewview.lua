local eq = MiniTest.expect.equality
local v = require('lazyhub.core.reviewview')

local T = MiniTest.new_set()

T['classify: success has no error'] = function()
  eq(v.classify({ ok = true, data = {} }, nil), nil)
  eq(v.classify({ comments = {} }, nil), nil)
end

T['classify: the legacy refused-write frame is writes_disabled'] = function()
  local e = v.classify({ ok = false, error = 'writes-disabled', code = 'writes_disabled', message = 'x' }, nil)
  eq(e.code, 'writes_disabled')
  eq(
    v.classify({ ok = false, error = 'writes-disabled' }, { code = 'internal', message = 'writes-disabled' }).code,
    'writes_disabled'
  )
end

T['classify: typed errors keep their code, legacy string errors become upstream'] = function()
  eq(v.classify(nil, { code = 'rate_limited', message = 'slow' }).code, 'rate_limited')
  eq(v.classify({ error = 'thread not found' }, nil), { code = 'upstream', message = 'thread not found' })
  eq(v.classify(nil, nil).code, 'internal')
end

T['classify: messages are sanitised'] = function()
  local e = v.classify(nil, { code = 'upstream', message = 'bad \27[31mred\27[0m\nline' })
  eq(e.message, 'bad red line')
end

T['error_text: known codes never echo server text'] = function()
  eq(
    v.error_text({ code = 'writes_disabled', message = 'ignored' }, 'submit'):find('allow_writes', 1, true) ~= nil,
    true
  )
  eq(v.error_text({ code = 'rate_limited', message = '' }):find('30 writes per minute', 1, true) ~= nil, true)
  eq(v.error_text({ code = 'timeout', message = '' }, 'diff'), 'diff timed out')
  eq(v.error_text({ code = 'repo_mismatch', message = '' }):find('start lazyhub', 1, true) ~= nil, true)
  eq(v.error_text({ code = 'unknown_method', message = '' }, 'story'):find('upgrade the app', 1, true) ~= nil, true)
  eq(v.error_text({ code = 'weird\27[2J', message = '' }, 'x'):find('\27', 1, true), nil)
end

T['event_action: the three live events for this PR, nothing else'] = function()
  local function ev(name, data)
    return { type = 'event', event = name, data = data }
  end
  eq(v.event_action(ev('review-comment-added', { prNumber = 7 }), 7), 'refresh')
  eq(v.event_action(ev('review-thread-resolved', { prNumber = 7, threadId = 'x' }), 7), 'refresh')
  eq(v.event_action(ev('pr-state-changed', { prNumber = 7 }), 7), 'refresh')
  eq(v.event_action(ev('review-comment-added', {}), 7), 'refresh') -- no prNumber: could be ours
  eq(v.event_action(ev('review-comment-added', { prNumber = 8 }), 7), nil)
  eq(v.event_action(ev('cursor-changed', { prNumber = 7 }), 7), nil)
  eq(v.event_action({ type = 'response', event = 'pr-state-changed' }, 7), nil)
  eq(v.event_action(nil, 7), nil)
  eq(v.event_action('x', 7), nil)
  eq(v.event_action({ type = 'event' }, 7), nil)
end

T['open_request: shape only'] = function()
  eq(v.open_request({ file = 'a.lua', line = 4 }), { file = 'a.lua', line = 4 })
  eq(v.open_request({ file = 'a.lua' }), { file = 'a.lua', line = 1 })
  eq(v.open_request({ file = 'a.lua', line = -5 }), { file = 'a.lua', line = 1 })
  eq(v.open_request({ file = 'a.lua', line = 'x' }), { file = 'a.lua', line = 1 })
  eq(select(2, v.open_request({ line = 3 })), 'bad_request')
  eq(select(2, v.open_request({ file = '' })), 'bad_request')
  eq(select(2, v.open_request({ file = 5 })), 'bad_request')
  eq(select(2, v.open_request(nil)), 'bad_request')
end

T['threads_by_path: groups, drops unsafe rows, sanitises'] = function()
  local out = v.threads_by_path({
    { path = 'a.lua', line = 3, user = 'bob', body = 'hi\n\27[31mthere', threadId = 'T1', resolved = true },
    { path = 'a.lua', line = 5, user = 'eve\27]52;c;AAAA\7', body = 'x' },
    { path = '../etc/passwd', line = 1, body = 'no' },
    { path = '/abs', line = 1, body = 'no' },
    { path = 'b.lua', line = 0, body = 'no' },
    { path = 'b.lua', body = 'no' },
    'garbage',
  })
  eq(vim.tbl_keys(out), { 'a.lua' })
  eq(#out['a.lua'], 2)
  eq(out['a.lua'][1].text, 'hi there')
  eq(out['a.lua'][1].body, 'hi\nthere')
  eq(out['a.lua'][1].resolved, true)
  eq(out['a.lua'][1].threadId, 'T1')
  eq(out['a.lua'][2].user, 'eve')
  eq(v.threads_by_path(nil), {})
end

T['claim_marks: cited lines only, severity by status'] = function()
  local marks = v.claim_marks({
    claims = {
      {
        status = 'contradicted',
        type = 'adds-tests',
        reason = 'no test files changed',
        untrusted = { text = 'adds tests' },
        evidence = { { path = 'src/a.lua', line = 4, text = 'only source changed' }, { path = nil, line = 2 } },
      },
      {
        status = 'verified',
        untrusted = { text = 'fixes #1' },
        evidence = { { path = 'b.lua', line = 9, text = '\27[31mfix\27[0m' }, { path = '../x', line = 1 } },
      },
      { status = 'surprise', untrusted = { text = 'x' }, evidence = { { path = 'c.lua', line = 1 } } },
    },
  })
  eq(#marks, 3)
  eq({ marks[1].path, marks[1].line, marks[1].severity }, { 'src/a.lua', 4, 'ERROR' })
  eq(marks[2].severity, 'HINT')
  eq(marks[2].message:find('\27', 1, true), nil)
  eq(marks[3].severity, 'WARN') -- unknown status is treated as unverifiable
  eq(v.claim_marks(nil), {})
  eq(v.claim_marks({ claims = 'x' }), {})
end

T['whyred_marks: lines a failing check points at'] = function()
  local marks = v.whyred_marks({
    checks = {
      {
        name = 'unit\27[2J',
        likely_changed_lines = {
          items = {
            { path = 'src/x.js', line = 12, kind = 'changed', code = 'expect(a).toBe(1)' },
            { path = 'src/y.js', line = 3, kind = 'near', code = 'foo()' },
            { path = '../bad', line = 3, kind = 'changed', code = 'x' },
          },
        },
      },
      { name = 'lint' },
    },
  })
  eq(#marks, 2)
  eq({ marks[1].severity, marks[2].severity }, { 'WARN', 'INFO' })
  eq(marks[1].message:find('\27', 1, true), nil)
  eq(v.whyred_marks({}), {})
end

T['attention and refs come from the evidence record'] = function()
  local data = {
    record = {
      attention = { { code = 'ci_failing', fact = '2 checks failing' }, { code = 'x\27[1m', fact = 'y' } },
      context = { base = { value = 'main' }, head = { value = 'abc123' } },
    },
  }
  eq(v.attention_lines(data), { 'ci_failing: 2 checks failing', 'x: y' })
  eq({ v.refs_from_evidence(data) }, { 'main', 'abc123' })
  eq({ v.refs_from_evidence({ record = { context = { base = { value = 'unknown' } } } }) }, { 'unknown' })
  eq({ v.refs_from_evidence(nil) }, {})
  eq(v.attention_lines(nil), {})
end

T['story_lines: markdown with file rows mapped to paths'] = function()
  local lines, rows = v.story_lines({
    total_files = 3,
    loaded_files = 3,
    since_review = { reason = 'no earlier review' },
    steps = {
      {
        index = 1,
        title = 'Core change',
        why = 'the \27[31mmain\27[0m edit',
        files = {
          { path = 'src/a.lua', additions = 3, deletions = 1, since_review = true },
          { path = '../escape', additions = 1, deletions = 1 },
        },
      },
      { index = 2, kind = 'tests', files = { { path = 'test/a.lua' } } },
    },
  }, 7)
  eq(lines[1], '# Story of PR #7')
  local joined = table.concat(lines, '\n')
  eq(joined:find('\27', 1, true), nil)
  eq(joined:find('escape', 1, true), nil)
  eq(joined:find('the main edit', 1, true) ~= nil, true)
  local file_rows = {}
  for r, p in pairs(rows) do
    file_rows[#file_rows + 1] = p .. '@' .. lines[r]:sub(1, 2)
  end
  table.sort(file_rows)
  eq(file_rows, { 'src/a.lua@- ', 'test/a.lua@- ' })
  eq(#v.story_lines(nil, 1) >= 1, true)
end

T['collision_pairs: the other PR, safe paths, sanitised detail'] = function()
  local pairs_ = v.collision_pairs({
    collisions = {
      {
        a = 7,
        b = 9,
        other = 9,
        likely = true,
        files = { { path = 'x.lua', detail = 'both edit f()\27[0m', likely = true }, { path = '../no', detail = '' } },
      },
      { a = 4, b = 7, other = 4, files = {} },
      { a = 7, b = 7, other = 7, files = {} },
    },
  }, 7)
  eq(#pairs_, 2)
  eq(pairs_[1], { other = 9, likely = true, files = { { path = 'x.lua', detail = 'both edit f()', likely = true } } })
  eq(pairs_[2].other, 4)
  eq(v.collision_pairs(nil, 7), {})
end

return T
