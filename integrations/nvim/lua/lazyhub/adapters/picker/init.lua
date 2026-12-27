-- lazyhub.adapters.picker — one `pick(spec)` over snacks / telescope / fzf-lua / vim.ui.select.
--
--   spec = { title, items, preview(item) -> lines, actions = { name = fn(item) }, multi? }
--   item = { text, ordinal, preview_lines, payload } (core.items)
--
-- Enter runs the `default` action (or the first action by name); <C-a> opens a chooser of
-- every action. The backend is auto-detected (snacks -> telescope -> fzf-lua -> select) and
-- can be forced with the `picker` option, or `vim.g.lazyhub_picker`, ('snacks'|'telescope'|'fzf_lua'|'select').
-- No business logic here (D4): features build the spec.
local M = {}

M.ORDER = { 'snacks', 'telescope', 'fzf_lua' }
M.FALLBACK = 'select'

--- PURE. available = { snacks = bool, telescope = bool, fzf_lua = bool }; preferred = name|nil.
--- A preferred backend is honoured only when installed ('select' always is).
function M.detect(available, preferred)
  available = available or {}
  if preferred == M.FALLBACK then
    return M.FALLBACK
  end
  if preferred and available[preferred] == true then
    return preferred
  end
  for _, name in ipairs(M.ORDER) do
    if available[name] == true then
      return name
    end
  end
  return M.FALLBACK
end

--- PURE. Action names in menu order: `default` first, then alphabetical.
function M.action_names(actions)
  local names = {}
  for name, fn in pairs(actions or {}) do
    if type(fn) == 'function' then
      names[#names + 1] = name
    end
  end
  table.sort(names, function(a, b)
    if a == 'default' or b == 'default' then
      return a == 'default' and b ~= 'default'
    end
    return a < b
  end)
  return names
end

--- PURE. nil when the spec is usable, else a reason.
function M.validate(spec)
  if type(spec) ~= 'table' or type(spec.items) ~= 'table' then
    return 'spec.items must be a list'
  end
  if type(spec.actions) ~= 'table' or #M.action_names(spec.actions) == 0 then
    return 'spec.actions needs at least one function'
  end
  return nil
end

--- Facts: which backends are installed. Probing loads nothing heavy (pcall(require)).
local function available()
  local has_snacks, snacks = pcall(require, 'snacks')
  return {
    snacks = has_snacks and type(snacks) == 'table' and snacks.picker ~= nil,
    telescope = (pcall(require, 'telescope')),
    fzf_lua = (pcall(require, 'fzf-lua')),
  }
end

--- Run the default action on `item`.
function M.run_default(spec, item)
  local names = M.action_names(spec.actions)
  local fn = spec.actions.default or spec.actions[names[1]]
  if fn and item then
    fn(item)
  end
end

--- Let the user pick any action for `item` (vim.ui.select; the item is already chosen).
function M.choose(spec, item)
  local names = M.action_names(spec.actions)
  if not item or #names == 0 then
    return
  end
  vim.ui.select(names, { prompt = 'Action' }, function(name)
    if name and spec.actions[name] then
      spec.actions[name](item)
    end
  end)
end

--- PURE. The backend to prefer: a concrete `picker` setting wins, 'auto'/nil falls back to
--- `vim.g.lazyhub_picker` (global), else nil.
function M.preferred(cfg_picker, g_picker)
  if type(cfg_picker) == 'string' and cfg_picker ~= 'auto' then
    return cfg_picker
  end
  return type(g_picker) == 'string' and g_picker or nil
end

--- Open `spec` in the best available picker.
function M.pick(spec)
  local bad = M.validate(spec)
  if bad then
    require('lazyhub.adapters.notify').notify(bad, vim.log.levels.ERROR)
    return
  end
  local cfg = require('lazyhub.state').get('config') or {}
  local name = M.detect(available(), M.preferred(cfg.picker, vim.g.lazyhub_picker))
  local ok, backend = pcall(require, 'lazyhub.adapters.picker.' .. name)
  if not ok then
    name, backend = M.FALLBACK, require('lazyhub.adapters.picker.select')
  end
  local run_ok, err = pcall(backend.pick, spec, M)
  if not run_ok and name ~= M.FALLBACK then
    require('lazyhub.adapters.notify').notify(
      name .. ' picker failed, using vim.ui.select: ' .. tostring(err):sub(1, 150),
      vim.log.levels.WARN
    )
    require('lazyhub.adapters.picker.select').pick(spec, M)
  end
end

return M
