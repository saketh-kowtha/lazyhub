-- adapters (P5): the pure parts only. detect/validate/dims for the terminal, the statusline
-- formatter, and the highlight link table. No windows, no processes.
local eq = MiniTest.expect.equality
local H = require('helpers')

local T = MiniTest.new_set({
  hooks = {
    pre_case = function()
      H.assert_sandbox()
      H.reset()
    end,
    post_case = H.reset,
  },
})

T['terminal detect: preference snacks > toggleterm > float'] = function()
  local term = require('lazyhub.adapters.terminal')
  eq(term.detect({ snacks = true, toggleterm = true }), 'snacks')
  eq(term.detect({ toggleterm = true }), 'toggleterm')
  eq(term.detect({ snacks = false, toggleterm = true }), 'toggleterm')
  eq(term.detect({}), 'float')
  eq(term.detect(nil), 'float')
end

T['terminal detect: only a literal true counts as available'] = function()
  local term = require('lazyhub.adapters.terminal')
  eq(term.detect({ snacks = 'yes' }), 'float')
  eq(term.detect({ toggleterm = 1 }), 'float')
end

T['terminal validate: accepts a plain argv spec'] = function()
  local spec = require('lazyhub.adapters.terminal.spec')
  eq(
    spec.validate({ cmd = { 'lazyhub', '--json', 'x' }, cwd = '/tmp', size = { width = 0.5 }, border = 'rounded' }),
    true
  )
  eq(spec.validate({ cmd = { 'lazyhub' } }), true)
end

T['terminal validate: rejects strings, empty and hostile argv'] = function()
  local spec = require('lazyhub.adapters.terminal.spec')
  eq(spec.validate(nil), false)
  eq(spec.validate({ cmd = 'rm -rf ~' }), false)
  eq(spec.validate({ cmd = {} }), false)
  eq(spec.validate({ cmd = { '' } }), false)
  eq(spec.validate({ cmd = { 'a\0b' } }), false)
  eq(spec.validate({ cmd = { 'a', 1 } }), false)
  eq(spec.validate({ cmd = { [1] = 'a', [3] = 'b' } }), false)
end

T['terminal validate: rejects wrongly typed options'] = function()
  local spec = require('lazyhub.adapters.terminal.spec')
  eq(spec.validate({ cmd = { 'x' }, cwd = 3 }), false)
  eq(spec.validate({ cmd = { 'x' }, border = 3 }), false)
  eq(spec.validate({ cmd = { 'x' }, size = 'big' }), false)
end

T['terminal dims: fractions, cells, clamping and centring'] = function()
  local spec = require('lazyhub.adapters.terminal.spec')
  eq(spec.dims({ width = 0.5, height = 0.5 }, 100, 50), { width = 50, height = 25, row = 12, col = 25 })
  eq(spec.dims({ width = 20, height = 10 }, 100, 50), { width = 20, height = 10, row = 20, col = 40 })
  eq(spec.dims({ width = 500, height = 500 }, 100, 50), { width = 100, height = 50, row = 0, col = 0 })
  eq(spec.dims({ width = -1 }, 100, 50).width, 90)
  eq(spec.dims(nil, 100, 50), { width = 90, height = 45, row = 2, col = 5 })
end

T['statusline format: no PR renders nothing'] = function()
  local format = require('lazyhub.adapters.statusline.format')
  eq(format.render(nil), '')
  eq(format.render({}), '')
  eq(format.render({ prNumber = '12' }), '')
  eq(format.render({ prNumber = 1.5 }), '')
  eq(format.render({ prNumber = 0 }), '')
end

T['statusline format: PR, CI and thread count'] = function()
  local format = require('lazyhub.adapters.statusline.format')
  local icon = '\239\144\135'
  eq(
    format.render({ prNumber = 123, ciStatus = 'pass', unresolvedThreads = 2 }),
    icon .. ' PR #123 ✓ CI \240\159\146\172 2'
  )
  eq(format.render({ prNumber = 7, ciStatus = 'fail', unresolvedThreads = 0 }), icon .. ' PR #7 ✗ CI')
  eq(format.render({ prNumber = 7, ciStatus = 'pending' }), icon .. ' PR #7 ● CI')
end

T['statusline format: hostile fields never reach the string'] = function()
  local format = require('lazyhub.adapters.statusline.format')
  local out = format.render({
    prNumber = 9,
    ciStatus = 'pass\27]52;c;AAAA\7 %s\n',
    unresolvedThreads = '3\27[2J',
  })
  eq(out, '\239\144\135 PR #9')
  eq(out:find('[%z\1-\31\127]'), nil)
end

T['statusline format: group follows CI status only'] = function()
  local format = require('lazyhub.adapters.statusline.format')
  eq(format.group({ ciStatus = 'pass' }), 'LazyHubPass')
  eq(format.group({ ciStatus = 'fail' }), 'LazyHubFail')
  eq(format.group({ ciStatus = 'pending' }), 'LazyHubPending')
  eq(format.group({ ciStatus = 'x\27' }), nil)
  eq(format.group(nil), nil)
end

T['nvchad segment wraps text in a constant group, or returns plain text'] = function()
  local nv = require('lazyhub.adapters.statusline.nvchad')
  local icon = '\239\144\135'
  eq(nv.component({ prNumber = 5, ciStatus = 'fail' }), '%#LazyHubFail#' .. icon .. ' PR #5 ✗ CI%*')
  eq(nv.component({ prNumber = 5 }), icon .. ' PR #5')
  eq(nv.component({}), '')
end

T['highlights: every group only links to a standard group, no hex'] = function()
  local hl = require('lazyhub.adapters.highlights')
  local count = 0
  for group, target in pairs(hl.LINKS) do
    count = count + 1
    eq(group:match('^LazyHub%u%a+$') ~= nil, true)
    eq(target:match('^%u%a+$') ~= nil, true)
    eq(target:find('#', 1, true), nil)
  end
  eq(count > 0, true)
end

T['terminal detect: a preferred installed backend wins, float is always honoured'] = function()
  local term = require('lazyhub.adapters.terminal')
  eq(term.detect({ snacks = true, toggleterm = true }, 'toggleterm'), 'toggleterm')
  eq(term.detect({ snacks = true, toggleterm = true }, 'float'), 'float')
  eq(term.detect({ snacks = true }, 'toggleterm'), 'snacks')
  eq(term.detect({}, 'snacks'), 'float')
end

return T
