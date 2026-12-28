-- lazyhub.core.branch_pr — PURE. `gh pr list --head <branch>` matches that branch name in every
-- fork, so a clone of cli/cli on `trunk` would get a stranger's fork PR whose base is trunk (#757).
-- A PR belongs to the branch when its head is this repository, or when its head repository is owned
-- by whoever the branch pushes to (a contributor's own fork PR).
local M = {}

--- Fork PRs can share the branch name, so ask for more than one.
M.LIMIT = '30'

--- The owner in a git remote URL (https, ssh://, scp-like git@host:owner/repo), or nil.
---@param url any
---@return string|nil
function M.owner_from_url(url)
  if type(url) ~= 'string' then
    return nil
  end
  url = vim.trim(url)
  local path = url:match('^%a[%w+.-]*://[^/]+/(.+)$') or url:match('^[^/@%s]+@[^:/%s]+:(.+)$')
  if not path then
    return nil
  end
  local owner, repo = path:match('^([^/%s]+)/([^/%s]+)/?$')
  if not owner or repo == '' then
    return nil
  end
  return owner
end

--- Owner of the remote a branch pushes to, from `git rev-parse --abbrev-ref <b>@{push}` output
--- ("fork/feat") and `git remote -v` output. nil when either does not say.
---@param push_ref string
---@param remotes string
---@return string|nil
function M.push_owner(push_ref, remotes)
  local ref = vim.trim(push_ref or '')
  local best, url
  for line in (remotes or ''):gmatch('[^\n]+') do
    local name, u = line:match('^(%S+)%s+(%S+)')
    if name and ref:sub(1, #name + 1) == name .. '/' and (not best or #name > #best) then
      best, url = name, u
    end
  end
  return url and M.owner_from_url(url) or nil
end

--- First PR of a decoded `gh pr list` result whose head is this repository or is owned by
--- `push_owner` (case-insensitive), or nil.
---@param list any decoded JSON
---@param push_owner string|nil
---@return table|nil
function M.pick(list, push_owner)
  if type(list) ~= 'table' then
    return nil
  end
  local want = type(push_owner) == 'string' and push_owner ~= '' and push_owner:lower() or nil
  for _, pr in ipairs(list) do
    if type(pr) == 'table' then
      local owner = type(pr.headRepositoryOwner) == 'table' and pr.headRepositoryOwner.login or nil
      if pr.isCrossRepository == false or (want and type(owner) == 'string' and owner:lower() == want) then
        return pr
      end
    end
  end
  return nil
end

--- True when some row is a cross-repository PR (so the push owner is worth looking up).
---@param list any
---@return boolean
function M.has_cross(list)
  if type(list) ~= 'table' then
    return false
  end
  for _, pr in ipairs(list) do
    if type(pr) == 'table' and pr.isCrossRepository ~= false then
      return true
    end
  end
  return false
end

--- Argv for the lookup (no shell; the branch is one argument).
---@param gh string
---@param branch string
---@param fields string  comma list, without the fork fields
function M.argv(gh, branch, fields)
  return {
    gh,
    'pr',
    'list',
    '--head',
    branch,
    '--json',
    fields .. ',isCrossRepository,headRepositoryOwner',
    '--limit',
    M.LIMIT,
  }
end

return M
