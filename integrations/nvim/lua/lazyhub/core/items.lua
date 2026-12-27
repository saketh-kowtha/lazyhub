-- lazyhub.core.items — PURE. kind + decoded data -> picker items.
--
-- One decoder serves both sources: the IPC `data` of a P4a read method and the stdout of
-- `lazyhub <kind> --json` have the same shape (D2). Every GitHub-sourced string passes
-- through core.sanitize before it lands in a row, a preview line or a payload (D3.6).
--
-- item = { text = one-line row, ordinal = search text, preview_lines = {string...},
--          payload = { kind, number?, run?, url?, ... } }
local sanitize = require('lazyhub.core.sanitize')

local M = {}

M.KINDS = { 'prs', 'queue', 'issues', 'checks', 'notifs', 'runs' }

local ROW_MAX = 200
local FIELD_MAX = 120

local function pos_int(n)
  return type(n) == 'number' and n == math.floor(n) and n > 0 and n < 2 ^ 31
end

local function one(v, max)
  return sanitize.oneline(type(v) == 'number' and tostring(v) or v, max or FIELD_MAX)
end

--- Sanitise a multi-line string and split it into buffer-safe lines (no embedded newline).
local function lines_of(s, out, max_lines)
  s = sanitize.line(type(s) == 'string' and s or ''):gsub('\r', '')
  local n = 0
  for l in (s .. '\n'):gmatch('([^\n]*)\n') do
    n = n + 1
    if max_lines and n > max_lines then
      out[#out + 1] = '...'
      break
    end
    out[#out + 1] = l
  end
  return out
end

local function add(out, s)
  out[#out + 1] = one(s, 300)
end

--- Names from a list of strings or of tables carrying one of `keys`.
local function names(list, keys)
  local out = {}
  if type(list) ~= 'table' then
    return out
  end
  for _, v in ipairs(list) do
    local name
    if type(v) == 'string' then
      name = v
    elseif type(v) == 'table' then
      for _, k in ipairs(keys) do
        if type(v[k]) == 'string' then
          name = v[k]
          break
        elseif type(v[k]) == 'table' then
          name = v[k].login or v[k].name or v[k].slug
          if name then
            break
          end
        end
      end
    end
    if name and name ~= '' then
      out[#out + 1] = one(name, 60)
    end
  end
  return out
end

-- ─── URLs (D3.7) ─────────────────────────────────────────────────────────────

local function valid_host(host)
  return type(host) == 'string' and host:match('^[%w%.%-]+$') ~= nil and #host <= 253
end

--- True when `url` is safe to hand to vim.ui.open: https://<host>/..., no whitespace,
--- control characters or backslashes, bounded length. `host` is the configured gh host.
function M.safe_url(url, host)
  if type(url) ~= 'string' or not valid_host(host) or #url > 2048 then
    return false
  end
  if url:find('[%z\1-\32\127\\]') then
    return false
  end
  local prefix = 'https://' .. host .. '/'
  return url:sub(1, #prefix):lower() == prefix:lower() and #url > #prefix
end

--- A notification subject API URL (api.github.com/repos/o/r/pulls/1 or <host>/api/v3/...)
--- -> the web URL on the configured host. nil for anything else; the host in the input is
--- never trusted.
function M.web_url(api_url, host)
  if type(api_url) ~= 'string' or not valid_host(host) then
    return nil
  end
  local owner, repo, kind, n = api_url:match('^https://[%w%.%-]+/api/v3/repos/([%w%-%._]+)/([%w%-%._]+)/(%a+)/(%d+)$')
  if not owner then
    owner, repo, kind, n = api_url:match('^https://api%.[%w%.%-]+/repos/([%w%-%._]+)/([%w%-%._]+)/(%a+)/(%d+)$')
  end
  if not owner or (kind ~= 'pulls' and kind ~= 'issues') or #n > 9 then
    return nil
  end
  return ('https://%s/%s/%s/%s/%s'):format(host, owner, repo, kind == 'pulls' and 'pull' or 'issues', n)
end

--- A URL for a payload: the string if safe, else nil.
local function checked(url, host)
  return M.safe_url(url, host) and url or nil
end

--- GitHub logins as the server accepts them (D3.4): 1-39 chars of [A-Za-z0-9-].
function M.valid_login(s)
  return type(s) == 'string' and #s >= 1 and #s <= 39 and s:match('^[A-Za-z0-9][A-Za-z0-9-]*$') ~= nil
end

--- Split free text ("alice, @bob carol") into valid logins. Returns logins, rejected.
--- At most 15 are accepted (the server limit); extras and invalid tokens land in `rejected`.
function M.parse_logins(text)
  local ok, bad, seen = {}, {}, {}
  for tok in tostring(text or ''):gmatch('[^%s,]+') do
    tok = tok:gsub('^@', '')
    local key = tok:lower()
    if not seen[key] then
      seen[key] = true
      if M.valid_login(tok) and #ok < 15 then
        ok[#ok + 1] = tok
      else
        bad[#bad + 1] = one(tok, 40)
      end
    end
  end
  return ok, bad
end

-- ─── Command arguments -> request params (PURE) ──────────────────────────────

local BRANCH_PATTERN = '^[A-Za-z0-9._/][A-Za-z0-9._/@+-]*$'

--- kind + the command's argument word -> { params, needs_login?, gh_args? } | nil, usage.
--- `needs_login` names the param that must carry the signed-in login ('assignee'|'author').
--- `mentioned` has no server filter; it carries `gh_args` for the argv-only gh fallback.
function M.params(kind, arg)
  if arg == '' then
    arg = nil
  end
  if kind == 'prs' then
    local scopes = { open = nil, mine = 'own', review = 'reviewing' }
    if arg ~= nil and arg ~= 'open' and scopes[arg] == nil then
      return nil, 'usage: :LazyHubPRs [open|mine|review]'
    end
    return { params = { state = 'open', scope = arg and scopes[arg] or nil } }
  elseif kind == 'issues' then
    if arg == nil or arg == 'open' then
      return { params = { state = 'open' } }
    elseif arg == 'assigned' then
      return { params = { state = 'open' }, needs_login = 'assignee' }
    elseif arg == 'created' then
      return { params = { state = 'open' }, needs_login = 'author' }
    elseif arg == 'mentioned' then
      return {
        params = { state = 'open' },
        gh_args = {
          'issue',
          'list',
          '--mention',
          '@me',
          '--state',
          'open',
          '--limit',
          '50',
          '--json',
          'number,title,state,author,labels,assignees,url,updatedAt',
        },
      }
    end
    return nil, 'usage: :LazyHubIssues [assigned|mentioned|created]'
  elseif kind == 'runs' then
    if arg == nil then
      return { params = {} }
    end
    if #arg > 255 or not arg:match(BRANCH_PATTERN) then
      return nil, 'usage: :LazyHubRuns [branch]'
    end
    return { params = { branch = arg } }
  end
  return { params = {} }
end

-- ─── Decoding ────────────────────────────────────────────────────────────────

local function list(v)
  return type(v) == 'table' and v or {}
end

--- The `lazyhub <kind> --json` envelope ({schema_version, tool, data}) -> its data. IPC review
--- methods return the same envelope as `data`; other kinds return their data directly.
function M.unwrap(data)
  if type(data) == 'table' and data.schema_version ~= nil and type(data.data) == 'table' then
    return data.data
  end
  return data
end

--- kind + data -> rows (a list of raw tables), meta ({ truncated, next_cursor }).
function M.rows(kind, data)
  local meta = { truncated = false }
  local inner = M.unwrap(data)
  if type(inner) ~= 'table' then
    return {}, meta
  end
  if kind == 'prs' or kind == 'issues' then
    meta.truncated = inner.hasNextPage == true
    meta.next_cursor = type(inner.nextCursor) == 'string' and inner.nextCursor or nil
    -- A bare array is what `gh ... --json` prints (the `mentioned` fallback).
    return list(inner.items or (inner[1] ~= nil and inner) or {}), meta
  elseif kind == 'queue' then
    local out = {}
    for _, g in ipairs(list(inner.groups)) do
      for _, row in ipairs(list(type(g) == 'table' and g.items)) do
        if type(row) == 'table' then
          out[#out + 1] = vim.tbl_extend('keep', { group_label = g.label }, row)
        end
      end
    end
    meta.truncated = type(data) == 'table' and data.complete == false
    return out, meta
  elseif kind == 'checks' then
    meta.truncated = inner.truncated == true or inner.partial == true
    return list(inner.checks), meta
  elseif kind == 'notifs' then
    meta.truncated = inner.truncated == true or inner.partial == true
    return list(inner.notifications), meta
  elseif kind == 'runs' then
    -- IPC: { runs = [...] }; a bare array is accepted too.
    return inner.runs and list(inner.runs) or inner, meta
  end
  return {}, meta
end

-- ─── Row builders: raw row -> item | nil ─────────────────────────────────────

local function item(text, preview, payload)
  return { text = text, ordinal = text, preview_lines = preview, payload = payload }
end

local function ci_label(cs)
  if type(cs) ~= 'table' then
    return nil
  end
  if (tonumber(cs.failing) or 0) > 0 then
    return 'CI failing'
  elseif (tonumber(cs.pending) or 0) > 0 then
    return 'CI pending'
  end
  return 'CI ok'
end

local function build_pr(r, host)
  if type(r) ~= 'table' or not pos_int(r.number) then
    return nil
  end
  local author = type(r.author) == 'table' and one(r.author.login, 40) or ''
  local flags = {}
  if r.isDraft == true then
    flags[#flags + 1] = 'draft'
  end
  local ci = ci_label(r.checkSummary)
  if ci then
    flags[#flags + 1] = ci
  end
  local decision = type(r.reviewDecision) == 'string' and one((r.reviewDecision:lower():gsub('_', ' ')), 30) or ''
  if decision ~= '' then
    flags[#flags + 1] = decision
  end
  local text = sanitize.oneline(
    ('#%d %s%s%s'):format(
      r.number,
      one(r.title, 100),
      author ~= '' and ('  @' .. author) or '',
      #flags > 0 and ('  [' .. table.concat(flags, ', ') .. ']') or ''
    ),
    ROW_MAX
  )
  local pv = {}
  add(pv, ('#%d %s'):format(r.number, one(r.title, 200)))
  pv[#pv + 1] = ''
  add(pv, ('state: %s%s'):format(one(r.state, 20), r.isDraft == true and ' (draft)' or ''))
  if author ~= '' then
    add(pv, 'author: @' .. author)
  end
  if r.headRefName then
    add(pv, ('branch: %s -> %s'):format(one(r.headRefName, 80), one(r.baseRefName, 80)))
  end
  if ci then
    add(pv, ci)
  end
  if decision ~= '' then
    add(pv, 'review: ' .. decision)
  end
  local reviewers = names(r.reviewRequests, { 'login', 'name', 'slug', 'requestedReviewer' })
  if #reviewers > 0 then
    add(pv, 'review requested: ' .. table.concat(reviewers, ', '))
  end
  local labels = names(r.labels, { 'name' })
  if #labels > 0 then
    add(pv, 'labels: ' .. table.concat(labels, ', '))
  end
  return item(text, pv, {
    kind = 'pr',
    number = r.number,
    url = checked(r.url, host),
    branch = type(r.headRefName) == 'string' and one(r.headRefName, 255) or nil,
    reviewers = reviewers,
  })
end

local function build_queue(r, host)
  if type(r) ~= 'table' or not pos_int(r.number) then
    return nil
  end
  local title = type(r.untrusted) == 'table' and one(r.untrusted.title, 100) or ''
  local group = one(r.group_label or r.group, 30)
  local login = type(r.author) == 'table' and one(r.author.login, 40) or ''
  local text =
    sanitize.oneline(('[%s] #%d %s%s'):format(group, r.number, title, login ~= '' and ('  @' .. login) or ''), ROW_MAX)
  local pv = {}
  add(pv, ('#%d %s'):format(r.number, title))
  pv[#pv + 1] = ''
  if r.repo then
    add(pv, 'repo: ' .. one(r.repo, 100))
  end
  add(pv, 'group: ' .. group)
  if r.why then
    add(pv, 'why: ' .. one(r.why, 200))
  end
  for _, reason in ipairs(list(r.reasons)) do
    if type(reason) == 'table' and reason.text then
      add(pv, ' - ' .. one(reason.text, 200))
    end
  end
  for _, k in ipairs({ 'checks', 'review_decision', 'mergeable', 'updated_at' }) do
    if r[k] ~= nil and type(r[k]) ~= 'table' then
      add(pv, (k:gsub('_', ' ')) .. ': ' .. one(r[k], 40))
    end
  end
  return item(text, pv, { kind = 'pr', number = r.number, url = checked(r.url, host) })
end

local function build_issue(r, host)
  if type(r) ~= 'table' or not pos_int(r.number) then
    return nil
  end
  local author = type(r.author) == 'table' and one(r.author.login, 40) or ''
  local labels = names(r.labels, { 'name' })
  local text = sanitize.oneline(
    ('#%d %s%s%s'):format(
      r.number,
      one(r.title, 100),
      author ~= '' and ('  @' .. author) or '',
      #labels > 0 and ('  [' .. table.concat(labels, ', ') .. ']') or ''
    ),
    ROW_MAX
  )
  local pv = {}
  add(pv, ('#%d %s'):format(r.number, one(r.title, 200)))
  pv[#pv + 1] = ''
  add(pv, 'state: ' .. one(r.state, 20))
  if author ~= '' then
    add(pv, 'author: @' .. author)
  end
  local assignees = names(r.assignees, { 'login', 'name' })
  if #assignees > 0 then
    add(pv, 'assignees: ' .. table.concat(assignees, ', '))
  end
  if #labels > 0 then
    add(pv, 'labels: ' .. table.concat(labels, ', '))
  end
  if type(r.commentCount) == 'number' then
    add(pv, 'comments: ' .. r.commentCount)
  end
  if type(r.body) == 'string' and r.body ~= '' then
    pv[#pv + 1] = ''
    lines_of(r.body, pv, 40)
  end
  return item(text, pv, { kind = 'issue', number = r.number, url = checked(r.url, host) })
end

local FAILED = { failure = true, timed_out = true, cancelled = true, startup_failure = true, action_required = true }
M.FAILED = FAILED

local function state_of(r)
  if r.status == 'completed' and type(r.conclusion) == 'string' then
    return r.conclusion
  end
  return type(r.status) == 'string' and r.status or 'unknown'
end

--- True for a check/run row that finished badly (used by core.qf and the picker).
function M.is_failed(row)
  return type(row) == 'table' and FAILED[state_of(row)] == true
end

local function build_check(r, host)
  if type(r) ~= 'table' or r.status == 'incomplete' or type(r.name) ~= 'string' then
    return nil
  end
  local st = one(state_of(r), 30)
  local text = sanitize.oneline(('[%s] %s'):format(st, one(r.name, 120)), ROW_MAX)
  local pv = {}
  add(pv, one(r.name, 200))
  pv[#pv + 1] = ''
  add(pv, 'state: ' .. st)
  if r.appName then
    add(pv, 'app: ' .. one(r.appName, 60))
  end
  if r.startedAt then
    add(pv, 'started: ' .. one(r.startedAt, 40))
  end
  if r.completedAt then
    add(pv, 'completed: ' .. one(r.completedAt, 40))
  end
  return item(text, pv, { kind = 'check', url = checked(r.url, host), failed = M.is_failed(r) })
end

local function build_notif(r, host)
  if type(r) ~= 'table' or type(r.subject) ~= 'table' then
    return nil
  end
  local repo = type(r.repository) == 'table' and one(r.repository.fullName, 100) or ''
  local url = M.web_url(r.subject.url, host)
  local text = sanitize.oneline(
    ('%s%s %s  (%s)'):format(r.unread == true and '* ' or '', repo, one(r.subject.title, 100), one(r.subject.type, 20)),
    ROW_MAX
  )
  local pv = {}
  add(pv, one(r.subject.title, 200))
  pv[#pv + 1] = ''
  add(pv, 'repo: ' .. repo)
  add(pv, 'type: ' .. one(r.subject.type, 30))
  add(pv, 'reason: ' .. one(r.reason, 40))
  add(pv, 'updated: ' .. one(r.updatedAt, 40))
  add(pv, r.unread == true and 'unread' or 'read')
  local number = url and tonumber(url:match('/(%d+)$')) or nil
  return item(text, pv, { kind = 'notif', url = url, number = pos_int(number) and number or nil })
end

local function build_run(r, host)
  if type(r) ~= 'table' or not pos_int(r.databaseId) then
    return nil
  end
  local st = one(state_of(r), 30)
  local name = one(r.workflowName or r.name, 80)
  local text = sanitize.oneline(('[%s] %s  %s  #%d'):format(st, name, one(r.headBranch, 60), r.databaseId), ROW_MAX)
  local pv = {}
  add(pv, ('%s #%d'):format(name, r.databaseId))
  pv[#pv + 1] = ''
  add(pv, 'state: ' .. st)
  add(pv, 'branch: ' .. one(r.headBranch, 80))
  add(pv, 'event: ' .. one(r.event, 30))
  add(pv, 'created: ' .. one(r.createdAt, 40))
  return item(text, pv, { kind = 'run', run = r.databaseId, url = checked(r.url, host), failed = M.is_failed(r) })
end

local BUILDERS = {
  prs = build_pr,
  queue = build_queue,
  issues = build_issue,
  checks = build_check,
  notifs = build_notif,
  runs = build_run,
}

--- kind + data -> items, meta. Malformed rows are skipped, never fatal. `opts.host` is the
--- configured gh host (default github.com); only https://<host>/ URLs survive into payloads.
function M.build(kind, data, opts)
  local builder = BUILDERS[kind]
  if not builder then
    return {}, { truncated = false, skipped = 0 }
  end
  local host = (opts and opts.host) or 'github.com'
  local rows, meta = M.rows(kind, data)
  local out = {}
  for _, row in ipairs(rows) do
    local it = builder(row, host)
    if it then
      out[#out + 1] = it
    end
  end
  meta.skipped = #rows - #out
  return out, meta
end

return M
