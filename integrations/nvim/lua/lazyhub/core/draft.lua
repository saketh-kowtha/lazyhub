-- lazyhub.core.draft — PURE, immutable. The client-side pending review (D2): comments, a
-- body and an event, submitted as ONE `review-submit` call. Every operation returns a new
-- table (or nil, err) and never touches its argument.
--
-- Limits mirror the server (src/ipc/write-model.js): bodies <= 65,536 characters, <= 100
-- comments, no NUL/C0 controls other than \n and \t (CR is normalised away here, because the
-- server rejects it).
local sanitize = require('lazyhub.core.sanitize')
local paths = require('lazyhub.core.paths')

local M = {}

M.BODY_MAX = 65536
M.COMMENTS_MAX = 100
M.EVENTS = { APPROVE = true, REQUEST_CHANGES = true, COMMENT = true }
M.VERSION = 1

--- Characters in a UTF-8 string (continuation bytes are not counted).
local function char_len(s)
  return #s - select(2, s:gsub('[\128-\191]', ''))
end

--- Normalise text typed by the user: CRLF/CR -> LF, strip every control the server rejects.
function M.clean(text)
  if type(text) ~= 'string' then
    return ''
  end
  text = text:gsub('\r\n', '\n'):gsub('\r', '\n')
  return sanitize.line(text)
end

local function is_pos_int(n)
  return type(n) == 'number' and n == math.floor(n) and n >= 1 and n < 2 ^ 31
end

--- A fresh draft for one PR.
function M.new(pr)
  return { version = M.VERSION, pr = pr, event = 'COMMENT', body = '', comments = {} }
end

local function copy(d)
  local out = { version = d.version, pr = d.pr, event = d.event, body = d.body, head_sha = d.head_sha, comments = {} }
  for i, c in ipairs(d.comments) do
    out.comments[i] = c
  end
  return out
end

--- Record the PR head the draft was written against. Only the first one sticks (the draft's
--- creation head) and only a 40-hex SHA is accepted; anything else returns the draft unchanged.
function M.set_head_sha(d, sha)
  if d.head_sha ~= nil or type(sha) ~= 'string' or not sha:match('^%x+$') or #sha ~= 40 then
    return d
  end
  local out = copy(d)
  out.head_sha = sha:lower()
  return out
end

--- Validate and normalise one comment spec. Returns comment | nil, err.
--- { path, line, side = 'LEFT'|'RIGHT', start_line? (< line), body }
local function make_comment(c)
  if type(c) ~= 'table' then
    return nil, 'bad_comment'
  end
  if not paths.is_safe_rel(c.path) or #c.path > 1024 then
    return nil, 'bad_path'
  end
  if c.side ~= 'LEFT' and c.side ~= 'RIGHT' then
    return nil, 'bad_side'
  end
  if not is_pos_int(c.line) then
    return nil, 'bad_line'
  end
  local start_line = c.start_line
  if start_line ~= nil and (not is_pos_int(start_line) or start_line >= c.line) then
    return nil, 'bad_range'
  end
  local body = M.clean(c.body)
  if body:match('^%s*$') then
    return nil, 'empty_comment'
  end
  if char_len(body) > M.BODY_MAX then
    return nil, 'comment_too_long'
  end
  return { path = c.path, line = c.line, side = c.side, start_line = start_line, body = body }
end

--- Append a comment. Returns draft', index | nil, err.
function M.add_comment(d, c)
  if #d.comments >= M.COMMENTS_MAX then
    return nil, 'too_many_comments'
  end
  local made, err = make_comment(c)
  if not made then
    return nil, err
  end
  local out = copy(d)
  out.comments[#out.comments + 1] = made
  return out, #out.comments
end

--- Replace fields of comment `idx` (only body/line/start_line/side/path are considered).
function M.edit_comment(d, idx, patch)
  local old = d.comments[idx]
  if not old then
    return nil, 'no_such_comment'
  end
  local merged = {}
  for k, v in pairs(old) do
    merged[k] = v
  end
  for k, v in pairs(patch or {}) do
    if k == 'path' or k == 'line' or k == 'side' or k == 'start_line' or k == 'body' then
      merged[k] = v
    end
  end
  local made, err = make_comment(merged)
  if not made then
    return nil, err
  end
  local out = copy(d)
  out.comments[idx] = made
  return out
end

function M.remove_comment(d, idx)
  if not d.comments[idx] then
    return nil, 'no_such_comment'
  end
  local out = copy(d)
  table.remove(out.comments, idx)
  return out
end

function M.set_body(d, body)
  local text = M.clean(body)
  if char_len(text) > M.BODY_MAX then
    return nil, 'body_too_long'
  end
  local out = copy(d)
  out.body = text
  return out
end

function M.set_event(d, event)
  if not M.EVENTS[event] then
    return nil, 'bad_event'
  end
  local out = copy(d)
  out.event = event
  return out
end

--- Map the :LazyHubSubmit argument to a GitHub event.
function M.event_from_word(word)
  local map = { approve = 'APPROVE', request = 'REQUEST_CHANGES', comment = 'COMMENT' }
  return type(word) == 'string' and map[word:lower()] or nil
end

--- Comments, distinct files, body length: what the confirmation shows.
function M.summary(d)
  local files, n = {}, 0
  for _, c in ipairs(d.comments) do
    if not files[c.path] then
      files[c.path] = true
      n = n + 1
    end
  end
  return { comments = #d.comments, files = n, event = d.event, body_chars = char_len(d.body or ''), pr = d.pr }
end

--- Exactly the `review-submit` params, nothing else. Returns payload | nil, err.
--- Keys: pr, event, body (omitted when empty), comments[{path,line,side,startLine?,body}]
--- (omitted when empty: an empty Lua table would encode as an object).
function M.to_submit_payload(d)
  if not is_pos_int(d.pr) then
    return nil, 'bad_pr'
  end
  if not M.EVENTS[d.event] then
    return nil, 'bad_event'
  end
  local body = M.clean(d.body)
  if char_len(body) > M.BODY_MAX then
    return nil, 'body_too_long'
  end
  if #d.comments > M.COMMENTS_MAX then
    return nil, 'too_many_comments'
  end
  local out = { pr = d.pr, event = d.event, headSha = d.head_sha }
  if not body:match('^%s*$') then
    out.body = body
  end
  if #d.comments > 0 then
    out.comments = {}
    for i, c in ipairs(d.comments) do
      local made, err = make_comment(c)
      if not made then
        return nil, err
      end
      out.comments[i] = {
        path = made.path,
        line = made.line,
        side = made.side,
        startLine = made.start_line,
        body = made.body,
      }
    end
  end
  -- GitHub (and the server) refuse an empty COMMENT or REQUEST_CHANGES review.
  if d.event ~= 'APPROVE' and out.body == nil and out.comments == nil then
    return nil, 'empty_review'
  end
  return out
end

-- ─── Persistence format ──────────────────────────────────────────────────────

--- JSON text for the on-disk draft.
function M.encode(d)
  local payload = {
    version = d.version,
    pr = d.pr,
    event = d.event,
    body = d.body,
    head_sha = d.head_sha,
    comments = d.comments,
  }
  if #d.comments == 0 then
    payload.comments = vim.empty_dict()
  end
  return vim.json.encode(payload)
end

--- Rebuild a draft from untrusted JSON text, re-validating every field. Returns draft | nil, err.
function M.decode(text, pr)
  if type(text) ~= 'string' or text == '' then
    return nil, 'empty'
  end
  local ok, raw = pcall(vim.json.decode, text)
  if not ok or type(raw) ~= 'table' or raw.version ~= M.VERSION then
    return nil, 'bad_draft'
  end
  if raw.pr ~= pr then
    return nil, 'wrong_pr'
  end
  local d = M.new(pr)
  local with_event = M.set_event(d, raw.event or 'COMMENT')
  if not with_event then
    return nil, 'bad_event'
  end
  local with_body = M.set_body(with_event, type(raw.body) == 'string' and raw.body or '')
  if not with_body then
    return nil, 'body_too_long'
  end
  d = M.set_head_sha(with_body, raw.head_sha)
  if type(raw.comments) == 'table' then
    for _, c in ipairs(raw.comments) do
      local nd, err = M.add_comment(d, c)
      if not nd then
        return nil, err
      end
      d = nd
    end
  end
  return d
end

--- File name for a draft: `<host>_<owner>_<repo>_<pr>.json`. Every component is validated, not
--- repaired, so two different repos can never share a file. Host and owner never contain `_`
--- (hostnames and GitHub logins), which keeps the name unambiguous. Returns name | nil, err.
function M.filename(host, owner, repo, pr)
  local function bad(s, pat, max)
    return type(s) ~= 'string' or s == '' or #s > max or not s:match(pat) or s:find('..', 1, true) ~= nil
  end
  if bad(host, '^[A-Za-z0-9][A-Za-z0-9.-]*$', 100) then
    return nil, 'bad_host'
  end
  if bad(owner, '^[A-Za-z0-9][A-Za-z0-9-]*$', 39) then
    return nil, 'bad_owner'
  end
  if bad(repo, '^[A-Za-z0-9._-]+$', 100) or repo:sub(1, 1) == '.' then
    return nil, 'bad_repo'
  end
  if not is_pos_int(pr) then
    return nil, 'bad_pr'
  end
  return ('%s_%s_%s_%d.json'):format(host:lower(), owner, repo, pr)
end

-- ─── Editable text form (:LazyHubDraft) ──────────────────────────────────────

local SECTION = '^=== comment (%d+) '

local function escape(line)
  if line:match('^ *===') then
    return ' ' .. line
  end
  return line
end

local function unescape(line)
  if line:match('^ +===') then
    return line:sub(2)
  end
  return line
end

local function split(text)
  local out = {}
  if text == '' then
    return out
  end
  for l in (text .. '\n'):gmatch('([^\n]*)\n') do
    out[#out + 1] = l
  end
  return out
end

--- The draft as buffer lines. Anchors are shown in section headers and are read-only.
function M.render(d)
  local lines = {
    ('# lazyhub review draft for PR #%d'):format(d.pr),
    '# Edit the event, the body or a comment body, then :write. Delete a whole',
    '# "=== comment N" section to drop that comment. Anchors cannot be changed.',
    'event: ' .. d.event,
    '=== body ===',
  }
  for _, l in ipairs(split(d.body)) do
    lines[#lines + 1] = escape(l)
  end
  for i, c in ipairs(d.comments) do
    local range = c.start_line and ('%d-%d'):format(c.start_line, c.line) or tostring(c.line)
    lines[#lines + 1] = ('=== comment %d %s:%s %s ==='):format(i, c.path, range, c.side)
    for _, l in ipairs(split(c.body)) do
      lines[#lines + 1] = escape(l)
    end
  end
  return lines
end

--- Apply edited buffer `lines` to draft `d`. Only the event, body and the bodies of existing
--- comments can change; a missing section removes that comment. Returns draft' | nil, err.
function M.parse(d, lines)
  local event, body_lines, cur, sections, order = d.event, {}, nil, {}, {}
  local in_body = false
  for _, raw in ipairs(lines) do
    local line = raw:gsub('\r$', '')
    local idx = line:match(SECTION)
    if idx then
      idx = tonumber(idx)
      if not d.comments[idx] or sections[idx] then
        return nil, 'bad_section'
      end
      sections[idx] = {}
      order[#order + 1] = idx
      cur, in_body = sections[idx], false
    elseif line == '=== body ===' and not in_body and cur == nil then
      in_body = true
    elseif cur == nil and not in_body then
      local e = line:match('^event: (%u[%u_]*)$')
      if e then
        event = e
      end
    elseif in_body and cur == nil then
      body_lines[#body_lines + 1] = unescape(line)
    elseif cur then
      cur[#cur + 1] = unescape(line)
    end
  end
  local out, err = M.set_event(d, event)
  if not out then
    return nil, err
  end
  out, err = M.set_body(out, (table.concat(body_lines, '\n'):gsub('^\n+', ''):gsub('%s+$', '')))
  if not out then
    return nil, err
  end
  local kept = {}
  for _, idx in ipairs(order) do
    local c = d.comments[idx]
    local made, merr = make_comment({
      path = c.path,
      line = c.line,
      side = c.side,
      start_line = c.start_line,
      body = (table.concat(sections[idx], '\n'):gsub('^\n+', ''):gsub('%s+$', '')),
    })
    if not made then
      return nil, merr
    end
    kept[#kept + 1] = made
  end
  out = copy(out)
  out.comments = kept
  return out
end

return M
