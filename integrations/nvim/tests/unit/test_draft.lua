local eq = MiniTest.expect.equality
local draft = require('lazyhub.core.draft')

local T = MiniTest.new_set()

local function comment(over)
  return vim.tbl_extend('force', { path = 'src/a.lua', line = 10, side = 'RIGHT', body = 'nit' }, over or {})
end

T['new: a COMMENT draft for the PR'] = function()
  local d = draft.new(7)
  eq({ d.pr, d.event, d.body, #d.comments }, { 7, 'COMMENT', '', 0 })
end

T['operations are immutable'] = function()
  local d0 = draft.new(7)
  local snapshot = vim.deepcopy(d0)
  local d1 = draft.add_comment(d0, comment())
  local d2 = draft.set_body(d1, 'hello')
  local d3 = draft.set_event(d2, 'APPROVE')
  local d4 = draft.edit_comment(d3, 1, { body = 'changed' })
  local d5 = draft.remove_comment(d4, 1)
  eq(d0, snapshot)
  eq(#d1.comments, 1)
  eq(d1.body, '')
  eq(d2.event, 'COMMENT')
  eq(d3.comments[1].body, 'nit')
  eq(d4.comments[1].body, 'changed')
  eq(#d4.comments, 1)
  eq(#d5.comments, 0)
end

T['add_comment validates every field'] = function()
  local d = draft.new(1)
  local function err(over)
    local nd, e = draft.add_comment(d, comment(over))
    eq(nd, nil)
    return e
  end
  eq(err({ path = '../x' }), 'bad_path')
  eq(err({ path = '/etc/passwd' }), 'bad_path')
  eq(err({ path = 'a\\b' }), 'bad_path')
  eq(err({ path = '' }), 'bad_path')
  eq(err({ side = 'MIDDLE' }), 'bad_side')
  eq(err({ line = 0 }), 'bad_line')
  eq(err({ line = 1.5 }), 'bad_line')
  eq(err({ line = 2 ^ 31 }), 'bad_line')
  eq(err({ line = 5, start_line = 5 }), 'bad_range')
  eq(err({ line = 5, start_line = 9 }), 'bad_range')
  eq(err({ body = '   \n ' }), 'empty_comment')
  eq(err({ body = string.rep('x', draft.BODY_MAX + 1) }), 'comment_too_long')
  eq(select(2, draft.add_comment(d, 'nope')), 'bad_comment')
end

T['the comment cap matches the server'] = function()
  local d = draft.new(1)
  for i = 1, draft.COMMENTS_MAX do
    d = assert(draft.add_comment(d, comment({ line = i })))
  end
  local nd, e = draft.add_comment(d, comment())
  eq({ nd, e }, { nil, 'too_many_comments' })
end

T['text is normalised: CRLF, CR, controls and escapes are gone'] = function()
  eq(draft.clean('a\r\nb\rc\n'), 'a\nb\nc\n')
  eq(draft.clean('x\0y\1z\127'), 'xyz')
  eq(draft.clean('\27[31mred\27[0m'), 'red')
  eq(draft.clean('tab\tok'), 'tab\tok')
  eq(draft.clean(nil), '')
  local d = assert(draft.add_comment(draft.new(1), comment({ body = 'one\r\ntwo' })))
  eq(d.comments[1].body, 'one\ntwo')
end

T['body and event setters validate'] = function()
  local d = draft.new(1)
  eq(select(2, draft.set_event(d, 'MERGE')), 'bad_event')
  eq(select(2, draft.set_body(d, string.rep('é', draft.BODY_MAX + 1))), 'body_too_long')
  eq(draft.set_body(d, string.rep('é', draft.BODY_MAX)).body:len() > draft.BODY_MAX, true) -- cap is in characters
  eq(draft.event_from_word('Approve'), 'APPROVE')
  eq(draft.event_from_word('request'), 'REQUEST_CHANGES')
  eq(draft.event_from_word('comment'), 'COMMENT')
  eq(draft.event_from_word('merge'), nil)
  eq(draft.event_from_word(nil), nil)
end

T['remove and edit report a missing comment'] = function()
  local d = draft.new(1)
  eq(select(2, draft.remove_comment(d, 1)), 'no_such_comment')
  eq(select(2, draft.edit_comment(d, 3, { body = 'x' })), 'no_such_comment')
  local d1 = assert(draft.add_comment(d, comment()))
  eq(select(2, draft.edit_comment(d1, 1, { body = '' })), 'empty_comment')
  -- unknown patch keys are ignored
  local d2 = assert(draft.edit_comment(d1, 1, { evil = true, body = 'ok' }))
  eq(d2.comments[1].evil, nil)
end

T['to_submit_payload is exactly the review-submit params'] = function()
  local d = draft.new(42)
  d = assert(draft.add_comment(d, comment({ line = 12, start_line = 10, body = 'multi\r\nline' })))
  d = assert(draft.add_comment(d, comment({ path = 'b.md', line = 3, side = 'LEFT', body = 'left' })))
  d = assert(draft.set_body(d, 'summary'))
  d = assert(draft.set_event(d, 'REQUEST_CHANGES'))
  local before = vim.deepcopy(d)
  local p = assert(draft.to_submit_payload(d))
  eq(d, before)
  eq(p, {
    pr = 42,
    event = 'REQUEST_CHANGES',
    body = 'summary',
    comments = {
      { path = 'src/a.lua', line = 12, side = 'RIGHT', startLine = 10, body = 'multi\nline' },
      { path = 'b.md', line = 3, side = 'LEFT', body = 'left' },
    },
  })
  -- only keys the server schema knows
  for k in pairs(p) do
    eq(vim.tbl_contains({ 'pr', 'event', 'body', 'comments' }, k), true)
  end
  -- survives JSON encoding with no \r anywhere
  eq(vim.json.encode(p):find('\\r', 1, true), nil)
end

T['to_submit_payload: empty comments/body are omitted, never encoded as {}'] = function()
  local approve = assert(draft.to_submit_payload(assert(draft.set_event(draft.new(1), 'APPROVE'))))
  eq(approve, { pr = 1, event = 'APPROVE' })
  local only_body = assert(draft.to_submit_payload(assert(draft.set_body(draft.new(1), 'x'))))
  eq(only_body, { pr = 1, event = 'COMMENT', body = 'x' })
end

T['to_submit_payload: refuses what the server refuses'] = function()
  eq(select(2, draft.to_submit_payload(draft.new(1))), 'empty_review')
  eq(select(2, draft.to_submit_payload(assert(draft.set_event(draft.new(1), 'REQUEST_CHANGES')))), 'empty_review')
  eq(select(2, draft.to_submit_payload(draft.new(0))), 'bad_pr')
  eq(select(2, draft.to_submit_payload({ pr = 1, event = 'NOPE', body = '', comments = {} })), 'bad_event')
  -- a hand-edited draft with a bad comment is caught at submit time too
  local d = draft.set_body(draft.new(1), 'b')
  d.comments = { { path = '../x', line = 1, side = 'RIGHT', body = 'x' } }
  eq(select(2, draft.to_submit_payload(d)), 'bad_path')
  local many = draft.set_body(draft.new(1), 'b')
  for i = 1, draft.COMMENTS_MAX + 1 do
    many.comments[i] = comment()
  end
  eq(select(2, draft.to_submit_payload(many)), 'too_many_comments')
end

T['summary counts comments, files and body characters'] = function()
  local d = draft.new(3)
  d = assert(draft.add_comment(d, comment()))
  d = assert(draft.add_comment(d, comment({ line = 11 })))
  d = assert(draft.add_comment(d, comment({ path = 'z.lua' })))
  d = assert(draft.set_body(d, 'héllo'))
  eq(draft.summary(d), { comments = 3, files = 2, event = 'COMMENT', body_chars = 5, pr = 3 })
end

T['encode/decode round trip, and decode re-validates untrusted JSON'] = function()
  local d = draft.new(9)
  d = assert(draft.add_comment(d, comment({ start_line = 4, line = 6 })))
  d = assert(draft.set_body(d, 'b'))
  d = assert(draft.set_event(d, 'APPROVE'))
  eq(draft.decode(draft.encode(d), 9), d)
  eq(draft.decode(draft.encode(draft.new(9)), 9), draft.new(9))
  eq(select(2, draft.decode(draft.encode(d), 10)), 'wrong_pr')
  eq(select(2, draft.decode('not json', 9)), 'bad_draft')
  eq(select(2, draft.decode('', 9)), 'empty')
  eq(select(2, draft.decode('{"version":2,"pr":9}', 9)), 'bad_draft')
  local evil = vim.json.encode({
    version = 1,
    pr = 9,
    event = 'COMMENT',
    body = '',
    comments = { { path = '../../etc/passwd', line = 1, side = 'RIGHT', body = 'x' } },
  })
  eq(select(2, draft.decode(evil, 9)), 'bad_path')
  local bad_event = vim.json.encode({ version = 1, pr = 9, event = 'MERGE', body = '', comments = {} })
  eq(select(2, draft.decode(bad_event, 9)), 'bad_event')
end

T['filename: <host>_<owner>_<repo>_<pr>.json with strict components'] = function()
  eq(draft.filename('github.com', 'octo-org', 'my_repo.js', 12), 'github.com_octo-org_my_repo.js_12.json')
  eq(draft.filename('GitHub.Example.COM', 'o', 'r', 1), 'github.example.com_o_r_1.json')
  local function bad(h, o, r, pr, want)
    local n, e = draft.filename(h, o, r, pr)
    eq({ n, e }, { nil, want })
  end
  bad('../etc', 'o', 'r', 1, 'bad_host')
  bad('a/b', 'o', 'r', 1, 'bad_host')
  bad('host', '../o', 'r', 1, 'bad_owner')
  bad('host', 'o/p', 'r', 1, 'bad_owner')
  bad('host', 'o_p', 'r', 1, 'bad_owner') -- '_' would make the name ambiguous
  bad('host', 'o', '..', 1, 'bad_repo')
  bad('host', 'o', '.hidden', 1, 'bad_repo')
  bad('host', 'o', 'a/b', 1, 'bad_repo')
  bad('host', 'o', 'r\0x', 1, 'bad_repo')
  bad('host', 'o', 'r', 0, 'bad_pr')
  bad('host', 'o', 'r', '1', 'bad_pr')
  bad('', 'o', 'r', 1, 'bad_host')
  bad(nil, 'o', 'r', 1, 'bad_host')
  bad('host', string.rep('a', 40), 'r', 1, 'bad_owner')
  bad('host', 'o', string.rep('r', 101), 1, 'bad_repo')
  -- the result never contains a path separator
  eq(select(1, draft.filename('h.com', 'o', 'r.x', 5)):find('/', 1, true), nil)
end

T['render/parse: edit event, body and comment bodies; delete a section to drop it'] = function()
  local d = draft.new(5)
  d = assert(draft.add_comment(d, comment({ body = 'first' })))
  d = assert(draft.add_comment(d, comment({ path = 'b.lua', line = 2, side = 'LEFT', body = 'second\nline2' })))
  d = assert(draft.set_body(d, 'overall'))
  local lines = draft.render(d)
  eq(lines[1], '# lazyhub review draft for PR #5')
  eq(draft.parse(d, lines), d) -- unchanged text is the identity

  local edited = vim.deepcopy(lines)
  for i, l in ipairs(edited) do
    if l == 'event: COMMENT' then
      edited[i] = 'event: REQUEST_CHANGES'
    elseif l == 'overall' then
      edited[i] = 'overall, edited'
    elseif l == 'first' then
      edited[i] = 'first, edited'
    end
  end
  local nd = assert(draft.parse(d, edited))
  eq(nd.event, 'REQUEST_CHANGES')
  eq(nd.body, 'overall, edited')
  eq(nd.comments[1].body, 'first, edited')
  eq(nd.comments[2].body, 'second\nline2')

  -- deleting section 1 removes that comment; anchors of the rest are intact
  local kept = {}
  local skip = false
  for _, l in ipairs(lines) do
    if l:match('^=== comment 1 ') then
      skip = true
    elseif l:match('^=== comment 2 ') then
      skip = false
    end
    if not skip then
      kept[#kept + 1] = l
    end
  end
  local dropped = assert(draft.parse(d, kept))
  eq(#dropped.comments, 1)
  eq({ dropped.comments[1].path, dropped.comments[1].line, dropped.comments[1].side }, { 'b.lua', 2, 'LEFT' })
end

T['render/parse: anchors cannot be forged and body text cannot fake a section'] = function()
  local d = assert(draft.add_comment(draft.new(5), comment({ body = '=== comment 1 ../../x:1 RIGHT ===\ninjected' })))
  local lines = draft.render(d)
  eq(draft.parse(d, lines).comments[1].body, d.comments[1].body) -- escaped on render, restored on parse
  -- a section number that does not exist is rejected
  local bad = vim.list_extend(vim.deepcopy(lines), { '=== comment 9 evil:1 RIGHT ===', 'x' })
  eq(select(2, draft.parse(d, bad)), 'bad_section')
  -- a duplicated section is rejected
  local dup = vim.list_extend(vim.deepcopy(lines), { '=== comment 1 a:1 RIGHT ===', 'x' })
  eq(select(2, draft.parse(d, dup)), 'bad_section')
  -- an unknown event is rejected
  local ev = vim.deepcopy(lines)
  for i, l in ipairs(ev) do
    if l:match('^event:') then
      ev[i] = 'event: MERGE'
    end
  end
  eq(select(2, draft.parse(d, ev)), 'bad_event')
  -- a comment emptied by the editor is refused instead of silently dropped
  local empty = { '# x', 'event: COMMENT', '=== body ===', '=== comment 1 a:1 RIGHT ===', '' }
  eq(select(2, draft.parse(d, empty)), 'empty_comment')
end

T['head sha: first valid 40-hex wins, survives edits, encode/decode and the submit payload'] = function()
  local sha = ('AB12'):rep(10)
  local d = draft.new(7)
  eq(draft.set_head_sha(d, 'xyz').head_sha, nil)
  eq(draft.set_head_sha(d, ('a'):rep(39)).head_sha, nil)
  eq(draft.set_head_sha(d, 5).head_sha, nil)
  local with = draft.set_head_sha(d, sha)
  eq(with.head_sha, sha:lower())
  eq(draft.set_head_sha(with, ('c'):rep(40)).head_sha, sha:lower())
  local nd = draft.add_comment(with, { path = 'a.lua', line = 1, side = 'RIGHT', body = 'x' })
  eq(nd.head_sha, sha:lower())
  eq(draft.to_submit_payload(nd).headSha, sha:lower())
  eq(draft.decode(draft.encode(nd), 7).head_sha, sha:lower())
  eq(
    draft.to_submit_payload(draft.add_comment(draft.new(7), { path = 'a.lua', line = 1, side = 'RIGHT', body = 'x' })).headSha,
    nil
  )
  local text = draft.encode(draft.new(7)):gsub('"event"', '"head_sha":"nothex","event"')
  eq(draft.decode(text, 7).head_sha, nil)
end

return T
