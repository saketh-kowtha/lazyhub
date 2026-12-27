local eq = MiniTest.expect.equality
local d = require('lazyhub.core.diffmap')

local T = MiniTest.new_set()

local function join(lines)
  return table.concat(lines, '\n')
end

local MULTI = join({
  '@@ -2,4 +2,5 @@ function a()',
  ' ctx2',
  '-old3',
  '+new3',
  '+new3b',
  ' ctx4',
  ' ctx5',
  '@@ -20,3 +21,3 @@',
  ' c20',
  '-old21',
  '+new22',
  ' c22',
})

T['parse: hunk headers, counts and line numbers'] = function()
  local p = d.parse(MULTI)
  eq(#p.hunks, 2)
  eq({ p.hunks[1].old_start, p.hunks[1].old_count, p.hunks[1].new_start, p.hunks[1].new_count }, { 2, 4, 2, 5 })
  eq(p.hunks[1].header, 'function a()')
  local l = p.hunks[1].lines
  eq(l[1], { kind = 'ctx', text = 'ctx2', old = 2, new = 2 })
  eq(l[2], { kind = 'del', text = 'old3', old = 3 })
  eq(l[3], { kind = 'add', text = 'new3', new = 3 })
  eq(l[4], { kind = 'add', text = 'new3b', new = 4 })
  eq(l[5], { kind = 'ctx', text = 'ctx4', old = 4, new = 5 })
  eq(p.hunks[2].lines[3], { kind = 'add', text = 'new22', new = 22 })
  eq(p.problems, {})
end

T['parse: omitted counts mean one line'] = function()
  local p = d.parse(join({ '@@ -5 +5 @@', '-a', '+b' }))
  eq({ p.hunks[1].old_count, p.hunks[1].new_count }, { 1, 1 })
  eq(#p.hunks[1].lines, 2)
end

T['parse: empty, nil and non-patch input never raise'] = function()
  eq(#d.parse('').hunks, 0)
  eq(#d.parse(nil).hunks, 0)
  eq(#d.parse(42).hunks, 0)
  eq(#d.parse('not a patch\nat all').hunks, 0)
end

T['parse: file headers before the first hunk are skipped'] = function()
  local p =
    d.parse(join({ 'diff --git a/x b/x', 'index 1..2 100644', '--- a/x', '+++ b/x', '@@ -1 +1 @@', '-a', '+b' }))
  eq(#p.hunks, 1)
  eq(#p.hunks[1].lines, 2)
end

T['parse: a deleted "--- x" or added "+++ y" line is content, not a header'] = function()
  local p = d.parse(join({ '@@ -1,2 +1,2 @@', '--- x', '+++ y', ' z' }))
  eq(#p.hunks, 1)
  eq(p.hunks[1].lines[1], { kind = 'del', text = '-- x', old = 1 })
  eq(p.hunks[1].lines[2], { kind = 'add', text = '++ y', new = 1 })
  eq(p.problems, {})
end

T['parse: no newline at end of file marks the preceding line'] = function()
  local p = d.parse(join({
    '@@ -1,2 +1,2 @@',
    ' keep',
    '-last',
    '\\ No newline at end of file',
    '+last2',
    '\\ No newline at end of file',
  }))
  local l = p.hunks[1].lines
  eq(#l, 3)
  eq(l[2].no_eol, true)
  eq(l[3].no_eol, true)
  eq(l[1].no_eol, nil)
end

T['parse: CRLF patches are normalised and flagged'] = function()
  local p = d.parse('@@ -1,2 +1,2 @@\r\n a\r\n-b\r\n+c\r\n')
  eq(p.crlf, true)
  eq(p.hunks[1].lines[1].text, 'a')
  eq(p.hunks[1].lines[2].text, 'b')
  eq(p.hunks[1].lines[3].text, 'c')
end

T['parse: an empty body line is a context line'] = function()
  local p = d.parse(join({ '@@ -1,3 +1,3 @@', ' a', '', ' c' }))
  eq(p.hunks[1].lines[2], { kind = 'ctx', text = '', old = 2, new = 2 })
end

T['parse: a short or corrupt hunk reports a problem instead of raising'] = function()
  local short = d.parse(join({ '@@ -1,5 +1,5 @@', ' a', ' b' }))
  eq(#short.problems > 0, true)
  local bad = d.parse(join({ '@@ -1,2 +1,2 @@', ' a', 'garbage' }))
  eq(#bad.problems > 0, true)
end

T['parse: deletions-only and additions-only hunks'] = function()
  local del = d.parse(join({ '@@ -3,2 +2,0 @@', '-x', '-y' }))
  eq(del.hunks[1].new_count, 0)
  eq(del.hunks[1].lines[2], { kind = 'del', text = 'y', old = 4 })
  local add = d.parse(join({ '@@ -0,0 +1,2 @@', '+x', '+y' }))
  eq(add.hunks[1].lines[1], { kind = 'add', text = 'x', new = 1 })
end

T['sides: aligned buffers with filler, equal height'] = function()
  local m = d.sides(d.parse(MULTI))
  eq(#m.LEFT.lines, #m.RIGHT.lines)
  -- first hunk: ctx2 / (old3 | new3) / (filler | new3b) / ctx4 / ctx5; gap marker first (line 1 is not in the patch)
  eq(m.LEFT.lines[1], '··· 1 unchanged line ···')
  eq(m.RIGHT.lines[1], m.LEFT.lines[1])
  eq(m.LEFT.lines[2], 'ctx2')
  eq(m.LEFT.lines[3], 'old3')
  eq(m.RIGHT.lines[3], 'new3')
  eq(m.LEFT.lines[4], '')
  eq(m.RIGHT.lines[4], 'new3b')
  eq(m.LEFT.rows[4].kind, 'fill')
end

T['map: (side, line) <-> buffer row, both directions'] = function()
  local m = d.sides(d.parse(MULTI))
  eq(d.row_of(m, 'RIGHT', 2), 2)
  eq(d.row_of(m, 'RIGHT', 3), 3)
  eq(d.row_of(m, 'RIGHT', 4), 4)
  eq(d.row_of(m, 'LEFT', 3), 3)
  eq(d.row_of(m, 'RIGHT', 1), nil)
  eq(d.row_of(m, 'RIGHT', 99), nil)
  eq(d.row_of(m, 'MIDDLE', 2), nil)
  eq(d.line_of(m, 'RIGHT', 4), 4)
  eq(d.line_of(m, 'LEFT', 4), nil) -- filler row
  eq(d.line_of(m, 'RIGHT', 1), nil) -- gap marker
  eq(d.line_of(m, 'RIGHT', 999), nil)
  for _, side in ipairs({ 'LEFT', 'RIGHT' }) do
    for line, row in pairs(m[side].by_line) do
      eq(d.line_of(m, side, row), line)
    end
  end
end

T['map: the gap between hunks is one marker row on both sides'] = function()
  local m = d.sides(d.parse(MULTI))
  local gap_rows = {}
  for r, row in ipairs(m.RIGHT.rows) do
    if row.kind == 'gap' then
      gap_rows[#gap_rows + 1] = r
    end
  end
  eq(#gap_rows, 2)
  eq(m.LEFT.rows[gap_rows[2]].kind, 'gap')
  eq(m.LEFT.lines[gap_rows[2]], m.RIGHT.lines[gap_rows[2]])
  -- old lines 6..19 are 14 hidden lines, as are new lines 7..20 (+1 shift)
  eq(m.RIGHT.lines[gap_rows[2]], '··· 14 unchanged lines ···')
end

T['anchor_valid: context on both sides, adds RIGHT only, deletes LEFT only'] = function()
  local m = d.sides(d.parse(MULTI))
  eq(d.anchor_valid(m, 'RIGHT', 2), true) -- ctx
  eq(d.anchor_valid(m, 'LEFT', 2), true) -- ctx
  eq(d.anchor_valid(m, 'RIGHT', 3), true) -- add
  eq(d.anchor_valid(m, 'LEFT', 3), true) -- the deleted line 3 on the old side
  local ok, why = d.anchor_valid(m, 'RIGHT', 1)
  eq({ ok, why }, { false, 'line_not_in_diff' })
  ok, why = d.anchor_valid(m, 'RIGHT', 0)
  eq({ ok, why }, { false, 'bad_line' })
  ok, why = d.anchor_valid(m, 'RIGHT', 2.5)
  eq({ ok, why }, { false, 'bad_line' })
  ok, why = d.anchor_valid(m, 'BOTH', 2)
  eq({ ok, why }, { false, 'bad_side' })
  -- new line 5 is the second context line after the change; old line 5 is the same line
  eq(d.anchor_valid(m, 'RIGHT', 6), true)
  eq(d.anchor_valid(m, 'RIGHT', 7), false) -- just past the first hunk
end

T['anchor_valid: an added line is not a LEFT anchor and a deleted line is not a RIGHT anchor'] = function()
  local m = d.sides(d.parse(join({ '@@ -1,2 +1,2 @@', '-gone', '+here', ' same' })))
  eq(d.anchor_valid(m, 'LEFT', 1), true)
  eq(d.anchor_valid(m, 'RIGHT', 1), true) -- line 1 exists on the new side (the added line)
  eq(d.anchor_valid(m, 'LEFT', 3), false) -- no old line 3
  eq(d.anchor_valid(m, 'RIGHT', 3), false)
  local del_only = d.sides(d.parse(join({ '@@ -3,2 +2,0 @@', '-x', '-y' })))
  eq(d.anchor_valid(del_only, 'LEFT', 3), true)
  eq(d.anchor_valid(del_only, 'LEFT', 4), true)
  eq(d.anchor_valid(del_only, 'RIGHT', 2), false) -- nothing on the new side
  eq(d.anchor_valid(del_only, 'RIGHT', 3), false)
end

T['range_valid: both ends valid, same hunk, ordered'] = function()
  local m = d.sides(d.parse(MULTI))
  eq(d.range_valid(m, 'RIGHT', 2, 4), true)
  eq(d.range_valid(m, 'RIGHT', nil, 4), true)
  eq(d.range_valid(m, 'RIGHT', 4, 4), true)
  local ok, why = d.range_valid(m, 'RIGHT', 4, 2)
  eq({ ok, why }, { false, 'bad_range' })
  ok, why = d.range_valid(m, 'RIGHT', 3, 22)
  eq({ ok, why }, { false, 'range_spans_hunks' })
  ok, why = d.range_valid(m, 'RIGHT', 1, 3)
  eq({ ok, why }, { false, 'line_not_in_diff' })
end

T['rename: the comment path is the head path for both sides'] = function()
  eq(d.comment_path({ path = 'new/name.lua', oldPath = 'old/name.lua' }), 'new/name.lua')
  eq(d.comment_path({}), nil)
  eq(d.comment_path(nil), nil)
  -- a pure rename has no hunks: nothing can be anchored
  local m = d.sides(d.parse(''))
  eq(d.anchor_valid(m, 'RIGHT', 1), false)
  eq(#m.RIGHT.lines, 0)
end

T['hunk_ranges and overlaps work in base coordinates'] = function()
  local a = d.hunk_ranges(d.parse(join({ '@@ -10,3 +10,4 @@', ' a', '-b', '+c', '+d', ' e' })))
  eq(a[1].old_start, 10)
  eq(a[1].old_end, 12)
  eq(a[1].new_end, 13)
  local b = d.hunk_ranges(d.parse(join({ '@@ -12,2 +12,1 @@', '-x', ' y' })))
  eq(#d.overlaps(a, b), 1) -- 10..12 vs 12..13
  local c = d.hunk_ranges(d.parse(join({ '@@ -13,1 +13,1 @@', '-x', '+y' })))
  eq(#d.overlaps(a, c), 0) -- 13 is past 12
  -- an insert after line 5 sits at base position 6
  local ins = d.hunk_ranges(d.parse(join({ '@@ -5,0 +6,1 @@', '+n' })))
  local around = d.hunk_ranges(d.parse(join({ '@@ -4,3 +4,3 @@', ' a', '-b', '+c', ' d' })))
  eq(#d.overlaps(ins, around), 1)
  eq(#d.overlaps(ins, a), 0)
  eq(#d.overlaps({}, a), 0)
end

T['nearest_line finds the first mapped line at or after'] = function()
  local m = d.sides(d.parse(MULTI))
  eq(d.nearest_line(m, 'RIGHT', 1), 2)
  eq(d.nearest_line(m, 'RIGHT', 8), 21)
  eq(d.nearest_line(m, 'RIGHT', 500), nil)
  eq(d.nearest_line(m, 'X', 1), nil)
end

T['hostile input: huge patches are refused, binary-ish bytes survive'] = function()
  local big = '@@ -1,1 +1,1 @@\n' .. string.rep('+x\n', d.MAX_LINES + 5)
  local p = d.parse(big)
  eq(p.problems[1], 'patch_too_long')
  eq(#p.hunks, 0)
  local q = d.parse('@@ -1 +1 @@\n-a\0b\n+\27[31mred\n')
  eq(#q.hunks, 1)
end

return T
