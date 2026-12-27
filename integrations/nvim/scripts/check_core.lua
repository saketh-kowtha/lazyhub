-- Enforce D4: lua/lazyhub/core/** is PURE.
--   nvim -l scripts/check_core.lua [dir]      (default: lua/lazyhub/core)
-- Forbidden in core: editor/OS side effects (vim.api, vim.fn, vim.uv, vim.system, io.*, os.*, ...)
-- and any require() outside lazyhub.core.* (a core module never requires a shell, adapter
-- or feature module).
local M = {}

local FORBIDDEN = {
  'vim%.api',
  'vim%.fn',
  'vim%.uv',
  'vim%.loop',
  'vim%.system',
  'vim%.cmd',
  'vim%.env',
  'vim%.o[%.%[]',
  'vim%.bo[%.%[]',
  'vim%.wo[%.%[]',
  'vim%.go[%.%[]',
  'vim%.g[%.%[]',
  'vim%.b[%.%[]',
  'vim%.w[%.%[]',
  'vim%.t[%.%[]',
  'vim%.v[%.%[]',
  'vim%.opt',
  'vim%.notify',
  'vim%.schedule',
  'vim%.defer_fn',
  'vim%.wait',
  'vim%.ui',
  'vim%.keymap',
  'vim%.diagnostic',
  'vim%.health',
  'vim%.print',
  'vim%.fs',
  'vim%.lsp',
  'vim%.treesitter',
  'vim%.cmd',
  'io%.',
  'os%.',
  'loadstring',
  'loadfile',
  'dofile',
  'debug%.',
  'print%s*%(',
}

--- Blank string contents and drop comments. Returns code, requires (module names).
local function scan(src)
  local code, requires = {}, {}
  local i, n = 1, #src
  local out = {}
  local function push(s)
    out[#out + 1] = s
  end
  while i <= n do
    local c = src:sub(i, i)
    local two = src:sub(i, i + 1)
    if two == '--' then
      local long = src:match('^%-%-%[(=*)%[', i)
      if long then
        local close = ']' .. long .. ']'
        local e = src:find(close, i, true)
        local stop = e and (e + #close - 1) or n
        local skipped = src:sub(i, stop)
        push((skipped:gsub('[^\n]', '')))
        i = stop + 1
      else
        local e = src:find('\n', i, true) or (n + 1)
        i = e
      end
    elseif c == '"' or c == "'" then
      local j = i + 1
      while j <= n do
        local d = src:sub(j, j)
        if d == '\\' then
          j = j + 2
        elseif d == c or d == '\n' then
          break
        else
          j = j + 1
        end
      end
      local lit = src:sub(i + 1, j - 1)
      local before = table.concat(out):sub(-24)
      if before:match('require%s*%(?%s*$') then
        requires[#requires + 1] = lit
      end
      push('""')
      i = j + 1
    elseif c == '[' and src:match('^%[=*%[', i) then
      local eq = src:match('^%[(=*)%[', i)
      local close = ']' .. eq .. ']'
      local e = src:find(close, i, true)
      local stop = e and (e + #close - 1) or n
      push('""' .. (src:sub(i, stop):gsub('[^\n]', '')))
      i = stop + 1
    else
      push(c)
      i = i + 1
    end
  end
  code = table.concat(out)
  return code, requires
end

--- Check one source text. Returns a list of { line, msg }.
function M.check(src)
  local code, requires = scan(src)
  local problems = {}
  local lineno = 0
  for line in (code .. '\n'):gmatch('([^\n]*)\n') do
    lineno = lineno + 1
    for _, pat in ipairs(FORBIDDEN) do
      local init, hit = 1, false
      while true do
        local s = line:find(pat, init)
        if not s then
          break
        end
        if s == 1 or not line:sub(s - 1, s - 1):match('[%w_%.]') then
          hit = true
          break
        end
        init = s + 1
      end
      if hit then
        problems[#problems + 1] = { line = lineno, msg = 'forbidden in core: ' .. (pat:gsub('%%', '')) }
        break
      end
    end
  end
  for _, mod in ipairs(requires) do
    if not mod:match('^lazyhub%.core%.[%w_]+$') then
      problems[#problems + 1] = { line = 0, msg = 'core may only require lazyhub.core.*, found: ' .. mod }
    end
  end
  return problems
end

function M.run(dir)
  local failed = 0
  for name, kind in vim.fs.dir(dir) do
    if kind == 'file' and name:match('%.lua$') then
      local f = assert(io.open(dir .. '/' .. name, 'r'))
      local src = f:read('*a')
      f:close()
      for _, p in ipairs(M.check(src)) do
        failed = failed + 1
        vim.uv.fs_write(2, ('%s/%s:%d: %s\n'):format(dir, name, p.line, p.msg))
      end
    end
  end
  return failed
end

if arg and arg[0] and tostring(arg[0]):match('check_core%.lua$') then
  local failed = M.run(arg[1] or 'lua/lazyhub/core')
  if failed > 0 then
    vim.uv.fs_write(2, ('core purity check failed (%d problem(s))\n'):format(failed))
    os.exit(1)
  end
  print('core purity check passed')
end

return M
