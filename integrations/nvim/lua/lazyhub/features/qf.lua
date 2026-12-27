-- lazyhub.features.qf — :LazyHubQf {checks|why-red|claims|comments} [pr]: fill the quickfix list.
--
-- fetch -> core.qf (sanitised text, unsafe paths dropped) -> localize (join under the repo
-- root, realpath containment, D3.5) -> setqflist. why-red also jumps to the first location.
-- Files are never opened through vim.cmd with data: the list is data, `:cfirst` takes none.
local common = require('lazyhub.features.common')
local qf = require('lazyhub.core.qf')
local paths = require('lazyhub.core.paths')

local M = {}

--- Entries with a filename -> absolute paths under `root`; an entry whose realpath leaves
--- the root (symlink) is dropped. Returns entries, dropped count. Shell: touches the fs.
function M.localize(entries, root)
  local real_root = vim.uv.fs_realpath(root) or root
  local out, dropped = {}, 0
  for _, e in ipairs(entries) do
    if e.filename == nil then
      out[#out + 1] = e
    else
      local abs = paths.join_under(root, e.filename)
      local real = abs and (vim.uv.fs_realpath(abs) or abs)
      -- A missing file cannot escape through a symlink; one that exists must stay inside.
      local inside = abs and (vim.uv.fs_realpath(abs) == nil or paths.within(real_root, real))
      if inside then
        out[#out + 1] = vim.tbl_extend('force', e, { filename = abs })
      else
        dropped = dropped + 1
      end
    end
  end
  return out, dropped
end

local SOURCE = { checks = 'checks', ['why-red'] = 'why-red', claims = 'claims', comments = 'comments' }

local function params_for(kind, pr)
  if kind == 'comments' then
    return { prNumber = pr }
  end
  return { pr = pr }
end

function M.run(fargs)
  local kind = fargs[1]
  if not kind or not SOURCE[kind] then
    return common.say('usage: :LazyHubQf {' .. table.concat(qf.KINDS, '|') .. '} [pr]', vim.log.levels.WARN)
  end
  common.resolve_pr(fargs[2], function(pr)
    if not pr then
      return
    end
    common.fetch(SOURCE[kind], params_for(kind, pr), function(data, err)
      if err then
        return common.report(err)
      end
      local res = qf.entries(kind, data)
      local root = vim.fs.root(vim.uv.cwd(), '.git') or vim.uv.cwd()
      local entries, dropped = M.localize(res.items, root)
      vim.fn.setqflist({}, ' ', { title = res.title .. (' #%d'):format(pr), items = entries })
      local skipped = res.skipped + dropped
      if skipped > 0 then
        common.say(('%d location(s) skipped (unsafe or outside the repository)'):format(skipped), vim.log.levels.WARN)
      end
      if #entries == 0 then
        return common.say('nothing to list for ' .. kind .. ' #' .. pr)
      end
      vim.cmd.copen()
      if kind == 'why-red' then
        pcall(vim.cmd.cfirst)
      end
    end)
  end)
end

function M.setup()
  common.command('LazyHubQf', M.run, 'Fill quickfix from checks, why-red, claims or comments', qf.KINDS)
end

return M
