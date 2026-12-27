-- lazyhub.core.features — PURE. The static list of ALL planned feature modules (D7).
-- init.lua pcall-requires each one and skips any that is missing, so later lanes add
-- files without ever editing a shared list.
local M = {}

--- Modules that already exist outside lazyhub.features (migrated by their owning lane).
M.legacy = { 'review', 'statusline' }

--- Feature modules planned under lazyhub.features.* (D4 tree).
M.planned = {
  'prs',
  'queue',
  'issues',
  'checks',
  'notifs',
  'reviewers',
  'runs',
  'qf',
  'diff',
  'comment',
  'evidence',
  'story',
  'live',
}

--- Ordered list of { name, module, legacy } to load, minus features switched off
--- (cfg.features[name] == false). `statusline` is opt-in through cfg.statusline.
function M.modules(cfg)
  cfg = cfg or {}
  local off = cfg.features or {}
  local out = {}
  for _, name in ipairs(M.legacy) do
    local skip = off[name] == false or (name == 'statusline' and cfg.statusline ~= true)
    if not skip then
      out[#out + 1] = { name = name, module = 'lazyhub.' .. name, legacy = true }
    end
  end
  for _, name in ipairs(M.planned) do
    if off[name] ~= false then
      out[#out + 1] = { name = name, module = 'lazyhub.features.' .. name }
    end
  end
  return out
end

--- True when a require() failure just means the module file does not exist (a lane that
--- has not landed yet), as opposed to a real error inside an existing module.
function M.is_missing(err, module)
  if type(err) ~= 'string' or type(module) ~= 'string' then
    return false
  end
  return err:find("module '" .. module .. "' not found", 1, true) ~= nil
end

return M
