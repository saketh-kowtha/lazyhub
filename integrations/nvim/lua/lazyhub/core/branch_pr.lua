-- lazyhub.core.branch_pr — PURE. `gh pr list --head <branch>` matches that branch name in every
-- fork, so a clone of cli/cli on `trunk` would get a fork's PR whose base is trunk (#757). Only a PR
-- whose head lives in this repository (isCrossRepository == false) is "the PR for this branch".
local M = {}

--- Fork PRs can share the branch name, so ask for more than one.
M.LIMIT = '30'

--- First own-repository PR of a decoded `gh pr list` result, or nil.
---@param list any decoded JSON
---@return table|nil
function M.pick(list)
  if type(list) ~= 'table' then
    return nil
  end
  for _, pr in ipairs(list) do
    if type(pr) == 'table' and pr.isCrossRepository == false then
      return pr
    end
  end
  return nil
end

--- Argv for the lookup (no shell; the branch is one argument).
---@param gh string
---@param branch string
---@param fields string  comma list, without isCrossRepository
function M.argv(gh, branch, fields)
  return { gh, 'pr', 'list', '--head', branch, '--json', fields .. ',isCrossRepository', '--limit', M.LIMIT }
end

return M
