-- cli.lua: binary discovery and argv-only execution (stub executables on the temp PATH).
local eq = MiniTest.expect.equality
local H = require('helpers')

local T = MiniTest.new_set({
  hooks = {
    pre_case = function()
      H.assert_sandbox()
      H.reset()
      os.remove(require('lazyhub_test_env').bin .. '/lazyhub')
    end,
    post_case = H.reset,
  },
})

local function stub(name, body)
  local path = require('lazyhub_test_env').bin .. '/' .. name
  H.write(path, '#!/bin/sh\n' .. body .. '\n', tonumber('755', 8))
  return path
end

local function wait_for(fn)
  vim.wait(5000, fn, 5)
end

T['plan: explicit cmd wins, then PATH, then opt-in pinned npx'] = function()
  local cli = require('lazyhub.cli')
  local facts = { cmd_path = '/opt/lh', path_bin = '/usr/bin/lazyhub', npx = '/usr/bin/npx', plugin_version = '27.0.0' }
  eq(cli.plan({ cmd = { 'lh', '--x' } }, facts), { argv = { '/opt/lh', '--x' }, source = 'opts', path = '/opt/lh' })
  eq(cli.plan({}, facts).source, 'path')
  eq(cli.plan({}, vim.tbl_extend('force', facts, { path_bin = '' })), nil)
  local npx = cli.plan({ allow_npx = true }, vim.tbl_extend('force', facts, { path_bin = '' }))
  eq(npx.argv, { '/usr/bin/npx', '--yes', 'lazyhub@27.0.0' })
end

T['plan: npx needs a pinned version and an explicit opt-in'] = function()
  local cli = require('lazyhub.cli')
  local facts = { cmd_path = '', path_bin = '', npx = '/usr/bin/npx', plugin_version = nil }
  eq({ cli.plan({ allow_npx = true }, facts) }, { nil, 'npx_unpinned' })
  eq(cli.plan({ allow_npx = true, npx_version = '1.2.3' }, facts).argv[3], 'lazyhub@1.2.3')
  eq({ cli.plan({ allow_npx = false }, vim.tbl_extend('force', facts, { npx = '' })) }, { nil, 'not_found' })
end

T['plan: a configured cmd that does not resolve is an error, not a silent PATH fallback'] = function()
  local cli = require('lazyhub.cli')
  eq(
    { cli.plan({ cmd = { 'nope' } }, { cmd_path = '', path_bin = '/usr/bin/lazyhub', npx = '' }) },
    { nil, 'not_found' }
  )
end

T['resolve: finds lazyhub on PATH, and npx stays off by default'] = function()
  local lazyhub = require('lazyhub')
  lazyhub.setup({})
  local cli = require('lazyhub.cli')
  eq((cli.resolve()), nil) -- no lazyhub stub yet; the npx stub on PATH must NOT be used
  local path = stub('lazyhub', 'echo 27.0.0')
  local plan = cli.resolve()
  eq(plan.source, 'path')
  eq(plan.path, path)
end

T['argv: env vars go through env(1) with validated names, never a shell'] = function()
  stub('lazyhub', 'exit 0')
  require('lazyhub').setup({})
  local cli = require('lazyhub.cli')
  local argv = cli.argv({ '--flag' }, { GHUI_PR = '12', ['bad name; rm'] = 'x' })
  eq(argv[1], 'env')
  eq(argv[2], 'GHUI_PR=12')
  eq(argv[#argv], '--flag')
  eq(#argv, 4)
end

T['exec: runs an argv list and returns code/stdout'] = function()
  local cli = require('lazyhub.cli')
  local res, err
  cli.exec({ '/bin/echo', 'hello; touch /tmp/should-not-exist' }, nil, function(r, e)
    res, err = r, e
  end)
  wait_for(function()
    return res ~= nil or err ~= nil
  end)
  eq(err, nil)
  eq(res.code, 0)
  eq(res.stdout, 'hello; touch /tmp/should-not-exist\n')
end

T['exec: refuses a string command and non-string args'] = function()
  local cli = require('lazyhub.cli')
  local err
  cli.exec('echo hi', nil, function(_, e)
    err = e
  end)
  wait_for(function()
    return err ~= nil
  end)
  eq(err.code, 'bad_params')
  err = nil
  cli.exec({ 'echo', 5 }, nil, function(_, e)
    err = e
  end)
  wait_for(function()
    return err ~= nil
  end)
  eq(err.code, 'bad_params')
  err = nil
  cli.exec({ 'echo', 'a\0b' }, nil, function(_, e)
    err = e
  end)
  wait_for(function()
    return err ~= nil
  end)
  eq(err.code, 'bad_params')
end

T['exec: a missing executable is a typed error, not a throw'] = function()
  local cli = require('lazyhub.cli')
  local res, err
  cli.exec({ '/nonexistent/binary' }, nil, function(r, e)
    res, err = r, e
  end)
  wait_for(function()
    return res ~= nil or err ~= nil
  end)
  eq(res, nil)
  eq(err.code, 'spawn_failed')
end

T['json: decodes the --json fallback and reports bad output'] = function()
  stub('lazyhub', 'echo \'[{"number":7}]\'')
  require('lazyhub').setup({})
  local cli = require('lazyhub.cli')
  local data
  cli.json({ 'review', 'queue', '--json' }, nil, function(d)
    data = d
  end)
  wait_for(function()
    return data ~= nil
  end)
  eq(data[1].number, 7)

  stub('lazyhub', 'echo not-json')
  local err
  cli.json({ 'review', 'queue', '--json' }, nil, function(_, e)
    err = e
  end)
  wait_for(function()
    return err ~= nil
  end)
  eq(err.code, 'internal')
end

T['json: non-zero exit and missing binary are typed errors'] = function()
  local cli = require('lazyhub.cli')
  require('lazyhub').setup({})
  local err
  cli.json({ 'x' }, nil, function(_, e)
    err = e
  end)
  wait_for(function()
    return err ~= nil
  end)
  eq(err.code, 'not_found')
  stub('lazyhub', 'exit 3')
  err = nil
  cli.json({ 'x' }, nil, function(_, e)
    err = e
  end)
  wait_for(function()
    return err ~= nil
  end)
  eq(err.code, 'upstream')
end

return T
