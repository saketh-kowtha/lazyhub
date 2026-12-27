-- lazyhub.core.qf — PURE. kind + decoded data -> quickfix entries.
--
-- kinds: checks | why-red | claims | comments. Same decoder idea as core.items: the IPC
-- `data` and `lazyhub <kind> --json` share one shape, so both go through here. Text is
-- sanitised single-line (D3.6); a path that is not a safe repo-relative path is dropped
-- (D3.5) and counted in `skipped`. The shell still realpaths each file under the repo root.
local sanitize = require('lazyhub.core.sanitize')
local paths = require('lazyhub.core.paths')
local items = require('lazyhub.core.items')

local M = {}

M.KINDS = { 'checks', 'why-red', 'claims', 'comments' }

local TEXT_MAX = 300

local function pos_int(n)
  return type(n) == 'number' and n == math.floor(n) and n > 0 and n < 2 ^ 31
end

local function txt(s)
  return sanitize.oneline(type(s) == 'number' and tostring(s) or s, TEXT_MAX)
end

local function list(v)
  return type(v) == 'table' and v or {}
end

--- A file entry, or nil when the path is unsafe.
local function file_entry(path, lnum, col, text, ty)
  if not paths.is_safe_rel(path) then
    return nil
  end
  return {
    filename = path,
    lnum = pos_int(lnum) and lnum or 1,
    col = pos_int(col) and col or 1,
    text = text,
    type = ty,
  }
end

local function result(title, entries, skipped)
  return { title = title, items = entries, skipped = skipped or 0 }
end

local function checks(data)
  local out = {}
  for _, c in ipairs(list(items.unwrap(data) and items.unwrap(data).checks)) do
    if type(c) == 'table' and c.status ~= 'incomplete' and type(c.name) == 'string' then
      local ty
      if items.is_failed(c) then
        ty = 'E'
      elseif c.status == 'queued' or c.status == 'in_progress' then
        ty = 'W'
      end
      if ty then
        local state = c.status == 'completed' and c.conclusion or c.status
        out[#out + 1] = { text = txt(('%s: %s'):format(c.name, state)), type = ty, valid = 1 }
      end
    end
  end
  return result('LazyHub: failing checks', out)
end

local function why_red(data)
  local d = items.unwrap(data)
  local out, skipped = {}, 0
  for _, c in ipairs(list(type(d) == 'table' and d.checks)) do
    if type(c) == 'table' then
      local label = txt(c.name)
      local step = type(c.failing_step) == 'string' and c.failing_step ~= '' and (' / ' .. txt(c.failing_step)) or ''
      local ex = type(c.excerpt) == 'table' and c.excerpt or {}
      local located = false
      for _, l in ipairs(list(ex.locations)) do
        local e = type(l) == 'table' and file_entry(l.path, l.line, l.col, label .. step, 'E')
        if e then
          out[#out + 1] = e
          located = true
        else
          skipped = skipped + 1
        end
      end
      local blame = type(c.likely_changed_lines) == 'table' and c.likely_changed_lines or {}
      for _, m in ipairs(list(blame.items)) do
        local e = type(m) == 'table'
          and file_entry(m.path, m.line, 1, txt(('changed (%s): %s'):format(label, m.code or '')), 'W')
        if e then
          out[#out + 1] = e
        else
          skipped = skipped + 1
        end
      end
      if not located then
        out[#out + 1] = { text = txt(label .. step .. ' (no source location)'), type = 'E', valid = 1 }
      end
    end
  end
  return result('LazyHub: why red', out, skipped)
end

local CLAIM_TYPE = { contradicted = 'E', unverifiable = 'W', verified = 'I' }

local function claims(data)
  local d = items.unwrap(data)
  local out, skipped = {}, 0
  for _, c in ipairs(list(type(d) == 'table' and d.claims)) do
    if type(c) == 'table' then
      local ty = CLAIM_TYPE[c.status] or 'I'
      local claim = type(c.untrusted) == 'table' and c.untrusted.text or ''
      local text = txt(('[%s] %s: %s'):format(txt(c.status), claim, c.reason or ''))
      local placed = false
      for _, ev in ipairs(list(c.evidence)) do
        local e = type(ev) == 'table' and ev.path ~= nil and file_entry(ev.path, ev.line, 1, text, ty)
        if e then
          out[#out + 1] = e
          placed = true
        elseif type(ev) == 'table' and ev.path ~= nil then
          skipped = skipped + 1
        end
      end
      if not placed then
        out[#out + 1] = { text = text, type = ty, valid = 1 }
      end
    end
  end
  return result('LazyHub: claims', out, skipped)
end

local function comments(data)
  local d = items.unwrap(data)
  local rows = type(d) == 'table' and (d.comments or (d[1] ~= nil and d)) or {}
  local out, skipped = {}, 0
  for _, c in ipairs(list(rows)) do
    local e = type(c) == 'table'
      and file_entry(c.path, c.line, 1, txt(('[%s] %s'):format(txt(c.user), c.body or '')), 'I')
    if e then
      out[#out + 1] = e
    else
      skipped = skipped + 1
    end
  end
  return result('LazyHub: review comments', out, skipped)
end

local BUILDERS = { checks = checks, ['why-red'] = why_red, claims = claims, comments = comments }

--- kind + data -> { title, items = {qf item...}, skipped }. nil, 'unknown_kind' for others.
function M.entries(kind, data)
  local b = BUILDERS[kind]
  if not b then
    return nil, 'unknown_kind'
  end
  return b(data)
end

return M
