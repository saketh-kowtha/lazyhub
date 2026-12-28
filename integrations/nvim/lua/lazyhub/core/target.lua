-- lazyhub.core.target — PURE. What `:LazyHub [path] [line]` asks for.
--
--   :LazyHub                     the repository of the current file (or the working directory)
--   :LazyHub .  |  :LazyHub dir  the repository containing that directory
--   :LazyHub file                the PR that last changed the file
--   :LazyHub file 42             the PR that last changed line 42 (also file:42)
--
-- parse(fargs) only splits the words; the shell decides whether the path is a file or a directory.
local M = {}

local MAX_LINE = 2 ^ 31 - 1

local function line_number(s)
  local n = type(s) == 'string' and s:match('^%d+$') and tonumber(s) or nil
  if n and n >= 1 and n <= MAX_LINE then
    return n
  end
  return nil
end

--- fargs -> { path = string|nil, line = integer|nil } or nil, message.
function M.parse(fargs)
  fargs = fargs or {}
  if #fargs == 0 then
    return { path = nil, line = nil }
  end
  if #fargs > 2 then
    return nil, 'usage: :LazyHub [path] [line]'
  end
  local path, line = fargs[1], nil
  if type(path) ~= 'string' or path == '' or path:find('%z') or path:find('[\r\n]') then
    return nil, 'usage: :LazyHub [path] [line]'
  end
  if fargs[2] ~= nil then
    line = line_number(fargs[2])
    if not line then
      return nil, 'line must be a positive number'
    end
  else
    -- file:42 (a trailing :N on a path that is not just digits)
    local base, n = path:match('^(.-):(%d+)$')
    if base and base ~= '' and line_number(n) then
      path, line = base, line_number(n)
    end
  end
  return { path = path, line = line }
end

--- What to do once the shell knows the path's kind ('file' | 'directory' | nil when missing).
--- -> 'repo' | 'file' | 'line', or nil, message.
function M.action(target, kind)
  if not target.path then
    return 'repo'
  end
  if kind == 'directory' then
    if target.line then
      return nil, 'a line number needs a file, not a directory'
    end
    return 'repo'
  end
  if kind == 'file' then
    return target.line and 'line' or 'file'
  end
  return nil, 'no such file or directory'
end

return M
