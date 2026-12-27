-- lazyhub.adapters.statusline.format — PURE. Cached PR state -> one statusline string.
-- Display: " PR #123  ✓ CI  💬 2". Empty when there is no PR (the segment hides itself).
-- Only integers and closed enums are read from the state, and the result is sanitised
-- (single line, `%` escaped) before any statusline adapter gets it (D3.6).
local M = {}

local sanitize = require('lazyhub.core.sanitize')

-- nf-oct-git-pull-request (U+F407), the same glyph the TUI uses.
local PR_ICON = '\239\144\135'

local CI_ICONS = {
  pass = '✓',
  fail = '✗',
  pending = '●',
}

local CI_GROUPS = {
  pass = 'LazyHubPass',
  fail = 'LazyHubFail',
  pending = 'LazyHubPending',
}

local function pos_int(n)
  return type(n) == 'number' and n == math.floor(n) and n > 0 and n < 2 ^ 31
end

--- PURE. The display string for a state table { prNumber, ciStatus, unresolvedThreads }.
--- @return string
function M.render(s)
  s = s or {}
  if not pos_int(s.prNumber) then
    return ''
  end
  local parts = { PR_ICON .. ' PR #' .. tostring(s.prNumber) }
  local icon = type(s.ciStatus) == 'string' and CI_ICONS[s.ciStatus]
  if icon then
    parts[#parts + 1] = ' ' .. icon .. ' CI'
  end
  if pos_int(s.unresolvedThreads) then
    parts[#parts + 1] = '  \240\159\146\172 ' .. tostring(s.unresolvedThreads)
  end
  return sanitize.statusline(table.concat(parts))
end

--- PURE. Highlight group for the CI status, or nil (plain text).
--- @return string|nil
function M.group(s)
  local ci = s and s.ciStatus
  return type(ci) == 'string' and CI_GROUPS[ci] or nil
end

return M
