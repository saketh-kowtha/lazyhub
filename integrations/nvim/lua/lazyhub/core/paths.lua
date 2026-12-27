-- lazyhub.core.paths — PURE. Repo-relative path validation (D3.5).
-- The shell must still realpath the result and call `within` before opening anything.
local M = {}

M.MAX_LEN = 4096

--- True when `p` is a safe repo-relative path: non-empty string, no NUL or control
--- characters, no backslash, not absolute (POSIX or drive letter), no `..` segment.
function M.is_safe_rel(p)
  if type(p) ~= 'string' or p == '' or #p > M.MAX_LEN then
    return false
  end
  if p:find('[%z\1-\31\127]') or p:find('\\', 1, true) then
    return false
  end
  if p:sub(1, 1) == '/' or p:match('^%a:') then
    return false
  end
  for seg in (p .. '/'):gmatch('([^/]*)/') do
    if seg == '..' then
      return false
    end
  end
  return true
end

--- Lexically normalise a safe relative path: drop `.` and empty segments.
local function normalise(p)
  local out = {}
  for seg in (p .. '/'):gmatch('([^/]*)/') do
    if seg ~= '' and seg ~= '.' then
      out[#out + 1] = seg
    end
  end
  return table.concat(out, '/')
end

--- Join a safe relative path under an absolute root. Returns nil, err on any violation.
function M.join_under(root, p)
  if type(root) ~= 'string' or root:sub(1, 1) ~= '/' then
    return nil, 'root_not_absolute'
  end
  if not M.is_safe_rel(p) then
    return nil, 'unsafe_path'
  end
  local rel = normalise(p)
  if rel == '' then
    return nil, 'unsafe_path'
  end
  return (root:gsub('/+$', '')) .. '/' .. rel
end

--- True when `path` equals `root` or lies under it. Both must already be realpath'd by
--- the caller (so a symlink cannot escape).
function M.within(root, path)
  if type(root) ~= 'string' or type(path) ~= 'string' or root == '' or path == '' then
    return false
  end
  root = root:gsub('/+$', '')
  if root == '' then
    return path:sub(1, 1) == '/'
  end
  return path == root or path:sub(1, #root + 1) == root .. '/'
end

return M
