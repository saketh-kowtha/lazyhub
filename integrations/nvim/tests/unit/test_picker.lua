local eq = MiniTest.expect.equality
local picker = require('lazyhub.adapters.picker')

local T = MiniTest.new_set()

T['detect: auto order is snacks, telescope, fzf_lua, select'] = function()
  eq(picker.detect({ snacks = true, telescope = true, fzf_lua = true }), 'snacks')
  eq(picker.detect({ telescope = true, fzf_lua = true }), 'telescope')
  eq(picker.detect({ fzf_lua = true }), 'fzf_lua')
  eq(picker.detect({}), 'select')
  eq(picker.detect(nil), 'select')
  eq(picker.detect({ snacks = false, telescope = false }), 'select')
end

T['detect: a preferred backend wins only when installed'] = function()
  local all = { snacks = true, telescope = true, fzf_lua = true }
  eq(picker.detect(all, 'fzf_lua'), 'fzf_lua')
  eq(picker.detect(all, 'select'), 'select')
  eq(picker.detect({ telescope = true }, 'snacks'), 'telescope')
  eq(picker.detect({}, 'telescope'), 'select')
  eq(picker.detect(all, 'bogus; os.exit()'), 'snacks')
end

T['action_names: default first, then alphabetical, functions only'] = function()
  local f = function() end
  eq(picker.action_names({ zeta = f, default = f, alpha = f, junk = 'x' }), { 'default', 'alpha', 'zeta' })
  eq(picker.action_names({ b = f, a = f }), { 'a', 'b' })
  eq(picker.action_names(nil), {})
end

T['validate: a spec needs items and at least one action function'] = function()
  local f = function() end
  eq(picker.validate({ items = {}, actions = { default = f } }), nil)
  eq(type(picker.validate({ items = {}, actions = {} })), 'string')
  eq(type(picker.validate({ actions = { default = f } })), 'string')
  eq(type(picker.validate(nil)), 'string')
end

T['select backend: Enter runs the only action; several actions ask which'] = function()
  local orig = vim.ui.select
  local calls = {}
  local ran = {}
  vim.ui.select = function(list, opts, cb)
    calls[#calls + 1] = opts.prompt
    cb(list[1])
  end
  local it = { text = 'row', payload = { n = 1 } }
  require('lazyhub.adapters.picker.select').pick({
    title = 'T',
    items = { it },
    actions = {
      default = function(x)
        ran[#ran + 1] = x.payload.n
      end,
    },
  }, picker)
  eq(ran, { 1 })
  eq(calls, { 'T' })
  require('lazyhub.adapters.picker.select').pick({
    title = 'T2',
    items = { it },
    actions = {
      default = function()
        ran[#ran + 1] = 'd'
      end,
      b = function() end,
    },
  }, picker)
  eq(calls, { 'T', 'T2', 'Action' })
  eq(ran, { 1, 'd' })
  vim.ui.select = orig
end

T['preferred: a concrete option wins, auto falls back to vim.g'] = function()
  eq(picker.preferred('telescope', 'snacks'), 'telescope')
  eq(picker.preferred('auto', 'snacks'), 'snacks')
  eq(picker.preferred(nil, 'select'), 'select')
  eq(picker.preferred('auto', nil), nil)
  eq(picker.preferred('auto', 5), nil)
end

return T
