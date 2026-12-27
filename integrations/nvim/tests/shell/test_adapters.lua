-- adapters (P5): shell side. Built-in float window reuse, notify/input fallbacks, which-key
-- registration, highlight links and statusline wiring. Processes are `sleep`, stopped in
-- each case; nothing here reaches gh, git, open or the real lazyhub socket.
local eq = MiniTest.expect.equality
local H = require('helpers')

local T = MiniTest.new_set({
  hooks = {
    pre_case = function()
      H.assert_sandbox()
      H.reset()
    end,
    post_case = function()
      pcall(vim.cmd, 'silent! only')
      H.reset()
    end,
  },
})

local function float_inst()
  return require('lazyhub.state').get('terminal.float') or {}
end

local function stop_float()
  local inst = float_inst()
  if inst.job then
    pcall(vim.fn.jobstop, inst.job)
  end
  if inst.win and vim.api.nvim_win_is_valid(inst.win) then
    pcall(vim.api.nvim_win_close, inst.win, true)
  end
end

T['float: toggle shows, hides and reuses the same buffer and job'] = function()
  local float = require('lazyhub.adapters.terminal.float')
  local win = float.toggle({ cmd = { 'sleep', '30' }, size = { width = 40, height = 10 } })
  eq(type(win), 'number')
  eq(vim.api.nvim_win_is_valid(win), true)
  local buf = float_inst().buf
  local job = float_inst().job

  eq(float.toggle({ cmd = { 'sleep', '30' } }), nil)
  eq(vim.api.nvim_win_is_valid(win), false)

  local again = float.toggle({ cmd = { 'sleep', '30' } })
  eq(type(again), 'number')
  eq(float_inst().buf, buf)
  eq(float_inst().job, job)
  stop_float()
end

T['float: a bad argv never opens a window'] = function()
  local term = require('lazyhub.adapters.terminal')
  local before = #vim.api.nvim_list_wins()
  local win, err = term.toggle({ cmd = 'sleep 30' })
  eq(win, nil)
  eq(type(err), 'string')
  eq(#vim.api.nvim_list_wins(), before)
end

T['terminal toggle: dispatches to the float when no backend is installed'] = function()
  local term = require('lazyhub.adapters.terminal')
  eq(term.probe().snacks, false)
  local win = term.toggle({ cmd = { 'sleep', '30' } })
  eq(type(win), 'number')
  stop_float()
end

T['snacks adapter: falls back to float when Snacks.terminal is missing'] = function()
  package.loaded['snacks'] = {}
  local win = require('lazyhub.adapters.terminal.snacks').toggle({ cmd = { 'sleep', '30' } })
  package.loaded['snacks'] = nil
  eq(type(win), 'number')
  stop_float()
end

T['notify: sanitises to one line and prefixes the plugin name'] = function()
  local got = {}
  local real = vim.notify
  vim.notify = function(msg, level)
    got = { msg = msg, level = level }
  end
  require('lazyhub.adapters.notify').notify('bad\27[31m title\n\tline', vim.log.levels.WARN)
  vim.notify = real
  eq(got.msg, '[lazyhub] bad title line')
  eq(got.level, vim.log.levels.WARN)
end

T['input: sanitised prompt, reply returned, cancel reported'] = function()
  local input = require('lazyhub.adapters.input')
  local real = vim.ui.input
  local seen, reply, cancelled = nil, nil, false
  vim.ui.input = function(opts, cb)
    seen = opts
    cb(reply)
  end
  reply = 'answer'
  input.input({ prompt = 'a\nb', default = 'd\27' }, function(text)
    reply = text
  end)
  eq(seen.prompt, 'a b')
  eq(seen.default, 'd')
  eq(reply, 'answer')

  vim.ui.input = function(_, cb)
    cb(nil)
  end
  input.input({
    on_cancel = function()
      cancelled = true
    end,
  }, function() end)
  vim.ui.input = real
  eq(cancelled, true)
end

T['which-key: no-op without which-key, v3 add and v2 register'] = function()
  local wk = require('lazyhub.adapters.whichkey')
  eq(wk.register(), false)

  local added
  package.loaded['which-key'] = {
    add = function(spec)
      added = spec
    end,
  }
  eq(wk.register(), true)
  eq(added[1][1], '<leader>gh')
  eq(added[1].group, 'lazyhub')

  local registered
  package.loaded['which-key'] = {
    register = function(spec)
      registered = spec
    end,
  }
  eq(wk.register(), true)
  eq(registered['<leader>gh'].name, 'lazyhub')

  package.loaded['which-key'] = {
    add = function()
      error('boom')
    end,
  }
  eq(wk.register(), false)
  package.loaded['which-key'] = nil
end

T['highlights: groups link to standard groups and are default'] = function()
  require('lazyhub.adapters.highlights').setup()
  for group, target in pairs(require('lazyhub.adapters.highlights').LINKS) do
    eq(vim.api.nvim_get_hl(0, { name = group, link = true }).link, target)
  end
end

T['statusline: component uses the cache and sanitised output by default'] = function()
  local state = require('lazyhub.state')
  state.update('statusline', function()
    return { prNumber = 42, ciStatus = 'fail', unresolvedThreads = 1 }
  end)
  local sl = require('lazyhub.statusline')
  eq(sl.component(), '\239\144\135 PR #42 ✗ CI \240\159\146\172 1')
  eq(sl.component({ prNumber = 42 }, 'nvchad'), '\239\144\135 PR #42')
  eq(sl.component({ prNumber = 42, ciStatus = 'pass' }, 'nvchad'), '%#LazyHubPass#\239\144\135 PR #42 ✓ CI%*')
  eq(sl.component({ prNumber = 42 }, 'no-such-adapter'), '')
  eq(sl.state().prNumber, 42)
end

T['statusline: a hostile cache value never reaches the statusline'] = function()
  local sl = require('lazyhub.statusline')
  local out = sl.component({ prNumber = 3, ciStatus = '\27]52;c;AAAA\7', unresolvedThreads = '%s' })
  eq(out, '\239\144\135 PR #3')
  eq(out:find('[%z\1-\31\127%%]'), nil)
end

return T
