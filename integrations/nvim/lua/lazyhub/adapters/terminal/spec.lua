-- lazyhub.adapters.terminal.spec — PURE. Validation and sizing for the terminal spec
-- `{cmd=argv, cwd, size, border}` (D4). No vim.api, no vim.fn, no I/O.
local M = {}

--- A spec is valid when `cmd` is a non-empty argv list of non-empty strings without NUL.
--- @return boolean ok
--- @return string? err
function M.validate(spec)
  if type(spec) ~= 'table' then
    return false, 'spec must be a table'
  end
  local cmd = spec.cmd
  if type(cmd) ~= 'table' or #cmd == 0 then
    return false, 'cmd must be a non-empty argv list'
  end
  local count = 0
  for _ in pairs(cmd) do
    count = count + 1
  end
  if count ~= #cmd then
    return false, 'cmd must be a plain argv list'
  end
  for i, arg in ipairs(cmd) do
    if type(arg) ~= 'string' or arg == '' or arg:find('\0', 1, true) then
      return false, ('cmd[%d] must be a non-empty string without NUL'):format(i)
    end
  end
  if spec.cwd ~= nil and type(spec.cwd) ~= 'string' then
    return false, 'cwd must be a string'
  end
  if spec.border ~= nil and type(spec.border) ~= 'string' then
    return false, 'border must be a string'
  end
  if spec.size ~= nil and type(spec.size) ~= 'table' then
    return false, 'size must be a table {width, height}'
  end
  return true
end

local DEFAULT_FRACTION = 0.9

--- Window geometry for `size` on a screen of `columns` x `lines`. A value <= 1 is a
--- fraction of the screen, anything larger is a cell count. Always fits on screen.
--- @return table  { width, height, row, col }
function M.dims(size, columns, lines)
  size = size or {}
  local function axis(v, total)
    if type(v) ~= 'number' or v <= 0 then
      v = DEFAULT_FRACTION
    end
    local n = v <= 1 and math.floor(total * v) or math.floor(v)
    return math.max(1, math.min(n, total))
  end
  local width = axis(size.width, columns)
  local height = axis(size.height, lines)
  return {
    width = width,
    height = height,
    row = math.floor((lines - height) / 2),
    col = math.floor((columns - width) / 2),
  }
end

return M
