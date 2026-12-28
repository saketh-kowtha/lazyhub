-- :LazyHub [path] [line], :LazyHubBlame and :LazyHubDiag against stub git / gh / lazyhub binaries that
-- log their argv and working directory. No app is running, so every IPC request fails fast.
local eq = MiniTest.expect.equality
local H = require('helpers')

local env = require('lazyhub_test_env')
local notes, orig, repo, log

local function stub(name, body)
  H.write(env.bin .. '/' .. name, '#!/bin/sh\n' .. body .. '\n', tonumber('755', 8))
end

local function logged()
  local f = io.open(log)
  if not f then
    return {}
  end
  local lines = vim.split(f:read('*a'), '\n', { trimempty = true })
  f:close()
  return lines
end

local function wait_log(pattern)
  vim.wait(5000, function()
    for _, l in ipairs(logged()) do
      if l:find(pattern) then
        return true
      end
    end
    return false
  end, 10)
  for _, l in ipairs(logged()) do
    if l:find(pattern) then
      return l
    end
  end
  error('never logged ' .. pattern .. ':\n' .. table.concat(logged(), '\n'))
end

local function noted(pattern)
  vim.wait(3000, function()
    for _, n in ipairs(notes) do
      if n:find(pattern) then
        return true
      end
    end
    return false
  end, 10)
  for _, n in ipairs(notes) do
    if n:find(pattern) then
      return true
    end
  end
  return false
end

local T = MiniTest.new_set({
  hooks = {
    pre_case = function()
      H.assert_sandbox()
      H.reset()
      notes = {}
      orig = { notify = vim.notify, cwd = vim.uv.cwd() }
      vim.notify = function(msg)
        notes[#notes + 1] = msg
      end
      repo = vim.uv.fs_realpath(H.mkdir('repo'))
      vim.fn.mkdir(repo .. '/src', 'p')
      H.write(repo .. '/src/app.js', 'one\ntwo\nthree\n')
      log = H.mkdir('log') .. '/calls.log'
      vim.env.LAZYHUB_SOCKET = nil
      -- git: the repo root, a blame/log commit, a branch. gh: PR 41 for that commit. lazyhub: record and exit.
      stub(
        'git',
        ([[echo "git $* @ $PWD" >> %s
case "$*" in
  "rev-parse --show-toplevel") echo %s ;;
  "rev-parse --abbrev-ref HEAD") echo feature ;;
  "rev-parse --abbrev-ref feature@{push}") echo fork/feature ;;
  "remote -v") printf 'origin\thttps://github.com/cli/cli.git (push)\nfork\tgit@github.com:alice/cli.git (push)\n' ;;
  blame*) echo "abcdef1234567890abcdef1234567890abcdef12 2 2 1" ;;
  log*) echo "1234567890abcdef1234567890abcdef12345678" ;;
esac]]):format(log, repo)
      )
      stub('gh', ('echo "gh $* @ $PWD" >> %s\necho 41'):format(log))
      stub('lazyhub', ('echo "lazyhub GHUI_PR=$GHUI_PR @ $PWD" >> %s'):format(log))
      require('lazyhub').setup({ request_timeout_ms = 300 })
    end,
    post_case = function()
      pcall(function()
        require('lazyhub.ipc').close()
      end)
      vim.notify = orig.notify
      vim.cmd.cd(vim.fn.fnameescape(orig.cwd))
      for _, name in ipairs({ 'git', 'gh' }) do
        stub(name, 'exit 0')
      end
      os.remove(env.bin .. '/lazyhub')
      vim.cmd('silent! only')
      H.reset()
    end,
  },
})

T[':LazyHub accepts arguments (was: E488 trailing characters)'] = function()
  eq(vim.api.nvim_get_commands({}).LazyHub.nargs, '*')
  eq(vim.api.nvim_get_commands({}).LazyHubDiag.nargs, '?')
end

T[':LazyHub dir opens lazyhub in that directory s repository'] = function()
  vim.cmd('LazyHub ' .. vim.fn.fnameescape(repo .. '/src'))
  local l = wait_log('^lazyhub ')
  eq(l, 'lazyhub GHUI_PR= @ ' .. repo)
end

T[':LazyHub file line opens the PR that last changed that line, asking GitHub in the file s repo'] = function()
  vim.cmd('LazyHub ' .. vim.fn.fnameescape(repo .. '/src/app.js') .. ' 2')
  wait_log('^git blame %-L 2,2 %-%-porcelain')
  local gh = wait_log('^gh api')
  eq(
    gh,
    'gh api repos/{owner}/{repo}/commits/abcdef1234567890abcdef1234567890abcdef12/pulls --jq .[0].number // empty @ '
      .. repo
  )
  eq(wait_log('^lazyhub '), 'lazyhub GHUI_PR=41 @ ' .. repo)
end

T[':LazyHub file:line and :LazyHub file (last commit of the file)'] = function()
  vim.cmd('LazyHub ' .. vim.fn.fnameescape(repo .. '/src/app.js') .. ':3')
  wait_log('^git blame %-L 3,3')
  wait_log('^lazyhub ') -- finish the first chain before starting the second
  vim.fn.delete(log)
  require('lazyhub.adapters.terminal').toggle({ cmd = { 'true' } }) -- hide the float between cases
  vim.cmd('LazyHub ' .. vim.fn.fnameescape(repo .. '/src/app.js'))
  wait_log('^git log %-1 %-%-format=%%H %-%- ')
  wait_log('^gh api repos/{owner}/{repo}/commits/1234567890abcdef')
  wait_log('^lazyhub ') -- let the whole chain finish so nothing lands in the next case's log
end

T[':LazyHub with a missing path or a bad line warns and runs nothing'] = function()
  vim.cmd('LazyHub ' .. vim.fn.fnameescape(repo .. '/nope.js'))
  eq(noted('no such file or directory'), true)
  vim.cmd('LazyHub ' .. vim.fn.fnameescape(repo .. '/src/app.js') .. ' x')
  eq(noted('line must be a positive number'), true)
  vim.wait(200)
  eq(logged(), {})
end

T[':LazyHubPR skips a fork PR that shares the branch name and opens the own-repository one (#757)'] = function()
  stub(
    'gh',
    ([[echo "gh $* @ $PWD" >> %s
echo '[{"number":15453,"isCrossRepository":true},{"number":42,"isCrossRepository":false}]']]):format(log)
  )
  vim.cmd.edit(vim.fn.fnameescape(repo .. '/src/app.js'))
  vim.cmd('LazyHubPR')
  local gh = wait_log('^gh pr list')
  eq(gh:find('--head feature', 1, true) ~= nil and gh:find('isCrossRepository', 1, true) ~= nil, true)
  eq(wait_log('^lazyhub '), 'lazyhub GHUI_PR=42 @ ' .. repo)
end

T[':LazyHubPR opens the contributor s own fork PR when the branch pushes to that fork (#757)'] = function()
  stub(
    'gh',
    ([[echo "gh $* @ $PWD" >> %s
echo '[{"number":15453,"isCrossRepository":true,"headRepositoryOwner":{"login":"lingyicute"}},{"number":77,"isCrossRepository":true,"headRepositoryOwner":{"login":"alice"}}]']]):format(
      log
    )
  )
  vim.cmd.edit(vim.fn.fnameescape(repo .. '/src/app.js'))
  vim.cmd('LazyHubPR')
  eq(wait_log('^lazyhub '), 'lazyhub GHUI_PR=77 @ ' .. repo)
end

T[':LazyHubPR with only a fork PR for that branch name opens without a PR (#757)'] = function()
  stub(
    'gh',
    ([[echo "gh $* @ $PWD" >> %s
echo '[{"number":15453,"isCrossRepository":true}]']]):format(log)
  )
  vim.cmd.edit(vim.fn.fnameescape(repo .. '/src/app.js'))
  vim.cmd('LazyHubPR')
  wait_log('^gh pr list')
  eq(wait_log('^lazyhub '), 'lazyhub GHUI_PR= @ ' .. repo)
  eq(noted('No open PR for branch'), true)
end

T[':LazyHubBlame from a terminal or scratch window blames the file in the previous window'] = function()
  vim.cmd.edit(vim.fn.fnameescape(repo .. '/src/app.js'))
  vim.api.nvim_win_set_cursor(0, { 2, 0 })
  vim.cmd('botright new') -- a nofile scratch window, like a terminal, dashboard or file tree
  vim.bo.buftype = 'nofile'
  vim.cmd('LazyHubBlame')
  eq(noted('buffer has no file'), false)
  wait_log('^git blame %-L 2,2 %-%-porcelain %-%- ' .. vim.pesc(repo) .. '/src/app.js')
  eq(wait_log('^lazyhub '), 'lazyhub GHUI_PR=41 @ ' .. repo)
end

T[':LazyHubBlame with no file anywhere says so'] = function()
  vim.cmd('enew')
  vim.bo.buftype = 'nofile'
  vim.cmd('LazyHubBlame')
  eq(noted('no file to blame'), true)
end

T[':LazyHubDiag N loads that PR s review comments without a running app'] = function()
  stub(
    'gh',
    ('echo "gh $* @ $PWD" >> %s\necho \'[{"path":"src/app.js","line":2,"body":"nit","user":"alice"}]\''):format(log)
  )
  vim.cmd.edit(vim.fn.fnameescape(repo .. '/src/app.js'))
  vim.cmd('LazyHubDiag 7')
  eq(wait_log('^gh api'):find('repos/{owner}/{repo}/pulls/7/comments', 1, true) ~= nil, true)
  vim.wait(3000, function()
    return #vim.diagnostic.get(0) == 1
  end, 10)
  eq(vim.diagnostic.get(0)[1].lnum, 1)
  eq(noted('usage'), false)
  vim.cmd('LazyHubDiag abc')
  eq(noted('usage: :LazyHubDiag %[pr number%]'), true)
end

return T
