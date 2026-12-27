-- P6 features (prs, queue, checks, why-red quickfix, reviewers) against the fake IPC server
-- and a stub `lazyhub` binary for the CLI fallback. Temp dirs only; pickers are vim.ui.select.
local eq = MiniTest.expect.equality
local H = require('helpers')
local fake = require('shell.fake_server')

local servers, notes, selects, orig
local repo

local T = MiniTest.new_set({
  hooks = {
    pre_case = function()
      H.assert_sandbox()
      H.reset()
      servers, notes, selects = {}, {}, {}
      orig = { notify = vim.notify, select = vim.ui.select, input = vim.ui.input, cwd = vim.uv.cwd() }
      vim.notify = function(msg, level)
        notes[#notes + 1] = { msg = msg, level = level }
      end
      -- Pick the first entry of every list (a row, an action, "Yes").
      vim.ui.select = function(list, opts, cb)
        selects[#selects + 1] = { list = list, prompt = opts.prompt, fmt = opts.format_item }
        cb(list[1])
      end
      vim.ui.input = function(_, cb)
        cb('alice, bob')
      end
      repo = vim.uv.fs_realpath(H.mkdir('repo'))
      vim.fn.mkdir(repo .. '/.git', 'p')
      vim.cmd.cd(vim.fn.fnameescape(repo))
      vim.env.LAZYHUB_SOCKET = nil
      os.remove(require('lazyhub_test_env').bin .. '/lazyhub')
    end,
    post_case = function()
      pcall(function()
        require('lazyhub.ipc').close()
      end)
      for _, s in ipairs(servers) do
        s.stop()
      end
      vim.notify, vim.ui.select, vim.ui.input = orig.notify, orig.select, orig.input
      vim.env.LAZYHUB_SOCKET = nil
      vim.cmd.cd(vim.fn.fnameescape(orig.cwd))
      vim.fn.setqflist({}, 'r')
      H.reset()
    end,
  },
})

local function serve(caps, handler)
  local path = H.mkdir('s') .. '/ipc-1.sock'
  local s = fake.start({
    path = path,
    repo_root = repo,
    handler = handler,
    ping = { protocol = { major = 1, minor = 2 }, capabilities = caps },
  })
  servers[#servers + 1] = s
  vim.env.LAZYHUB_SOCKET = path
  require('lazyhub').setup({ request_timeout_ms = 3000 })
  return s
end

local function wait_for(fn)
  vim.wait(5000, fn, 5)
  eq(fn(), true)
end

local function stub_lazyhub(body)
  H.write(require('lazyhub_test_env').bin .. '/lazyhub', '#!/bin/sh\n' .. body .. '\n', tonumber('755', 8))
end

local function noted(pattern)
  for _, n in ipairs(notes) do
    if n.msg:find(pattern) then
      return true
    end
  end
  return false
end

local PRS = {
  items = {
    {
      number = 12,
      title = 'Fix \27[31mthing\27[0m',
      author = { login = 'alice' },
      url = 'https://github.com/o/r/pull/12',
    },
    { number = 13, title = 'Other' },
  },
  hasNextPage = false,
}

T['prs: IPC prs-list with scope params, sanitised row, default action navigates the TUI'] = function()
  local s = serve({ 'ping', 'navigate', 'prs-list' }, function(f)
    if f.type == 'prs-list' then
      return { ok = true, data = PRS }
    end
  end)
  require('lazyhub.features.prs').run({ 'mine' })
  wait_for(function()
    return #s.of_type('navigate') == 1
  end)
  local req = s.of_type('prs-list')[1]
  eq({ req.state, req.scope }, { 'open', 'own' })
  eq(selects[1].fmt(selects[1].list[1]), '#12 Fix thing @alice')
  local nav = s.of_type('navigate')[1]
  eq({ nav.view, nav.prNumber }, { 'diff', 12 })
end

T['prs: a bad argument never reaches the server'] = function()
  local s = serve({ 'ping', 'prs-list' })
  require('lazyhub.features.prs').run({ '--evil' })
  eq(noted('usage'), true)
  eq(#s.of_type('prs-list'), 0)
end

local QUEUE_ENVELOPE = {
  schema_version = 1,
  tool = 'review_queue',
  complete = true,
  data = {
    groups = {
      {
        label = 'Needs my review',
        items = { { number = 7, untrusted = { title = 'Queued' }, author = { login = 'zed' } } },
      },
    },
  },
}

T['queue: IPC review-queue, same decoder as the envelope'] = function()
  local s = serve({ 'ping', 'review-queue', 'navigate' }, function(f)
    if f.type == 'review-queue' then
      return { ok = true, data = QUEUE_ENVELOPE }
    end
  end)
  require('lazyhub.features.queue').run()
  wait_for(function()
    return #selects >= 1
  end)
  eq(selects[1].fmt(selects[1].list[1]), '[Needs my review] #7 Queued @zed')
  eq(#s.of_type('review-queue'), 1)
end

T['queue: without the capability the CLI runs with an argv list'] = function()
  local s = serve({ 'ping' })
  stub_lazyhub(
    '[ "$1" = queue ] && [ "$2" = --json ] || exit 9\nprintf \'%s\' '
      .. vim.fn.shellescape(vim.json.encode(QUEUE_ENVELOPE))
  )
  require('lazyhub.features.queue').run()
  wait_for(function()
    return #selects >= 1
  end)
  eq(selects[1].fmt(selects[1].list[1]), '[Needs my review] #7 Queued @zed')
  eq(#s.of_type('review-queue'), 0)
end

T['queue: no app and no CLI binary says so instead of failing silently'] = function()
  vim.env.LAZYHUB_SOCKET = H.mkdir('none') .. '/missing.sock'
  require('lazyhub').setup({ request_timeout_ms = 3000 })
  require('lazyhub.features.queue').run()
  wait_for(function()
    return #notes >= 1
  end)
  eq(noted('not_found') or noted('binary not found'), true)
  eq(#selects, 0)
end

T['checks: explicit PR number, rows show state and failure is flagged'] = function()
  local s = serve({ 'ping', 'checks' }, function(f)
    if f.type == 'checks' then
      return {
        ok = true,
        data = {
          checks = {
            { name = 'lint', status = 'completed', conclusion = 'success' },
            { name = 'test', status = 'completed', conclusion = 'failure', url = 'https://github.com/o/r/runs/1' },
          },
        },
      }
    end
  end)
  require('lazyhub.features.checks').run({ '5' })
  wait_for(function()
    return #selects >= 1
  end)
  eq(s.of_type('checks')[1].pr, 5)
  eq(#selects[1].list, 2)
  eq(selects[1].list[2].text, '[failure] test')
  eq(selects[1].list[2].payload.failed, true)
end

T['checks: a non-numeric PR argument is refused locally'] = function()
  local s = serve({ 'ping', 'checks' })
  require('lazyhub.features.checks').run({ '5; rm -rf' })
  eq(noted('usage'), true)
  eq(#s.of_type('checks'), 0)
end

local WHY = {
  schema_version = 1,
  tool = 'why_ci_red',
  data = {
    checks = {
      {
        name = 'test',
        failing_step = 'Run tests',
        excerpt = { locations = { { path = 'src/a.js', line = 10, col = 2 }, { path = '../../etc/passwd', line = 1 } } },
      },
    },
  },
}

T['why-red: quickfix gets repo-rooted entries, unsafe paths dropped, first location opened'] = function()
  vim.fn.mkdir(repo .. '/src', 'p')
  H.write(repo .. '/src/a.js', string.rep('line\n', 20))
  local s = serve({ 'ping', 'why-red' }, function(f)
    if f.type == 'why-red' then
      return { ok = true, data = WHY }
    end
  end)
  require('lazyhub.features.qf').run({ 'why-red', '5' })
  wait_for(function()
    return #vim.fn.getqflist() > 0
  end)
  eq(s.of_type('why-red')[1].pr, 5)
  local list = vim.fn.getqflist()
  eq(#list, 1)
  eq(list[1].lnum, 10)
  eq(vim.api.nvim_buf_get_name(list[1].bufnr), repo .. '/src/a.js')
  eq(vim.fn.getqflist({ title = 1 }).title, 'LazyHub: why red #5')
  wait_for(function()
    return vim.api.nvim_buf_get_name(0) == repo .. '/src/a.js'
  end)
  eq(vim.api.nvim_win_get_cursor(0)[1], 10)
  eq(noted('skipped'), true)
end

T['qf localize: a symlink that leaves the repo is dropped'] = function()
  local outside = H.mkdir('outside')
  H.write(outside .. '/secret.txt', 'x')
  vim.uv.fs_symlink(outside, repo .. '/link')
  local qf = require('lazyhub.features.qf')
  local out, dropped = qf.localize(
    { { filename = 'link/secret.txt', lnum = 1 }, { filename = 'missing.lua', lnum = 1 }, { text = 'text only' } },
    repo
  )
  eq(dropped, 1)
  eq(#out, 2)
  eq(out[1].filename, repo .. '/missing.lua')
end

T['reviewers: hidden when the app lacks the capability'] = function()
  local s = serve({ 'ping', 'prs-list' })
  require('lazyhub.features.reviewers').run()
  wait_for(function()
    return noted('reviewers%-request')
  end)
  eq(#s.of_type('prs-list'), 0)
  eq(#selects, 0)
end

T['reviewers: confirmation, then the server gate answer is shown cleanly'] = function()
  local s = serve({ 'ping', 'prs-list', 'reviewers-request' }, function(f)
    if f.type == 'prs-list' then
      return { ok = true, data = PRS }
    elseif f.type == 'reviewers-request' then
      return { ok = false, error = { code = 'writes_disabled', message = 'writes are disabled' } }
    end
  end)
  require('lazyhub.features.reviewers').run()
  wait_for(function()
    return #s.of_type('reviewers-request') == 1
  end)
  local req = s.of_type('reviewers-request')[1]
  eq({ req.pr, req.reviewers }, { 12, { 'alice', 'bob' } })
  wait_for(function()
    return noted('allow_writes')
  end)
  local confirm = selects[#selects]
  eq(confirm.list, { 'Yes', 'Cancel' })
end

return T
