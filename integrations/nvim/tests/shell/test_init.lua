-- init.lua / plugin file / health: wiring behaviour in a child-free, sandboxed Neovim.
local eq = MiniTest.expect.equality
local H = require('helpers')

local T = MiniTest.new_set({
  hooks = {
    pre_case = function()
      H.assert_sandbox()
      H.reset()
      vim.g.loaded_lazyhub = nil
      for _, name in ipairs({
        'LazyHub',
        'LazyHubPR',
        'LazyHubBlame',
        'LazyHubDiag',
        'LazyHubState',
        'LazyHubReview',
        'LazyHubReviewRefresh',
        'LazyHubReviewDetach',
      }) do
        pcall(vim.api.nvim_del_user_command, name)
      end
    end,
    post_case = H.reset,
  },
})

local COMMANDS = {
  'LazyHub',
  'LazyHubPR',
  'LazyHubBlame',
  'LazyHubDiag',
  'LazyHubState',
  'LazyHubReview',
  'LazyHubReviewRefresh',
  'LazyHubReviewDetach',
}

T['requiring the module has no side effects'] = function()
  local before = vim.api.nvim_get_commands({})
  require('lazyhub')
  eq(vim.api.nvim_get_commands({}), before)
  eq(vim.g.loaded_lazyhub, nil)
end

T['setup registers every existing command, idempotently'] = function()
  local lazyhub = require('lazyhub')
  lazyhub.setup({})
  lazyhub.setup({ width = 0.5 })
  local cmds = vim.api.nvim_get_commands({})
  for _, name in ipairs(COMMANDS) do
    eq(cmds[name] ~= nil, true)
  end
  eq(lazyhub.config.width, 0.5)
end

T['the plugin file registers commands without running setup'] = function()
  vim.cmd('runtime plugin/lazyhub.lua')
  eq(vim.g.loaded_lazyhub, true)
  eq(vim.api.nvim_get_commands({}).LazyHubState ~= nil, true)
  eq(require('lazyhub.state').get('config'), nil)
  -- and loading it twice is harmless
  vim.cmd('runtime plugin/lazyhub.lua')
end

T['a command run before setup() applies defaults first'] = function()
  vim.cmd('runtime plugin/lazyhub.lua')
  local orig = vim.notify
  vim.notify = function() end
  vim.cmd('LazyHubState')
  vim.wait(500, function()
    return false
  end, 10)
  vim.notify = orig
  eq(require('lazyhub.state').get('config') ~= nil, true)
end

T['invalid options fail loudly, naming the problem'] = function()
  local lazyhub = require('lazyhub')
  local ok, err = pcall(lazyhub.setup, { cmd = 'lazyhub --x' })
  eq(ok, false)
  eq(tostring(err):find('cmd', 1, true) ~= nil, true)
  ok = pcall(lazyhub.setup, { width = 'wide' })
  eq(ok, false)
  ok = pcall(lazyhub.setup, 'nope')
  eq(ok, false)
  ok = pcall(lazyhub.setup, { definitely_not_an_option = true })
  eq(ok, false)
end

T['missing feature modules are skipped quietly, broken ones are reported'] = function()
  local notes = {}
  local orig = vim.notify
  vim.notify = function(m)
    notes[#notes + 1] = m
  end
  package.loaded['lazyhub.features.prs'] = nil
  package.preload['lazyhub.features.queue'] = function()
    error('boom in feature')
  end
  package.preload['lazyhub.features.issues'] = function()
    return {
      setup = function()
        error('setup exploded')
      end,
    }
  end
  local started
  package.preload['lazyhub.features.checks'] = function()
    return {
      setup = function(cfg)
        started = cfg.width
      end,
    }
  end
  require('lazyhub').setup({ width = 0.7 })
  vim.notify = orig
  package.preload['lazyhub.features.queue'] = nil
  package.preload['lazyhub.features.issues'] = nil
  package.preload['lazyhub.features.checks'] = nil
  eq(started, 0.7)
  local joined = table.concat(notes, '\n')
  eq(joined:find('feature queue failed to load', 1, true) ~= nil, true)
  eq(joined:find('feature issues failed to start', 1, true) ~= nil, true)
  eq(joined:find('feature prs', 1, true), nil) -- not landed yet: silent
end

T['features = { name = false } is honoured'] = function()
  local loaded = false
  package.preload['lazyhub.features.story'] = function()
    loaded = true
    return {}
  end
  require('lazyhub').setup({ features = { story = false } })
  package.preload['lazyhub.features.story'] = nil
  eq(loaded, false)
end

T['keymaps are opt-in and registered from options'] = function()
  require('lazyhub').setup({})
  eq(vim.fn.maparg('<leader>gho', 'n'), '')
  require('lazyhub').setup({ keymaps = { open = '<leader>gho', blame = false } })
  eq(vim.fn.maparg('<leader>gho', 'n', false, true).desc, 'Open lazyhub')
  pcall(vim.keymap.del, 'n', '<leader>gho')
end

T['checkhealth: runs, reports, and never prints the token'] = function()
  local path = H.mkdir('hs') .. '/ipc-1.sock'
  local server = require('shell.fake_server').start({ path = path, token = 'tok-do-not-print' })
  vim.env.LAZYHUB_SOCKET = path
  require('lazyhub').setup({})
  vim.cmd('checkhealth lazyhub')
  -- Newer Neovim renders checkhealth asynchronously: wait for the report to appear.
  local function report()
    return table.concat(vim.api.nvim_buf_get_lines(0, 0, -1, false), '\n')
  end
  vim.wait(8000, function()
    return report():find('Neovim', 1, true) ~= nil
  end, 20)
  local text = report()
  server.stop()
  vim.env.LAZYHUB_SOCKET = nil
  eq(text:find('lazyhub', 1, true) ~= nil, true)
  eq(text:find('Neovim', 1, true) ~= nil, true)
  eq(text:find('tok-do-not-print', 1, true), nil)
  vim.cmd('bwipeout!')
end

return T
