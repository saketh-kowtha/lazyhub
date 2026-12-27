-- lazyhub.core.reviewview — PURE. IPC data -> display-ready tables for the review features
-- (diagnostic marks, the story buffer, collision rows, error wording). Every GitHub-sourced
-- string is sanitised here (D3.6); the shell only places the results.
local sanitize = require('lazyhub.core.sanitize')
local paths = require('lazyhub.core.paths')

local M = {}

local function pos_int(n)
  return type(n) == 'number' and n == math.floor(n) and n >= 1 and n < 2 ^ 31
end
M.pos_int = pos_int

local function arr(t)
  return type(t) == 'table' and t or {}
end

-- ─── Errors ──────────────────────────────────────────────────────────────────

--- Collapse the (resp, err) pair of an ipc request into { code, message } or nil on success.
--- A refused write arrives in the legacy shape (`error = 'writes-disabled'`, `code` alongside).
function M.classify(resp, err)
  if type(resp) == 'table' then
    if resp.code == 'writes_disabled' or resp.error == 'writes-disabled' then
      return { code = 'writes_disabled', message = 'writes are disabled' }
    end
    -- Legacy methods answer `{ error = '<text>' }` (no ok flag) on failure.
    if type(resp.error) == 'string' then
      return { code = 'upstream', message = sanitize.oneline(resp.error, 120) }
    end
  end
  if err then
    return { code = tostring(err.code or 'internal'), message = sanitize.oneline(err.message or '', 120) }
  end
  if type(resp) ~= 'table' then
    return { code = 'internal', message = 'no response' }
  end
  return nil
end

--- User-facing wording for a classified error. Never echoes server text for known codes.
function M.error_text(e, what)
  what = what or 'request'
  local code = e.code
  if code == 'writes_disabled' then
    return 'writes are disabled: set allow_writes = true under [ipc] in lazyhub.toml, restart lazyhub, then retry'
  elseif code == 'rate_limited' then
    return 'rate limited by lazyhub (30 writes per minute): wait a minute and retry'
  elseif code == 'stale' then
    return 'the PR changed since the draft was started: review the new commits, then discard the draft (:LazyHubDraftDiscard) or re-add your comments'
  elseif code == 'timeout' then
    return what .. ' timed out'
  elseif code == 'repo_mismatch' or code == 'disconnected' then
    return 'no lazyhub instance is running for this repository: start lazyhub here first'
  elseif code == 'incompatible' then
    return e.message ~= '' and e.message or 'lazyhub app and plugin protocol versions differ'
  elseif code == 'not_found' then
    return what .. ': not found'
  elseif code == 'bad_params' then
    return what .. ': the app refused the parameters'
  elseif code == 'unknown_method' then
    return what .. ' is not supported by the running lazyhub: upgrade the app'
  elseif code == 'unauthorized' then
    return 'lazyhub refused the connection (token)'
  elseif code == 'upstream' then
    return what .. ' failed on GitHub'
  end
  return ('%s failed (%s)'):format(what, sanitize.oneline(code, 30))
end

-- ─── Live events ─────────────────────────────────────────────────────────────

M.LIVE_EVENTS = { 'review-comment-added', 'review-thread-resolved', 'pr-state-changed' }

--- What a pushed event means for the PR being reviewed: 'refresh' or nil.
function M.event_action(frame, pr)
  if type(frame) ~= 'table' or frame.type ~= 'event' or type(frame.event) ~= 'string' then
    return nil
  end
  local relevant = false
  for _, name in ipairs(M.LIVE_EVENTS) do
    if frame.event == name then
      relevant = true
    end
  end
  if not relevant then
    return nil
  end
  local data = type(frame.data) == 'table' and frame.data or {}
  if data.prNumber ~= nil and data.prNumber ~= pr then
    return nil
  end
  return 'refresh'
end

--- open-file event/request payload -> { file, line } | nil, err (shape only; the path is
--- validated by core.safety.open_plan).
function M.open_request(data)
  if type(data) ~= 'table' or type(data.file) ~= 'string' or data.file == '' then
    return nil, 'bad_request'
  end
  return { file = data.file, line = pos_int(data.line) and data.line or 1 }
end

-- ─── Review threads ──────────────────────────────────────────────────────────

--- Group review-comments rows by repo-relative path. Rows with an unsafe path or no usable line
--- are dropped. Text is sanitised: `text` is one line for virtual text, `body` keeps newlines.
--- Returns { [path] = { {line, user, text, body, resolved, threadId, id}... } }.
function M.threads_by_path(comments)
  local out = {}
  for _, c in ipairs(arr(comments)) do
    if type(c) == 'table' and paths.is_safe_rel(c.path) and pos_int(c.line) then
      local list = out[c.path] or {}
      out[c.path] = list
      list[#list + 1] = {
        line = c.line,
        user = sanitize.oneline(c.user or 'reviewer', 39),
        text = sanitize.oneline(c.body or '', 300),
        body = sanitize.line(c.body or ''),
        resolved = c.resolved == true,
        threadId = type(c.threadId) == 'string' and sanitize.oneline(c.threadId, 200) or nil,
        id = c.id,
      }
    end
  end
  return out
end

-- ─── Evidence marks ──────────────────────────────────────────────────────────

local function mark(path, line, severity, message, source)
  if paths.is_safe_rel(path) and pos_int(line) then
    return { path = path, line = line, severity = severity, message = sanitize.oneline(message, 300), source = source }
  end
  return nil
end

--- Marks from `claims` data (the envelope's `data`): each cited file:line of a claim.
function M.claim_marks(data)
  local out = {}
  local sev = { verified = 'HINT', contradicted = 'ERROR', unverifiable = 'WARN' }
  for _, claim in ipairs(arr(type(data) == 'table' and data.claims)) do
    local status = sev[claim.status] and claim.status or 'unverifiable'
    local label = ('claim %s: %s'):format(status, sanitize.oneline(arr(claim.untrusted).text or claim.type or '', 120))
    for _, ev in ipairs(arr(claim.evidence)) do
      local m = mark(
        ev.path,
        ev.line,
        sev[status],
        label .. ' - ' .. sanitize.oneline(ev.text or claim.reason or '', 160),
        'claims'
      )
      out[#out + 1] = m
    end
  end
  return out
end

--- Marks from `why-red` data: the changed lines a failing check points at.
function M.whyred_marks(data)
  local out = {}
  for _, check in ipairs(arr(type(data) == 'table' and data.checks)) do
    local name = sanitize.oneline(check.name or 'check', 60)
    local items = arr(check.likely_changed_lines).items
    for _, it in ipairs(arr(items)) do
      local sev = it.kind == 'changed' and 'WARN' or 'INFO'
      local m = mark(
        it.path,
        it.line,
        sev,
        ('CI %s fails near here (%s): %s'):format(name, tostring(it.kind), it.code or ''),
        'why-red'
      )
      out[#out + 1] = m
    end
  end
  return out
end

--- One-line summaries of why the PR needs attention (evidence `record.attention`).
function M.attention_lines(data)
  local out = {}
  local record = type(data) == 'table' and arr(data.record) or {}
  for _, a in ipairs(arr(record.attention)) do
    out[#out + 1] = sanitize.oneline(('%s: %s'):format(a.code or '?', a.fact or ''), 160)
  end
  return out
end

--- Base branch name and head SHA out of an evidence envelope's data (for diffview).
function M.refs_from_evidence(data)
  local ctx = type(data) == 'table' and arr(arr(data.record).context) or {}
  local base = type(ctx.base) == 'table' and ctx.base.value or nil
  local head = type(ctx.head) == 'table' and ctx.head.value or nil
  return type(base) == 'string' and base or nil, type(head) == 'string' and head or nil
end

-- ─── Story ───────────────────────────────────────────────────────────────────

--- Markdown lines for the story buffer, and `paths` (row -> repo-relative path for file rows).
function M.story_lines(data, pr)
  local lines, row_paths = {}, {}
  local function add(text, path)
    lines[#lines + 1] = sanitize.oneline(text, 400)
    if path then
      row_paths[#lines] = path
    end
  end
  add(('# Story of PR #%d'):format(pr))
  data = type(data) == 'table' and data or {}
  add(
    ('%s of %s files loaded. Press <CR> on a file to open its diff.'):format(
      tostring(pos_int(data.loaded_files) and data.loaded_files or '?'),
      tostring(pos_int(data.total_files) and data.total_files or '?')
    )
  )
  local since = arr(data.since_review)
  if since.reason then
    add('_since your last review: ' .. tostring(since.reason) .. '_')
  end
  for _, step in ipairs(arr(data.steps)) do
    add('')
    add(('## %s. %s'):format(tostring(step.index or '?'), step.title or step.kind or 'step'))
    if type(step.why) == 'string' and step.why ~= '' then
      add(step.why)
    end
    for _, f in ipairs(arr(step.files)) do
      if paths.is_safe_rel(f.path) then
        local delta = ('+%s -%s'):format(tostring(f.additions or 0), tostring(f.deletions or 0))
        add(('- %s (%s)%s'):format(f.path, delta, f.since_review and ' *changed since review*' or ''), f.path)
      end
    end
  end
  return lines, row_paths
end

-- ─── Collisions ──────────────────────────────────────────────────────────────

--- Pairs involving this PR: { { other, likely, files = { {path, detail, likely} } } }.
function M.collision_pairs(data, pr)
  local out = {}
  for _, c in ipairs(arr(type(data) == 'table' and data.collisions)) do
    local other = pos_int(c.other) and c.other or (c.a == pr and c.b) or c.a
    if pos_int(other) and other ~= pr then
      local files = {}
      for _, f in ipairs(arr(c.files)) do
        if paths.is_safe_rel(f.path) then
          files[#files + 1] =
            { path = f.path, detail = sanitize.oneline(f.detail or '', 200), likely = f.likely == true }
        end
      end
      out[#out + 1] = { other = other, likely = c.likely == true, files = files }
    end
  end
  return out
end

return M
