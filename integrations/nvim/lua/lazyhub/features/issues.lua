-- lazyhub.features.issues — :LazyHubIssues [assigned|mentioned|created]: issues in a picker.
-- `assigned` / `created` filter by the signed-in login (resolved once through `gh api user`);
-- `mentioned` has no server filter and runs `gh issue list --mention @me` (argv list).
local common = require('lazyhub.features.common')
local cli = require('lazyhub.cli')
local items = require('lazyhub.core.items')

local M = {}

local function show(title, data, err)
  if err then
    return common.report(err)
  end
  common.pick(title, 'issues', data, common.actions_for('issue'))
end

function M.run(fargs)
  local spec, usage = items.params('issues', fargs[1])
  if not spec then
    return common.say(usage, vim.log.levels.WARN)
  end
  local title = 'LazyHub issues' .. (fargs[1] and (' (' .. fargs[1] .. ')') or '')
  if spec.gh_args then
    local gh = vim.fn.exepath('gh')
    if gh == '' then
      return common.say('gh not found on PATH', vim.log.levels.WARN)
    end
    local argv = vim.list_extend({ gh }, spec.gh_args)
    return cli.exec(argv, { timeout = 30000 }, function(res, err)
      if not res or res.code ~= 0 then
        return common.report(err or { code = 'upstream', message = 'gh issue list failed' })
      end
      local ok, data = pcall(vim.json.decode, res.stdout)
      show(title, ok and data or nil, not ok and { code = 'internal', message = 'gh returned invalid JSON' } or nil)
    end)
  end
  local function go(params)
    common.fetch('issues', params, function(data, err)
      show(title, data, err)
    end)
  end
  if spec.needs_login then
    return common.login(function(login)
      if not login then
        return common.say('could not determine the signed-in GitHub login (gh auth status)', vim.log.levels.WARN)
      end
      go(vim.tbl_extend('force', spec.params, { [spec.needs_login] = login }))
    end)
  end
  go(spec.params)
end

function M.setup()
  common.command(
    'LazyHubIssues',
    M.run,
    'Pick an issue (assigned|mentioned|created)',
    { 'assigned', 'mentioned', 'created' }
  )
end

return M
