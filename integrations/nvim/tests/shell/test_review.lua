-- P7 shell tests: review from the buffer against a fake lazyhub socket.
-- comment -> draft -> submit payload, error wording, diff / evidence / story / collisions views,
-- live updates, review.lua overlay, and open-in-parent with path safety (D3.5).
local eq = MiniTest.expect.equality
local H = require('helpers')
local fake = require('shell.fake_server')

local uv = vim.uv
local server, notes, orig_notify, orig_select, orig_cwd, selected

local CAPS = {
  'ping',
  'state',
  'pr-for-branch',
  'review-comments',
  'reply-thread',
  'resolve-thread',
  'subscribe',
  'pr-files',
  'pr-diff',
  'evidence',
  'claims',
  'why-red',
  'story',
  'collisions',
  'review-submit',
}

local PATCH = '@@ -1,5 +1,6 @@ fn\n line1\n line2\n-old3\n+line3\n+line3b\n line4\n line5\n'
local FILE = { 'line1', 'line2', 'line3', 'line3b', 'line4', 'line5', 'line6', 'line7', 'line8', 'line9' }

local T = MiniTest.new_set({
  hooks = {
    pre_case = function()
      H.assert_sandbox()
      H.reset()
      notes, selected = {}, nil
      vim.fn.delete(vim.fs.joinpath(vim.fn.stdpath('state'), 'lazyhub'), 'rf')
      orig_cwd = uv.cwd()
      orig_notify, orig_select = vim.notify, vim.ui.select
      vim.notify = function(msg, level)
        notes[#notes + 1] = { msg = msg, level = level }
      end
      vim.env.LAZYHUB_SOCKET = nil
    end,
    post_case = function()
      pcall(function()
        require('lazyhub.ipc').close()
      end)
      if server then
        server.stop()
        server = nil
      end
      vim.notify, vim.ui.select = orig_notify, orig_select
      vim.cmd.cd(vim.fn.fnameescape(orig_cwd))
      vim.cmd('silent! tabonly')
      vim.cmd('silent! %bwipeout!')
      vim.fn.setqflist({}, 'r')
      H.reset()
    end,
  },
})

--- Default replies; `over[type]` is a table or function(frame) overriding one method.
local function handler_with(over)
  return function(frame)
    local o = over and over[frame.type]
    if type(o) == 'function' then
      return o(frame)
    elseif o ~= nil then
      return o
    end
    if frame.type == 'state' then
      return { state = { repo = 'o/n', pane = 'prs', view = 'diff', prNumber = 7 } }
    elseif frame.type == 'pr-diff' then
      return {
        ok = true,
        data = { pr = frame.pr, path = frame.path, status = 'ok', patch = PATCH, truncated = false, headSha = 'abc' },
      }
    elseif frame.type == 'review-comments' then
      return { comments = {} }
    elseif frame.type == 'review-submit' then
      return { ok = true, data = { pr = frame.pr, event = frame.event, comments = #(frame.comments or {}) } }
    end
    return nil
  end
end

local function boot(over)
  local repo = vim.fn.resolve(H.mkdir('repo'))
  vim.fn.mkdir(repo .. '/src', 'p')
  vim.fn.writefile(FILE, repo .. '/src/a.lua')
  server = fake.start({
    path = vim.env.XDG_RUNTIME_DIR .. '/lazyhub/ipc-1.sock',
    repo_root = repo,
    handler = handler_with(over),
    ping = { capabilities = CAPS },
  })
  vim.cmd.cd(vim.fn.fnameescape(repo))
  require('lazyhub').setup({ request_timeout_ms = 3000 })
  return repo
end

local function wait(cond, ms)
  vim.wait(ms or 5000, cond, 5)
  return cond()
end

local function frames(kind)
  return server.of_type(kind)
end

local function has_note(substr)
  for _, n in ipairs(notes) do
    if n.msg:find(substr, 1, true) then
      return true
    end
  end
  return false
end

local function stub_edit(lines_out)
  local ctx = require('lazyhub.features.review_ctx')
  local seen = {}
  ctx.edit_text = function(title, initial, cb)
    seen.title, seen.initial = title, initial
    cb(lines_out)
  end
  return seen
end

local function choose(label)
  vim.ui.select = function(items, opts, cb)
    selected = { items = items, opts = opts }
    for _, it in ipairs(items) do
      if it == label then
        return cb(it)
      end
    end
    cb(nil)
  end
end

local function draft_file()
  return vim.fs.joinpath(vim.fn.stdpath('state'), 'lazyhub', 'drafts', 'github.com_o_n_7.json')
end

--- The decoded draft file, or nil while it does not exist yet.
local function read_draft()
  local ok, lines = pcall(vim.fn.readfile, draft_file())
  if not ok then
    return nil
  end
  local dok, d = pcall(vim.json.decode, table.concat(lines, '\n'))
  return dok and d or nil
end

local function open_repo_file(repo)
  vim.cmd.edit(vim.fn.fnameescape(repo .. '/src/a.lua'))
end

-- ─── comment -> draft -> submit ──────────────────────────────────────────────

T['comment on a file buffer is checked against the patch and persisted 0600'] = function()
  local repo = boot()
  open_repo_file(repo)
  vim.api.nvim_win_set_cursor(0, { 3, 0 })
  stub_edit({ 'looks off', '', 'second paragraph' })
  require('lazyhub.features.comment').comment(3, 3, false)
  eq(
    wait(function()
      return uv.fs_stat(draft_file()) ~= nil
    end),
    true
  )
  local st = uv.fs_stat(draft_file())
  eq(st.mode % 512, tonumber('600', 8))
  local d = read_draft()
  eq(d.pr, 7)
  eq(d.comments[1], { path = 'src/a.lua', line = 3, side = 'RIGHT', body = 'looks off\n\nsecond paragraph' })
  -- the drafts dir is private too
  eq(uv.fs_stat(vim.fs.dirname(draft_file())).mode % 512, tonumber('700', 8))
  eq(#frames('pr-diff'), 1)
  eq(frames('pr-diff')[1].path, 'src/a.lua')
end

T['a line outside the diff is refused and nothing is saved'] = function()
  local repo = boot()
  open_repo_file(repo)
  stub_edit({ 'x' })
  require('lazyhub.features.comment').comment(9, 9, false)
  eq(
    wait(function()
      return has_note('not part of the PR diff')
    end),
    true
  )
  eq(uv.fs_stat(draft_file()), nil)
end

T['a buffer outside the repository is refused'] = function()
  boot()
  local other = vim.fn.tempname()
  vim.fn.writefile({ 'x' }, other)
  vim.cmd.edit(vim.fn.fnameescape(other))
  stub_edit({ 'x' })
  require('lazyhub.features.comment').comment(1, 1, false)
  eq(
    wait(function()
      return has_note('not a file of the lazyhub repository')
    end),
    true
  )
end

T['the submit payload is exactly one review-submit call with the draft contents'] = function()
  local repo = boot()
  open_repo_file(repo)
  local comment = require('lazyhub.features.comment')
  stub_edit({ 'first\r', 'with \27[31mescape' })
  comment.comment(3, 3, false)
  eq(
    wait(function()
      return read_draft() ~= nil
    end),
    true
  )
  -- a range comment over lines 4-5
  stub_edit({ 'range comment' })
  comment.comment(4, 5, false)
  eq(
    wait(function()
      local d = read_draft()
      return d ~= nil and #d.comments == 2
    end),
    true
  )
  choose('Submit')
  comment.submit('request')
  eq(
    wait(function()
      return #frames('review-submit') == 1
    end),
    true
  )
  local f = frames('review-submit')[1]
  eq(f.pr, 7)
  eq(f.event, 'REQUEST_CHANGES')
  eq(f.body, nil)
  eq(f.comments, {
    { path = 'src/a.lua', line = 3, side = 'RIGHT', body = 'first\nwith escape' },
    { path = 'src/a.lua', line = 5, side = 'RIGHT', startLine = 4, body = 'range comment' },
  })
  -- no repo / owner / host params ever leave the client (D3.2)
  for _, k in ipairs({ 'repo', 'owner', 'host', 'commit_id' }) do
    eq(f[k], nil)
  end
  -- one confirmation listing the counts
  eq(selected.items, { 'Submit', 'Cancel' })
  eq(selected.opts.prompt:find('o/n#7', 1, true) ~= nil, true)
  eq(selected.opts.prompt:find('2 comments in 1 file', 1, true) ~= nil, true)
  -- success clears the draft file and the state
  eq(
    wait(function()
      return uv.fs_stat(draft_file()) == nil
    end),
    true
  )
  eq(
    wait(function()
      return has_note('review submitted')
    end),
    true
  )
  eq(#frames('review-submit'), 1)
end

T['cancelling the confirmation sends nothing and keeps the draft'] = function()
  local repo = boot()
  open_repo_file(repo)
  local comment = require('lazyhub.features.comment')
  stub_edit({ 'keep me' })
  comment.comment(3, 3, false)
  eq(
    wait(function()
      return uv.fs_stat(draft_file()) ~= nil
    end),
    true
  )
  choose('Cancel')
  comment.submit('comment')
  eq(
    wait(function()
      return has_note('submit cancelled')
    end),
    true
  )
  eq(#frames('review-submit'), 0)
  eq(uv.fs_stat(draft_file()) ~= nil, true)
end

T['an empty draft is not submitted'] = function()
  boot()
  local comment = require('lazyhub.features.comment')
  choose('Submit')
  comment.submit('comment')
  eq(
    wait(function()
      return has_note('nothing to submit')
    end),
    true
  )
  eq(#frames('review-submit'), 0)
  comment.submit('merge')
  eq(has_note('usage: :LazyHubSubmit'), true)
end

T['writes_disabled is shown cleanly and the draft survives'] = function()
  local repo = boot({
    ['review-submit'] = {
      ok = false,
      error = 'writes-disabled',
      code = 'writes_disabled',
      message = 'Set allow_writes',
    },
  })
  open_repo_file(repo)
  local comment = require('lazyhub.features.comment')
  stub_edit({ 'a comment' })
  comment.comment(3, 3, false)
  eq(
    wait(function()
      return uv.fs_stat(draft_file()) ~= nil
    end),
    true
  )
  choose('Submit')
  comment.submit('approve')
  eq(
    wait(function()
      return has_note('writes are disabled')
    end),
    true
  )
  eq(has_note('allow_writes'), true)
  eq(uv.fs_stat(draft_file()) ~= nil, true)
end

T['rate_limited is shown cleanly and the draft survives'] = function()
  local repo = boot({
    ['review-submit'] = { ok = false, error = { code = 'rate_limited', message = 'slow down' } },
  })
  open_repo_file(repo)
  local comment = require('lazyhub.features.comment')
  stub_edit({ 'a comment' })
  comment.comment(3, 3, false)
  eq(
    wait(function()
      return uv.fs_stat(draft_file()) ~= nil
    end),
    true
  )
  choose('Submit')
  comment.submit('comment')
  eq(
    wait(function()
      return has_note('rate limited')
    end),
    true
  )
  eq(uv.fs_stat(draft_file()) ~= nil, true)
end

T['suggestion wraps the selection in a suggestion block'] = function()
  local repo = boot()
  open_repo_file(repo)
  local seen = stub_edit({ '```suggestion', 'line4 fixed', '```' })
  require('lazyhub.features.comment').comment(5, 5, true)
  eq(
    wait(function()
      return seen.initial ~= nil
    end),
    true
  )
  eq(seen.initial, { '```suggestion', 'line4', '```' })
end

T['a draft survives a restart: it is loaded from disk'] = function()
  local repo = boot()
  open_repo_file(repo)
  local comment = require('lazyhub.features.comment')
  stub_edit({ 'persisted' })
  comment.comment(3, 3, false)
  eq(
    wait(function()
      return uv.fs_stat(draft_file()) ~= nil
    end),
    true
  )
  require('lazyhub.state').update('draft', function()
    return nil
  end)
  local got
  comment.load(7, function(d)
    got = d
  end)
  eq(
    wait(function()
      return got ~= nil
    end),
    true
  )
  eq(got.comments[1].body, 'persisted')
end

T['a tampered draft file is ignored, not trusted'] = function()
  boot()
  vim.fn.mkdir(vim.fs.dirname(draft_file()), 'p', tonumber('700', 8))
  vim.fn.writefile({
    vim.json.encode({
      version = 1,
      pr = 7,
      event = 'COMMENT',
      body = '',
      comments = { { path = '../../x', line = 1, side = 'RIGHT', body = 'b' } },
    }),
  }, draft_file())
  local got
  require('lazyhub.features.comment').load(7, function(d)
    got = d
  end)
  eq(
    wait(function()
      return got ~= nil
    end),
    true
  )
  eq(#got.comments, 0)
  eq(has_note('unreadable draft'), true)
end

T[':LazyHubDraft renders the draft and :write applies edits'] = function()
  local repo = boot()
  open_repo_file(repo)
  local comment = require('lazyhub.features.comment')
  stub_edit({ 'orig' })
  comment.comment(3, 3, false)
  eq(
    wait(function()
      return uv.fs_stat(draft_file()) ~= nil
    end),
    true
  )
  comment.show_draft('')
  eq(
    wait(function()
      return vim.api.nvim_buf_get_name(0):find('lazyhub://draft/7', 1, true) ~= nil
    end),
    true
  )
  eq(vim.bo.modeline, false)
  local lines = vim.api.nvim_buf_get_lines(0, 0, -1, false)
  for i, l in ipairs(lines) do
    if l == 'orig' then
      lines[i] = 'edited'
    end
  end
  vim.api.nvim_buf_set_lines(0, 0, -1, false, lines)
  vim.cmd('write')
  eq(
    wait(function()
      local d = read_draft()
      return d ~= nil and d.comments[1].body == 'edited'
    end),
    true
  )
end

-- ─── diff ────────────────────────────────────────────────────────────────────

local function files_reply()
  return {
    ok = true,
    data = {
      files = { { path = 'src/a.lua', additions = 2, deletions = 1, changeType = 'MODIFIED' } },
      hasNextPage = false,
      nextCursor = vim.NIL,
      totalCount = 1,
      headRefOid = 'abc',
    },
  }
end

T[':LazyHubDiff opens an aligned native diff with threads as diagnostics'] = function()
  boot({
    ['pr-files'] = files_reply(),
    ['review-comments'] = {
      comments = {
        { path = 'src/a.lua', line = 3, user = 'bob', body = 'why?\27[31m', threadId = 'T1', resolved = false },
        { path = '../evil', line = 1, user = 'x', body = 'no' },
      },
    },
  })
  vim.ui.select = function(items, _, cb)
    cb(items[1])
  end
  vim.cmd('LazyHubDiff')
  eq(
    wait(function()
      return #vim.api.nvim_tabpage_list_wins(0) == 2
    end),
    true
  )
  local wins = vim.api.nvim_tabpage_list_wins(0)
  eq(vim.wo[wins[1]].diff and vim.wo[wins[2]].diff, true)
  local left, right = vim.api.nvim_win_get_buf(wins[1]), vim.api.nvim_win_get_buf(wins[2])
  for _, b in ipairs({ left, right }) do
    eq(vim.bo[b].modeline, false)
    eq(vim.bo[b].buftype, 'nofile')
    eq(vim.bo[b].modifiable, false)
    eq(vim.bo[b].swapfile, false)
  end
  eq(vim.api.nvim_buf_get_lines(left, 0, -1, false), { 'line1', 'line2', 'old3', '', 'line4', 'line5' })
  eq(vim.api.nvim_buf_get_lines(right, 0, -1, false), { 'line1', 'line2', 'line3', 'line3b', 'line4', 'line5' })
  local ns = vim.api.nvim_create_namespace('lazyhub.diff')
  eq(
    wait(function()
      return #vim.diagnostic.get(right, { namespace = ns }) == 1
    end),
    true
  )
  local diag = vim.diagnostic.get(right, { namespace = ns })[1]
  eq(diag.lnum, 2) -- row 3 (line 3), zero-based
  eq(diag.message, '@bob: why?')
  eq(require('lazyhub.features.live').active()[1]:match('^diff:') ~= nil, true)
end

T['diff buffers sanitise hostile patch text and ignore modelines'] = function()
  boot({
    ['pr-files'] = files_reply(),
    ['pr-diff'] = {
      ok = true,
      data = {
        pr = 7,
        path = 'src/a.lua',
        status = 'ok',
        patch = '@@ -1,2 +1,2 @@\n \27]52;c;AAAA\7# vim: set ft=sh:\n-old\n+new\27[2J\n',
        truncated = false,
      },
    },
  })
  vim.ui.select = function(items, _, cb)
    cb(items[1])
  end
  vim.cmd('LazyHubDiff')
  eq(
    wait(function()
      return #vim.api.nvim_tabpage_list_wins(0) == 2
    end),
    true
  )
  local right = vim.api.nvim_win_get_buf(vim.api.nvim_tabpage_list_wins(0)[2])
  eq(vim.bo[right].modeline, false)
  eq(vim.bo[right].filetype, 'lua')
  local text = table.concat(vim.api.nvim_buf_get_lines(right, 0, -1, false), '\n')
  eq(text:find('\27', 1, true), nil)
  eq(text:find('# vim: set ft=sh:', 1, true) ~= nil, true)
end

T['diffview is used only with validated refs, as a structured command'] = function()
  boot({
    ['pr-files'] = files_reply(),
    evidence = {
      ok = true,
      data = { data = { record = { context = { base = { value = 'main' }, head = { value = 'abc123' } } } } },
    },
  })
  package.loaded['diffview'] = {}
  local got
  vim.api.nvim_create_user_command('DiffviewOpen', function(o)
    got = o.fargs
  end, { nargs = '*' })
  vim.ui.select = function(items, _, cb)
    cb(items[1])
  end
  vim.cmd('LazyHubDiff')
  eq(
    wait(function()
      return got ~= nil
    end),
    true
  )
  eq(got, { 'origin/main...abc123', '--', 'src/a.lua' })
  package.loaded['diffview'] = nil
  pcall(vim.api.nvim_del_user_command, 'DiffviewOpen')
end

T['diffview is skipped for a hostile ref and the native diff opens'] = function()
  boot({
    ['pr-files'] = files_reply(),
    evidence = {
      ok = true,
      data = { data = { record = { context = { base = { value = '--output=/tmp/x' }, head = { value = 'abc123' } } } } },
    },
  })
  package.loaded['diffview'] = {}
  local called = false
  vim.api.nvim_create_user_command('DiffviewOpen', function()
    called = true
  end, { nargs = '*' })
  vim.ui.select = function(items, _, cb)
    cb(items[1])
  end
  vim.cmd('LazyHubDiff')
  eq(
    wait(function()
      return #vim.api.nvim_tabpage_list_wins(0) == 2
    end),
    true
  )
  eq(called, false)
  package.loaded['diffview'] = nil
  pcall(vim.api.nvim_del_user_command, 'DiffviewOpen')
end

T['comment from a diff buffer anchors by side and row'] = function()
  boot({ ['pr-files'] = files_reply() })
  vim.ui.select = function(items, _, cb)
    cb(items[1])
  end
  vim.cmd('LazyHubDiff')
  eq(
    wait(function()
      return #vim.api.nvim_tabpage_list_wins(0) == 2
    end),
    true
  )
  local wins = vim.api.nvim_tabpage_list_wins(0)
  local comment = require('lazyhub.features.comment')
  -- the deleted line lives on the LEFT buffer, row 3
  vim.api.nvim_set_current_win(wins[1])
  stub_edit({ 'why delete this' })
  comment.comment(3, 3, false)
  -- the added line pair on the RIGHT buffer, rows 3-4
  eq(
    wait(function()
      return uv.fs_stat(draft_file()) ~= nil
    end),
    true
  )
  vim.api.nvim_set_current_win(wins[2])
  stub_edit({ 'range' })
  comment.comment(3, 4, false)
  eq(
    wait(function()
      local d = read_draft()
      return d ~= nil and #d.comments == 2
    end),
    true
  )
  local d = read_draft()
  eq(d.comments[1], { path = 'src/a.lua', line = 3, side = 'LEFT', body = 'why delete this' })
  eq(d.comments[2], { path = 'src/a.lua', line = 4, side = 'RIGHT', start_line = 3, body = 'range' })
  -- a filler row has no line: refused
  vim.api.nvim_set_current_win(wins[1])
  stub_edit({ 'nope' })
  comment.comment(4, 4, false)
  eq(
    wait(function()
      return has_note('filler or gap')
    end),
    true
  )
  -- a suggestion on the LEFT side is refused
  stub_edit({ 'nope' })
  comment.comment(3, 3, true)
  eq(
    wait(function()
      return has_note('new (head) side only')
    end),
    true
  )
end

-- ─── evidence, story, collisions ─────────────────────────────────────────────

T[':LazyHubEvidence marks cited lines as diagnostics and fills quickfix'] = function()
  local repo = boot({
    claims = {
      ok = true,
      data = {
        data = {
          claims = {
            {
              status = 'contradicted',
              type = 'tests',
              reason = 'no tests',
              untrusted = { text = 'adds tests' },
              evidence = { { path = 'src/a.lua', line = 3, text = 'only source\27[31m' } },
            },
          },
        },
      },
    },
    ['why-red'] = {
      ok = true,
      data = {
        data = {
          checks = {
            {
              name = 'unit',
              likely_changed_lines = { items = { { path = 'src/a.lua', line = 5, kind = 'changed', code = 'boom()' } } },
            },
          },
        },
      },
    },
    evidence = {
      ok = true,
      data = { data = { record = { attention = { { code = 'ci_failing', fact = '1 check failing' } } } } },
    },
  })
  open_repo_file(repo)
  require('lazyhub.features.evidence').evidence('')
  local ns = vim.api.nvim_create_namespace('lazyhub.evidence')
  local buf = vim.api.nvim_get_current_buf()
  eq(
    wait(function()
      return #vim.diagnostic.get(buf, { namespace = ns }) == 2
    end),
    true
  )
  local diags = vim.diagnostic.get(buf, { namespace = ns })
  table.sort(diags, function(a, b)
    return a.lnum < b.lnum
  end)
  eq({ diags[1].lnum, diags[1].severity }, { 2, vim.diagnostic.severity.ERROR })
  eq({ diags[2].lnum, diags[2].severity }, { 4, vim.diagnostic.severity.WARN })
  eq(diags[1].message:find('\27', 1, true), nil)
  local qf = vim.fn.getqflist()
  eq(#qf, 2)
  eq(qf[1].lnum, 3)
  eq(vim.api.nvim_buf_get_name(qf[1].bufnr), repo .. '/src/a.lua')
  eq(has_note('ci_failing'), true)
  require('lazyhub.features.evidence').clear()
  eq(#vim.diagnostic.get(buf, { namespace = ns }), 0)
end

T[':LazyHubStory fills a read-only markdown scratch buffer without modelines'] = function()
  boot({
    story = {
      ok = true,
      data = {
        data = {
          total_files = 2,
          loaded_files = 2,
          steps = {
            {
              index = 1,
              title = 'Core \27[31mchange',
              why = '# vim: set ft=sh:',
              files = { { path = 'src/a.lua', additions = 2, deletions = 1 } },
            },
          },
        },
      },
    },
  })
  require('lazyhub.features.story').story('')
  eq(
    wait(function()
      return vim.api.nvim_buf_get_name(0):find('lazyhub://story/7', 1, true) ~= nil
    end),
    true
  )
  eq({ vim.bo.buftype, vim.bo.modeline, vim.bo.modifiable, vim.bo.swapfile }, { 'nofile', false, false, false })
  eq(vim.bo.filetype, 'markdown')
  local text = table.concat(vim.api.nvim_buf_get_lines(0, 0, -1, false), '\n')
  eq(text:find('\27', 1, true), nil)
  eq(text:find('Core change', 1, true) ~= nil, true)
  eq(text:find('src/a.lua', 1, true) ~= nil, true)
end

T[':LazyHubCollisions lists overlapping hunks of the shared base and jumps'] = function()
  local repo = boot({
    collisions = {
      ok = true,
      data = {
        data = {
          collisions = {
            {
              a = 7,
              b = 9,
              other = 9,
              likely = true,
              files = { { path = 'src/a.lua', likely = true, detail = 'both edit fn' } },
            },
          },
        },
      },
    },
    ['pr-diff'] = function(frame)
      local patch = frame.pr == 7 and PATCH or '@@ -3,2 +3,2 @@\n-old3\n-line4\n+x\n+y\n'
      return { ok = true, data = { pr = frame.pr, path = frame.path, status = 'ok', patch = patch, truncated = false } }
    end,
  })
  require('lazyhub.features.evidence').collisions('')
  eq(
    wait(function()
      return #vim.fn.getqflist() == 1
    end),
    true
  )
  local item = vim.fn.getqflist()[1]
  eq(item.text:find('#9 likely conflict: overlaps base lines 1-5', 1, true) ~= nil, true)
  eq(item.lnum, 1) -- the first hunk of PR 7 starts at line 1
  eq(vim.api.nvim_buf_get_name(item.bufnr), repo .. '/src/a.lua')
end

-- ─── live updates ────────────────────────────────────────────────────────────

local function push(event, data)
  for _, c in ipairs(server.conns) do
    if not c:is_closing() then
      c:write(vim.json.encode({ type = 'event', event = event, data = data }) .. '\n')
    end
  end
end

T['live: pushed events are debounced into one refresh for the matching PR'] = function()
  boot()
  local live = require('lazyhub.features.live')
  local count = 0
  live.attach('t', {
    pr = 7,
    refresh = function()
      count = count + 1
    end,
  })
  eq(
    wait(function()
      return #frames('subscribe') == 3
    end),
    true
  )
  push('review-comment-added', { prNumber = 7 })
  push('review-comment-added', { prNumber = 7 })
  push('review-thread-resolved', { prNumber = 7, threadId = 'x' })
  push('pr-state-changed', { prNumber = 99 }) -- another PR
  push('cursor-changed', { prNumber = 7 }) -- not a live event
  eq(
    wait(function()
      return count >= 1
    end),
    true
  )
  vim.wait(live.DEBOUNCE_MS * 2, function()
    return false
  end, 10)
  eq(count, 1)
  live.detach('t')
  push('pr-state-changed', { prNumber = 7 })
  vim.wait(live.DEBOUNCE_MS * 2, function()
    return false
  end, 10)
  eq(count, 1)
end

T['live: a consumer is dropped when its buffers are wiped or hidden'] = function()
  boot()
  local live = require('lazyhub.features.live')
  local b1, b2 = vim.api.nvim_create_buf(false, true), vim.api.nvim_create_buf(false, true)
  live.attach('w', { pr = 7, bufs = { b1, b2 }, refresh = function() end })
  eq(live.active(), { 'w' })
  vim.api.nvim_buf_delete(b1, { force = true })
  eq(live.active(), { 'w' }) -- one buffer left
  vim.api.nvim_buf_delete(b2, { force = true })
  eq(live.active(), {})
end

T['live: a hidden buffer detaches the consumer'] = function()
  boot()
  local live = require('lazyhub.features.live')
  local buf = vim.api.nvim_create_buf(true, false)
  vim.api.nvim_set_current_buf(buf)
  live.attach('h', { pr = 7, bufs = { buf }, refresh = function() end })
  vim.cmd('enew')
  eq(
    wait(function()
      return #live.active() == 0
    end, 500),
    true
  )
end

-- ─── review.lua overlay ──────────────────────────────────────────────────────

T['review overlay: sanitised virtual text, reply and resolve wording, live refresh'] = function()
  local replies = {}
  local repo = boot({
    ['review-comments'] = function()
      return {
        comments = vim.list_extend({
          {
            path = 'src/a.lua',
            line = 3,
            user = 'bob',
            body = 'hello\27[31m world',
            threadId = 'T1',
            resolved = false,
          },
        }, replies),
      }
    end,
    ['reply-thread'] = { ok = false, error = 'writes-disabled', code = 'writes_disabled', message = 'Set allow_writes' },
  })
  open_repo_file(repo)
  local buf = vim.api.nvim_get_current_buf()
  require('lazyhub.review').attach()
  local ns = vim.api.nvim_create_namespace('lazyhub.review')
  eq(
    wait(function()
      return #vim.api.nvim_buf_get_extmarks(buf, ns, 0, -1, { details = true }) == 1
    end),
    true
  )
  local mark = vim.api.nvim_buf_get_extmarks(buf, ns, 0, -1, { details = true })[1]
  eq(mark[2], 2)
  eq(mark[4].virt_text[1][1], '▎ @bob: hello world')
  -- reply: refused cleanly when writes are off
  vim.api.nvim_win_set_cursor(0, { 3, 0 })
  stub_edit({ 'thanks' })
  require('lazyhub.review').reply()
  eq(
    wait(function()
      return has_note('writes are disabled')
    end),
    true
  )
  eq(frames('reply-thread')[1].threadId, 'T1')
  eq(frames('reply-thread')[1].body, 'thanks')
  -- a live event re-fetches and shows the new thread
  replies[#replies + 1] =
    { path = 'src/a.lua', line = 5, user = 'amy', body = 'new', threadId = 'T2', resolved = false }
  push('review-comment-added', { prNumber = 7 })
  eq(
    wait(function()
      return #vim.api.nvim_buf_get_extmarks(buf, ns, 0, -1, {}) == 2
    end),
    true
  )
  -- navigation
  vim.api.nvim_win_set_cursor(0, { 1, 0 })
  require('lazyhub.review').next_comment()
  eq(vim.api.nvim_win_get_cursor(0)[1], 3)
  require('lazyhub.review').next_comment()
  eq(vim.api.nvim_win_get_cursor(0)[1], 5)
  require('lazyhub.review').next_comment()
  eq(vim.api.nvim_win_get_cursor(0)[1], 3) -- wraps
  require('lazyhub.review').prev_comment()
  eq(vim.api.nvim_win_get_cursor(0)[1], 5)
  -- detach clears everything
  require('lazyhub.review').detach()
  eq(#vim.api.nvim_buf_get_extmarks(buf, ns, 0, -1, {}), 0)
  eq(require('lazyhub.features.live').active(), {})
end

T['review overlay: resolving a thread asks once and marks it resolved'] = function()
  local repo = boot({
    ['review-comments'] = {
      comments = { { path = 'src/a.lua', line = 3, user = 'bob', body = 'x', threadId = 'T1', resolved = false } },
    },
  })
  open_repo_file(repo)
  local buf = vim.api.nvim_get_current_buf()
  require('lazyhub.review').attach()
  local ns = vim.api.nvim_create_namespace('lazyhub.review')
  eq(
    wait(function()
      return #vim.api.nvim_buf_get_extmarks(buf, ns, 0, -1, {}) == 1
    end),
    true
  )
  vim.api.nvim_win_set_cursor(0, { 3, 0 })
  choose('Yes')
  require('lazyhub.review').resolve()
  eq(
    wait(function()
      return has_note('thread resolved')
    end),
    true
  )
  eq(frames('resolve-thread')[1].threadId, 'T1')
  local mark = vim.api.nvim_buf_get_extmarks(buf, ns, 0, -1, { details = true })[1]
  eq(mark[4].virt_text[1][2], 'LazyhubReviewResolved')
end

-- ─── C6: open in parent + D3.5 path safety ───────────────────────────────────

local function term_buffer()
  local ok = pcall(function()
    if vim.fn.has('nvim-0.11') == 1 then
      vim.fn.jobstart({ 'cat' }, { term = true })
    else
      vim.fn.termopen({ 'cat' })
    end
  end)
  return ok
end

T['open_in_parent opens in the non-terminal window, clamped, repo files only'] = function()
  local repo = boot()
  vim.cmd.edit(vim.fn.fnameescape(repo .. '/src/a.lua'))
  local parent = vim.api.nvim_get_current_win()
  vim.cmd('botright vnew')
  local term_win = vim.api.nvim_get_current_win()
  eq(term_buffer(), true)
  eq(vim.bo.buftype, 'terminal')
  -- connect so the repo root is known
  require('lazyhub.ipc').request({ type = 'state' }, function() end)
  eq(
    wait(function()
      return require('lazyhub.ipc').status().repo_root ~= nil
    end),
    true
  )
  vim.fn.writefile({ 'one', 'two', 'three' }, repo .. '/b.lua')
  local live = require('lazyhub.features.live')
  eq(live.open_in_parent('b.lua', 2), true)
  eq(vim.api.nvim_get_current_win(), parent)
  eq(vim.api.nvim_buf_get_name(0), repo .. '/b.lua')
  eq(vim.api.nvim_win_get_cursor(0), { 2, 0 })
  eq(vim.bo[vim.api.nvim_win_get_buf(term_win)].buftype, 'terminal')
  -- absolute path inside the repo, huge line clamps
  vim.api.nvim_set_current_win(term_win)
  eq(live.open_in_parent(repo .. '/src/a.lua', 99999), true)
  eq(vim.api.nvim_win_get_cursor(0)[1], #FILE)
  -- the open-file event goes through the same checks
  vim.api.nvim_set_current_win(term_win)
  live.on_frame({ type = 'event', event = 'open-file', data = { file = 'b.lua', line = 3 } })
  eq(vim.api.nvim_buf_get_name(0), repo .. '/b.lua')
  eq(vim.api.nvim_win_get_cursor(0)[1], 3)
end

T['open_in_parent refuses traversal, outside paths and escaping symlinks'] = function()
  local repo = boot()
  require('lazyhub.ipc').request({ type = 'state' }, function() end)
  eq(
    wait(function()
      return require('lazyhub.ipc').status().repo_root ~= nil
    end),
    true
  )
  local outside = vim.fn.resolve(H.mkdir('outside'))
  vim.fn.writefile({ 'secret' }, outside .. '/secret.txt')
  uv.fs_symlink(outside .. '/secret.txt', repo .. '/link.txt')
  uv.fs_symlink(outside, repo .. '/linkdir')
  local before = vim.api.nvim_buf_get_name(0)
  local live = require('lazyhub.features.live')
  for _, bad in ipairs({
    '../outside/secret.txt',
    outside .. '/secret.txt',
    '/etc/passwd',
    'link.txt',
    'linkdir/secret.txt',
    'missing.lua',
    'src',
    'a\0b',
    '',
  }) do
    local ok = live.open_in_parent(bad, 1)
    eq({ bad, ok }, { bad, false })
  end
  eq(vim.api.nvim_buf_get_name(0), before)
  eq(has_note('refused to open a file'), true)
  for _, b in ipairs(vim.api.nvim_list_bufs()) do
    eq(vim.api.nvim_buf_get_name(b):find('secret', 1, true), nil)
  end
end

return T
