-- lazyhub.core.diffmap — PURE. Unified patch -> hunks, side-by-side rows, and the
-- (path, side, line) <-> buffer row maps that comment anchors need.
--
-- GitHub's `patch` for one file has no file headers: just `@@ -a,b +c,d @@` hunks. Leading
-- `diff --git` / `---` / `+++` lines are tolerated and skipped. Hunk bodies are read by the
-- header's line counts (never by prefix guessing), so a deleted line such as `--- x` or an
-- added `+++ y` cannot be mistaken for a file header.
--
-- Sides follow the GitHub review-comment API: RIGHT is the head (new) file, LEFT the base
-- (old) file. A context line exists on both sides.
local M = {}

M.MAX_LINES = 50000

local function strip_cr(s)
  if s:sub(-1) == '\r' then
    return s:sub(1, -2), true
  end
  return s, false
end

local function split_lines(patch)
  local out = {}
  for line in (patch .. '\n'):gmatch('([^\n]*)\n') do
    out[#out + 1] = line
  end
  -- A trailing newline produced one empty extra entry.
  if #out > 0 and out[#out] == '' then
    out[#out] = nil
  end
  return out
end

local function parse_header(line)
  local a, b, c, d, rest = line:match('^@@ %-(%d+),?(%d*) %+(%d+),?(%d*) @@ ?(.*)$')
  if not a then
    return nil
  end
  local function count(s)
    return s == '' and 1 or tonumber(s)
  end
  return {
    old_start = tonumber(a),
    old_count = count(b),
    new_start = tonumber(c),
    new_count = count(d),
    header = rest or '',
  }
end

--- Parse one file's unified patch.
--- Returns { hunks = {...}, crlf = bool, problems = {string...} }; never raises. Each hunk is
--- { old_start, old_count, new_start, new_count, header, lines = { {kind, text, old, new, no_eol} } }
--- with kind 'ctx' | 'add' | 'del', and `old`/`new` the 1-based line number on that side.
function M.parse(patch)
  local res = { hunks = {}, crlf = false, problems = {} }
  if type(patch) ~= 'string' or patch == '' then
    return res
  end
  local src = split_lines(patch)
  if #src > M.MAX_LINES then
    res.problems[#res.problems + 1] = 'patch_too_long'
    return res
  end
  local i, n = 1, #src
  while i <= n do
    local hdr = parse_header((strip_cr(src[i])))
    if not hdr then
      i = i + 1
    else
      hdr.lines = {}
      local old_n, new_n = hdr.old_start, hdr.new_start
      local rem_old, rem_new = hdr.old_count, hdr.new_count
      i = i + 1
      while i <= n and (rem_old > 0 or rem_new > 0 or src[i]:sub(1, 1) == '\\') do
        local raw, cr = strip_cr(src[i])
        if cr then
          res.crlf = true
        end
        local mark = raw:sub(1, 1)
        local text = raw:sub(2)
        if mark == '\\' then
          local prev = hdr.lines[#hdr.lines]
          if prev then
            prev.no_eol = true
          end
        elseif mark == '+' and rem_new > 0 then
          hdr.lines[#hdr.lines + 1] = { kind = 'add', text = text, new = new_n }
          new_n, rem_new = new_n + 1, rem_new - 1
        elseif mark == '-' and rem_old > 0 then
          hdr.lines[#hdr.lines + 1] = { kind = 'del', text = text, old = old_n }
          old_n, rem_old = old_n + 1, rem_old - 1
        elseif (mark == ' ' or raw == '') and rem_old > 0 and rem_new > 0 then
          -- An empty body line is a context line whose trailing space was stripped.
          hdr.lines[#hdr.lines + 1] = { kind = 'ctx', text = text, old = old_n, new = new_n }
          old_n, new_n, rem_old, rem_new = old_n + 1, new_n + 1, rem_old - 1, rem_new - 1
        else
          res.problems[#res.problems + 1] = 'bad_hunk_line_' .. i
          break
        end
        i = i + 1
      end
      if rem_old > 0 or rem_new > 0 then
        if #res.problems == 0 or res.problems[#res.problems]:sub(1, 8) ~= 'bad_hunk' then
          res.problems[#res.problems + 1] = 'short_hunk'
        end
      end
      res.hunks[#res.hunks + 1] = hdr
    end
  end
  return res
end

--- First and last line a hunk covers on a side. An empty side (count 0) yields last = first - 1.
local function span(h, side)
  if side == 'LEFT' then
    local first = h.old_count == 0 and h.old_start + 1 or h.old_start
    return first, first + h.old_count - 1
  end
  local first = h.new_count == 0 and h.new_start + 1 or h.new_start
  return first, first + h.new_count - 1
end

--- Per-hunk ranges for overlap and jump logic: { old_start, old_end, new_start, new_end, index }.
--- For an empty side the start is the line the change sits after (end = start - 1... see `span`).
function M.hunk_ranges(parsed)
  local out = {}
  for idx, h in ipairs(parsed.hunks) do
    local o1, o2 = span(h, 'LEFT')
    local n1, n2 = span(h, 'RIGHT')
    out[#out + 1] = { old_start = o1, old_end = o2, new_start = n1, new_end = n2, index = idx }
  end
  return out
end

--- Hunks of `a` and `b` that touch the same lines of the shared BASE file (`old` coordinates).
--- An insertion-only hunk occupies the single base position it sits at, so two inserts at the
--- same spot, or an insert inside a rewritten range, overlap. Returns { {a = range, b = range} }.
function M.overlaps(ranges_a, ranges_b)
  local function lo_hi(r)
    if r.old_end < r.old_start then
      return r.old_start, r.old_start
    end
    return r.old_start, r.old_end
  end
  local out = {}
  for _, ra in ipairs(ranges_a) do
    local a1, a2 = lo_hi(ra)
    for _, rb in ipairs(ranges_b) do
      local b1, b2 = lo_hi(rb)
      if a1 <= b2 and b1 <= a2 then
        out[#out + 1] = { a = ra, b = rb }
      end
    end
  end
  return out
end

local function placeholder(n)
  return ('··· %d unchanged line%s ···'):format(n, n == 1 and '' or 's')
end

--- Build the two aligned sides for `diffthis`. Returns
--- { LEFT = { lines, rows, by_line }, RIGHT = {...} } where
---   lines   buffer text, one entry per buffer row,
---   rows    rows[r] = { line = n|nil, kind = 'ctx'|'add'|'del'|'gap', hunk = i }  (1-based row r),
---   by_line by_line[n] = r.
--- Added lines are padded on the LEFT with blank filler rows and deleted lines on the RIGHT,
--- so both buffers have the same height and `diffthis` lines up every change. Gaps between
--- hunks are a single marker row on both sides.
function M.sides(parsed)
  local L = { lines = {}, rows = {}, by_line = {} }
  local R = { lines = {}, rows = {}, by_line = {} }
  local function push(s, text, line, kind, hunk)
    s.lines[#s.lines + 1] = text
    s.rows[#s.lines] = { line = line, kind = kind, hunk = hunk }
    if line then
      s.by_line[line] = #s.lines
    end
  end
  local prev_old_end, prev_new_end = 0, 0
  for hi, h in ipairs(parsed.hunks) do
    local o1, o2 = span(h, 'LEFT')
    local n1, n2 = span(h, 'RIGHT')
    local gap_o, gap_n = o1 - prev_old_end - 1, n1 - prev_new_end - 1
    if gap_o > 0 or gap_n > 0 then
      push(L, placeholder(math.max(gap_o, 0)), nil, 'gap', hi)
      push(R, placeholder(math.max(gap_n, 0)), nil, 'gap', hi)
    end
    -- Changed runs: dels first then adds, padded to equal height.
    local dels, adds = {}, {}
    local function flush()
      local height = math.max(#dels, #adds)
      for k = 1, height do
        local d, a = dels[k], adds[k]
        if d then
          push(L, d.text, d.old, 'del', hi)
        else
          push(L, '', nil, 'fill', hi)
        end
        if a then
          push(R, a.text, a.new, 'add', hi)
        else
          push(R, '', nil, 'fill', hi)
        end
      end
      dels, adds = {}, {}
    end
    for _, ln in ipairs(h.lines) do
      if ln.kind == 'del' then
        dels[#dels + 1] = ln
      elseif ln.kind == 'add' then
        adds[#adds + 1] = ln
      else
        flush()
        push(L, ln.text, ln.old, 'ctx', hi)
        push(R, ln.text, ln.new, 'ctx', hi)
      end
    end
    flush()
    prev_old_end, prev_new_end = o2, n2
    if o2 < o1 then
      prev_old_end = o1 - 1
    end
    if n2 < n1 then
      prev_new_end = n1 - 1
    end
  end
  return { LEFT = L, RIGHT = R }
end

local function side_of(map, side)
  return side == 'LEFT' and map.LEFT or side == 'RIGHT' and map.RIGHT or nil
end

--- Buffer row (1-based) of `line` on `side`, or nil when that line is not in the patch.
function M.row_of(map, side, line)
  local s = side_of(map, side)
  return s and s.by_line[line] or nil
end

--- File line number at buffer row `row` on `side`, or nil (gap/filler rows, out of range).
function M.line_of(map, side, row)
  local s = side_of(map, side)
  local r = s and s.rows[row]
  return r and r.line or nil
end

--- Hunk index holding `line` on `side`, or nil.
function M.hunk_of(map, side, line)
  local s = side_of(map, side)
  local row = s and s.by_line[line]
  return row and s.rows[row].hunk or nil
end

--- Can a review comment anchor at (side, line)? True when the line is part of a hunk on that side
--- (context lines count on both sides, additions only RIGHT, deletions only LEFT).
--- Returns ok, reason.
function M.anchor_valid(map, side, line)
  if side ~= 'LEFT' and side ~= 'RIGHT' then
    return false, 'bad_side'
  end
  if type(line) ~= 'number' or line < 1 or line ~= math.floor(line) then
    return false, 'bad_line'
  end
  if not M.row_of(map, side, line) then
    return false, 'line_not_in_diff'
  end
  return true
end

--- A multi-line comment: both ends valid on the same side and inside the same hunk,
--- start < line. Returns ok, reason.
function M.range_valid(map, side, start_line, line)
  if start_line == nil or start_line == line then
    return M.anchor_valid(map, side, line)
  end
  if type(start_line) ~= 'number' or start_line > line then
    return false, 'bad_range'
  end
  local ok, why = M.anchor_valid(map, side, start_line)
  if not ok then
    return false, why
  end
  ok, why = M.anchor_valid(map, side, line)
  if not ok then
    return false, why
  end
  if M.hunk_of(map, side, start_line) ~= M.hunk_of(map, side, line) then
    return false, 'range_spans_hunks'
  end
  return true
end

--- The path a review comment must use for this file. GitHub keys comments by the file's
--- current (head) path on both sides, so a rename still anchors LEFT comments to the new name.
function M.comment_path(file)
  if type(file) ~= 'table' or type(file.path) ~= 'string' or file.path == '' then
    return nil
  end
  return file.path
end

--- Nearest valid line on `side` at or below `line` inside the patch (for jumping), or nil.
function M.nearest_line(map, side, line)
  local s = side_of(map, side)
  if not s then
    return nil
  end
  local best
  for n in pairs(s.by_line) do
    if n >= line and (best == nil or n < best) then
      best = n
    end
  end
  return best
end

return M
