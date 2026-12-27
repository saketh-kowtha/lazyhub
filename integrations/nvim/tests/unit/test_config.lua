local eq = MiniTest.expect.equality
local c = require('lazyhub.core.config')

local T = MiniTest.new_set()

local function errs_of(user)
  local ok, errs = c.validate(c.merge(user))
  return ok, errs
end

T['merge: defaults when no opts'] = function()
  local cfg = c.merge(nil)
  eq(cfg.width, 0.9)
  eq(cfg.border, 'rounded')
  eq(cfg.allow_npx, false)
  eq(cfg.request_timeout_ms, 10000)
  eq(cfg.keymaps, {})
end

T['merge: user wins, defaults are not mutated, keymaps and features merge by key'] = function()
  local cfg = c.merge({ width = 0.5, features = { review = false }, keymaps = { open = '<leader>x' } })
  eq(cfg.width, 0.5)
  eq(cfg.features.review, false)
  eq(cfg.keymaps.open, '<leader>x')
  eq(c.defaults.width, 0.9)
  eq(c.defaults.features, {})
  cfg.keymaps.open = 'changed'
  eq(c.merge({}).keymaps, {})
end

T['validate: defaults are valid'] = function()
  local ok, errs = c.validate(c.merge({}))
  eq(ok, true)
  eq(errs, {})
end

T['validate: type errors name the key'] = function()
  local ok, errs = errs_of({ width = 'wide', allow_npx = 'yes' })
  eq(ok, false)
  eq(#errs, 2)
end

T['validate: unknown option is reported'] = function()
  local ok, errs = errs_of({ widht = 1 })
  eq(ok, false)
  eq(errs[1], 'unknown option: widht')
end

T['validate: cmd must be an argv list, never a string (D3.7)'] = function()
  eq((errs_of({ cmd = 'lazyhub --flag' })), false)
  eq((errs_of({ cmd = {} })), false)
  eq((errs_of({ cmd = { 'lazyhub', 3 } })), false)
  eq((errs_of({ cmd = { 'lazyhub', 'a\0b' } })), false)
  eq((errs_of({ cmd = { 'lazyhub', '--x' } })), true)
end

T['validate: ranges and enums'] = function()
  eq((errs_of({ border = 'wavy' })), false)
  eq((errs_of({ width = 0 })), false)
  eq((errs_of({ request_timeout_ms = 5 })), false)
  eq((errs_of({ diagnostics_severity = 'LOUD' })), false)
  eq((errs_of({ diagnostics_severity = 'WARN' })), true)
end

T['validate: gh_host and npx_version are strict'] = function()
  eq((errs_of({ gh_host = 'evil.com/x' })), false)
  eq((errs_of({ gh_host = 'ghe.example.com' })), true)
  eq((errs_of({ npx_version = 'latest' })), false)
  eq((errs_of({ npx_version = '27.0.0' })), true)
end

T['validate: keymaps and features shapes'] = function()
  eq((errs_of({ keymaps = { open = 5 } })), false)
  eq((errs_of({ keymaps = { open = false } })), true)
  eq((errs_of({ features = { review = 'no' } })), false)
  eq((errs_of({ features = { review = false } })), true)
end

T['validate: non-table input'] = function()
  eq((c.validate(nil)), false)
end

T['picker and terminal: defaults auto, enums validated'] = function()
  local cfg = c.merge({})
  eq(cfg.picker, 'auto')
  eq(cfg.terminal, 'auto')
  for _, v in ipairs({ 'snacks', 'telescope', 'fzf_lua', 'select' }) do
    eq((c.validate(c.merge({ picker = v }))), true)
  end
  for _, v in ipairs({ 'snacks', 'toggleterm', 'float' }) do
    eq((c.validate(c.merge({ terminal = v }))), true)
  end
  local ok, errs = errs_of({ picker = 'fzf', terminal = 'tmux' })
  eq(ok, false)
  eq(#errs, 2)
  eq((errs_of({ picker = 5 })), false)
end

return T
