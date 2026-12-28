-- lazyhub.pr_lookup — IMPERATIVE SHELL. The PR that belongs to a local branch, asked of gh directly
-- (#757): `gh pr list --head <branch>` rows are filtered by core.branch_pr, and when a fork PR is in
-- play the branch's push target is read from git (`<branch>@{push}`, then `git remote -v`).
-- Every process is an argv list; the branch is one argument.
local M = {}

local cli = require('lazyhub.cli')
local branch_pr = require('lazyhub.core.branch_pr')

--- Owner of the remote `branch` pushes to, or nil. cb(owner|nil)
local function push_owner(branch, cwd, cb)
  if branch:sub(1, 1) == '-' then
    return cb(nil)
  end
  cli.exec({ 'git', 'rev-parse', '--abbrev-ref', branch .. '@{push}' }, { cwd = cwd, timeout = 5000 }, function(ref)
    if not ref or ref.code ~= 0 then
      return cb(nil)
    end
    cli.exec({ 'git', 'remote', '-v' }, { cwd = cwd, timeout = 5000 }, function(remotes)
      cb(remotes and remotes.code == 0 and branch_pr.push_owner(ref.stdout, remotes.stdout) or nil)
    end)
  end)
end

--- The first PR row for `branch`, or nil. cb(row|nil, answered): answered is false when gh failed
--- or returned unreadable output (so a caller can keep what it showed).
---@param gh string  the gh executable
---@param branch string
---@param fields string  JSON fields wanted besides the fork fields
---@param cwd string|nil
---@param cb fun(row: table|nil, answered: boolean)
function M.for_branch(gh, branch, fields, cwd, cb)
  cli.exec(branch_pr.argv(gh, branch, fields), { cwd = cwd }, function(res)
    local ok, parsed = pcall(vim.json.decode, res and res.code == 0 and res.stdout or '')
    if not ok or type(parsed) ~= 'table' then
      return cb(nil, false)
    end
    local own = branch_pr.pick(parsed, nil)
    if own or not branch_pr.has_cross(parsed) then
      return cb(own, true)
    end
    push_owner(branch, cwd, function(owner)
      cb(branch_pr.pick(parsed, owner), true)
    end)
  end)
end

return M
