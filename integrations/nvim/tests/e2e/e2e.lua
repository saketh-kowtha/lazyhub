-- Headless end-to-end run (#716, D6): the real plugin in `nvim --headless --clean` against a Node stub IPC
-- server (real registry and wire, fake GitHub executor; see stub_server.mjs). Driven by run.sh, which
-- provides the throwaway HOME / XDG tree, stub gh/git/openers on PATH and E2E_TMP / E2E_NODE / E2E_STUB.
-- A plain Lua runner, like tests/shell: every case is pcall'd, the exit code is the failure count.
local uv = vim.uv

local TMP = assert(vim.env.E2E_TMP, 'run through tests/e2e/run.sh')
local NODE, STUB = assert(vim.env.E2E_NODE, 'E2E_NODE unset'), assert(vim.env.E2E_STUB, 'E2E_STUB unset')
assert(vim.env.HOME:sub(1, #TMP) == TMP, 'HOME escaped the sandbox')

local WORK = vim.fn.resolve(TMP .. '/work')
local SOCK = TMP .. '/r/lazyhub/ipc-1.sock'
local LOG = TMP .. '/stub.log'
local TOKEN_FILE = SOCK .. '.token'

-- ─── helpers ─────────────────────────────────────────────────────────────────

local function ok(cond, msg)
  if not cond then
    error(msg or 'assertion failed', 2)
  end
end

local function eq(a, b, msg)
  if not vim.deep_equal(a, b) then
    error(('%s\n  got:      %s\n  expected: %s'):format(msg or 'not equal', vim.inspect(a), vim.inspect(b)), 2)
  end
end

local function wait(cond, ms)
  vim.wait(ms or 10000, cond, 10)
  return cond()
end

--- True when `s` carries a control byte (other than TAB / NL), DEL, or a bidi control (U+200E/F,
--- U+202A-E, U+2066-9). Nothing GitHub-sourced may reach a buffer with these.
local function dirty(s)
  return s:find('[%z\1-\8\11-\31\127]') ~= nil
    or s:find('\226\128[\142\143\170-\174]') ~= nil
    or s:find('\226\129[\166-\169]') ~= nil
end

local stub, notes

local function read_log()
  local out = {}
  local f = io.open(LOG, 'r')
  if not f then
    return out
  end
  for line in f:lines() do
    local good, rec = pcall(vim.json.decode, line)
    if good then
      out[#out + 1] = rec
    end
  end
  f:close()
  return out
end

local function requests(kind)
  local out = {}
  for _, r in ipairs(read_log()) do
    if r.kind == 'req' and r.msg.type == kind then
      out[#out + 1] = r.msg
    end
  end
  return out
end

local function gh_calls()
  local out = {}
  for _, r in ipairs(read_log()) do
    if r.kind == 'gh' then
      out[#out + 1] = r
    end
  end
  return out
end

local function stop_stub()
  if stub then
    stub:kill('sigterm')
    stub:wait(5000)
    stub = nil
  end
  wait(function()
    return uv.fs_stat(SOCK) == nil
  end, 3000)
end

local function start_stub(writes)
  stop_stub()
  os.remove(LOG)
  stub = vim.system({ NODE, STUB }, {
    env = { LAZYHUB_SOCKET = SOCK, STUB_ROOT = WORK, STUB_WRITES = writes and '1' or '0', STUB_LOG = LOG },
    cwd = WORK,
  })
  ok(
    wait(function()
      for _, r in ipairs(read_log()) do
        if r.kind == 'ready' then
          return true
        end
      end
      return false
    end),
    'stub server did not start'
  )
  eq(uv.fs_stat(TOKEN_FILE).mode % 512, tonumber('600', 8), 'token file mode')
  eq(uv.fs_stat(SOCK).mode % 512, tonumber('600', 8), 'socket mode')
  vim.env.LAZYHUB_SOCKET = SOCK
end

local function draft_file()
  return vim.fs.joinpath(vim.fn.stdpath('state'), 'lazyhub', 'drafts', 'github.com_o_n_7.json')
end

local orig_notify, orig_select = vim.notify, vim.ui.select

--- Clean slate: stub started, modules reloaded, buffers, qf, diagnostics and drafts cleared.
local function fresh(writes)
  pcall(function()
    require('lazyhub.ipc').close()
  end)
  for name in pairs(package.loaded) do
    if name:match('^lazyhub%.') or name == 'lazyhub' then
      package.loaded[name] = nil
    end
  end
  vim.cmd('silent! tabonly')
  vim.cmd('silent! %bwipeout!')
  vim.fn.setqflist({}, 'r')
  vim.diagnostic.reset()
  vim.fn.delete(vim.fs.joinpath(vim.fn.stdpath('state'), 'lazyhub'), 'rf')
  vim.cmd.cd(vim.fn.fnameescape(WORK))
  start_stub(writes)
  notes = {}
  vim.notify = function(msg, level)
    notes[#notes + 1] = { msg = tostring(msg), level = level }
  end
  vim.ui.select = orig_select
  vim.g.lazyhub_picker = 'select'
  require('lazyhub').setup({ request_timeout_ms = 5000 })
end

local function noted(substr)
  for _, n in ipairs(notes) do
    if n.msg:find(substr, 1, true) then
      return true
    end
  end
  return false
end

--- Every display sink the plugin could have written to: notifications, all buffers, quickfix,
--- diagnostics and extmark virtual text. Fails on the first raw hostile byte.
local function assert_no_raw_hostile()
  for _, n in ipairs(notes) do
    ok(not dirty(n.msg), 'notification carries raw control/bidi bytes: ' .. vim.inspect(n.msg))
  end
  for _, buf in ipairs(vim.api.nvim_list_bufs()) do
    if vim.api.nvim_buf_is_loaded(buf) then
      for i, line in ipairs(vim.api.nvim_buf_get_lines(buf, 0, -1, false)) do
        ok(not dirty(line), ('buffer %d line %d carries raw bytes: %s'):format(buf, i, vim.inspect(line)))
      end
      for _, ns in pairs(vim.api.nvim_get_namespaces()) do
        for _, m in ipairs(vim.api.nvim_buf_get_extmarks(buf, ns, 0, -1, { details = true })) do
          for _, chunk in ipairs(m[4].virt_text or {}) do
            ok(not dirty(chunk[1]), 'virtual text carries raw bytes: ' .. vim.inspect(chunk[1]))
          end
          for _, vl in ipairs(m[4].virt_lines or {}) do
            for _, chunk in ipairs(vl) do
              ok(not dirty(chunk[1]), 'virtual line carries raw bytes: ' .. vim.inspect(chunk[1]))
            end
          end
        end
      end
    end
  end
  for _, q in ipairs(vim.fn.getqflist()) do
    ok(not dirty(q.text), 'quickfix text carries raw bytes: ' .. vim.inspect(q.text))
  end
  for _, d in ipairs(vim.diagnostic.get(nil)) do
    ok(not dirty(d.message), 'diagnostic carries raw bytes: ' .. vim.inspect(d.message))
  end
end

local function open_file()
  vim.cmd('edit ' .. vim.fn.fnameescape(WORK .. '/src/a.lua'))
end

--- vim.ui.select stub: `pick(items, opts)` returns the choice (or nil to cancel).
local function select_with(pick)
  local seen = {}
  vim.ui.select = function(items, opts, cb)
    seen[#seen + 1] = { items = items, opts = opts }
    cb(pick(items, opts, #seen))
  end
  return seen
end

local function draft_and_submit(word)
  require('lazyhub.features.review_ctx').edit_text = function(_, _, cb)
    cb({ 'looks off', '', 'second paragraph' })
  end
  open_file()
  vim.cmd('3LazyHubComment')
  ok(
    wait(function()
      return uv.fs_stat(draft_file()) ~= nil
    end),
    'draft was not written'
  )
  eq(uv.fs_stat(draft_file()).mode % 512, tonumber('600', 8), 'draft file mode')
  select_with(function()
    return 'Submit'
  end)
  vim.cmd('LazyHubSubmit ' .. word)
end

-- ─── cases ───────────────────────────────────────────────────────────────────

local CASES = {}
local function case(name, fn)
  CASES[#CASES + 1] = { name = name, fn = fn }
end

case('ping handshake advertises protocol and capabilities', function()
  fresh(true)
  local ipc = require('lazyhub.ipc')
  local res
  ipc.connect(function(r)
    res = r
  end)
  ok(
    wait(function()
      return res ~= nil
    end),
    'connect never answered'
  )
  eq(res, 'ready')
  local st = ipc.status()
  eq(st.status, 'ready')
  ok(type(st.capabilities) == 'table' and st.capabilities['review-submit'] == true, 'review-submit not advertised')
  ok(st.capabilities['prs-list'] == true, 'prs-list not advertised')
  eq(st.writes, true)
  eq(vim.fn.resolve(st.repo_root), WORK)
  ok(#requests('ping') >= 1, 'stub saw no ping')
  for _, r in ipairs(read_log()) do
    ok(r.kind ~= 'req' or r.msg.auth == nil, 'the token must not be logged')
  end
end)

case(':checkhealth lazyhub runs and never prints the token', function()
  fresh(true)
  vim.cmd('checkhealth lazyhub')
  local function report()
    return table.concat(vim.api.nvim_buf_get_lines(0, 0, -1, false), '\n')
  end
  ok(
    wait(function()
      return report():find('lazyhub', 1, true) ~= nil and report():find('Neovim', 1, true) ~= nil
    end),
    'health report never rendered'
  )
  vim.wait(500)
  local text = report()
  local f = assert(io.open(TOKEN_FILE, 'r'))
  local token = f:read('*l')
  f:close()
  ok(#token >= 32, 'unexpected token shape')
  ok(not text:find(token, 1, true), 'the token appears in the health report')
  ok(not text:find('ERROR', 1, true), 'health reported an ERROR:\n' .. text)
  assert_no_raw_hostile()
end)

case(':LazyHubPRs through the select backend, hostile title shown sanitised', function()
  fresh(true)
  local seen = select_with(function(items, _, n)
    if n == 1 then
      for _, it in ipairs(items) do
        if it.text:find('#12', 1, true) then
          return it
        end
      end
    end
    for _, name in ipairs(items) do
      if name == 'copy_url' then
        return name
      end
    end
  end)
  vim.cmd('LazyHubPRs')
  ok(
    wait(function()
      return vim.fn.getreg('"') == 'https://github.com/o/n/pull/12'
    end),
    'copy_url did not run; notes: ' .. vim.inspect(notes)
  )
  ok(#seen >= 2, 'expected the item select and the action select')
  eq(#requests('prs-list'), 1)
  local titles = {}
  for _, it in ipairs(seen[1].items) do
    ok(not dirty(it.text), 'picker row carries raw bytes: ' .. vim.inspect(it.text))
    titles[#titles + 1] = it.text
  end
  ok(table.concat(titles, '\n'):find('Fix', 1, true), 'hostile row not listed')
  assert_no_raw_hostile()
end)

case(':LazyHubQf why-red fills quickfix with sanitised, repo-rooted entries', function()
  fresh(true)
  vim.cmd('LazyHubQf why-red 7')
  ok(
    wait(function()
      return #vim.fn.getqflist() > 0
    end),
    'quickfix stayed empty; notes: ' .. vim.inspect(notes)
  )
  local qf = vim.fn.getqflist({ title = 1, items = 1 })
  eq(qf.title, 'LazyHub: why red #7')
  local located = 0
  for _, item in ipairs(qf.items) do
    if item.bufnr > 0 then
      located = located + 1
      eq(vim.fn.resolve(vim.api.nvim_buf_get_name(item.bufnr)), WORK .. '/src/a.lua', 'entry outside the repo')
    end
    ok(not item.text:find('passwd', 1, true), 'traversal entry leaked')
  end
  ok(located >= 2, 'expected the failing location and the changed line')
  ok(noted('skipped'), 'the dropped unsafe location was not reported')
  eq(#requests('why-red'), 1)
  assert_no_raw_hostile()
end)

case(':LazyHubReview and :LazyHubEvidence show sanitised marks and diagnostics', function()
  fresh(true)
  open_file()
  vim.cmd('LazyHubReview')
  local ns = vim.api.nvim_get_namespaces()['lazyhub.review']
  ok(ns ~= nil, 'review namespace missing')
  ok(
    wait(function()
      return #vim.api.nvim_buf_get_extmarks(0, ns, 0, -1, {}) > 0
    end),
    'no review mark; notes: ' .. vim.inspect(notes)
  )
  local marks = vim.api.nvim_buf_get_extmarks(0, ns, 0, -1, { details = true })
  eq(#marks, 1, 'the traversal comment must be dropped')
  eq(marks[1][2], 2, 'comment on line 3')
  local text = marks[1][4].virt_text[1][1]
  ok(text:find('please', 1, true) and text:find('nul', 1, true), 'sanitised text should survive: ' .. text)

  local src_buf = vim.api.nvim_get_current_buf()
  vim.cmd('LazyHubEvidence') -- opens the quickfix window, so address the source buffer by number
  local ev = vim.api.nvim_get_namespaces()['lazyhub.evidence']
  ok(ev ~= nil, 'evidence namespace missing')
  ok(
    wait(function()
      return #vim.diagnostic.get(src_buf, { namespace = ev }) >= 2
    end),
    'no evidence diagnostics; notes: ' .. vim.inspect(notes)
  )
  local joined = {}
  for _, d in ipairs(vim.diagnostic.get(src_buf, { namespace = ev })) do
    joined[#joined + 1] = d.message
  end
  ok(table.concat(joined, '\n'):find('claim contradicted', 1, true), 'claim diagnostic missing')
  assert_no_raw_hostile()
end)

case('comment + :LazyHubSubmit with writes on sends the exact review-submit payload', function()
  fresh(true)
  draft_and_submit('comment')
  ok(
    wait(function()
      return #gh_calls() == 1
    end),
    'the executor never saw the review; notes: ' .. vim.inspect(notes)
  )
  local call = gh_calls()[1]
  eq(call.op, 'submitReview')
  eq(call.repo, 'o/n')
  eq(call.pr, 7)
  eq(call.payload, {
    event = 'COMMENT',
    comments = { { path = 'src/a.lua', line = 3, side = 'RIGHT', body = 'looks off\n\nsecond paragraph' } },
  })
  local frames = requests('review-submit')
  eq(#frames, 1, 'exactly one review-submit frame')
  eq(frames[1].pr, 7)
  eq(frames[1].event, 'COMMENT')
  eq(frames[1].comments, { { path = 'src/a.lua', line = 3, side = 'RIGHT', body = 'looks off\n\nsecond paragraph' } })
  ok(
    wait(function()
      return noted('review submitted')
    end),
    'no success message'
  )
  ok(
    wait(function()
      return uv.fs_stat(draft_file()) == nil
    end),
    'the draft should be deleted after a successful submit'
  )
  assert_no_raw_hostile()
end)

case(':LazyHubSubmit with writes off is refused by the app and the draft is kept', function()
  fresh(false)
  draft_and_submit('comment')
  ok(
    wait(function()
      return noted('writes are disabled')
    end),
    'no writes_disabled message; notes: ' .. vim.inspect(notes)
  )
  eq(#gh_calls(), 0, 'nothing may reach the executor')
  eq(#requests('review-submit'), 1)
  ok(uv.fs_stat(draft_file()) ~= nil, 'the draft must survive a refused submit')
  assert_no_raw_hostile()
end)

case('the client reconnects after the stub restarts', function()
  fresh(true)
  local ipc = require('lazyhub.ipc')
  local first
  ipc.request({ type = 'state' }, function(resp)
    first = resp
  end)
  ok(
    wait(function()
      return first ~= nil
    end),
    'no first answer'
  )
  eq(first.state.repo, 'o/n')
  local old_token = assert(io.open(TOKEN_FILE, 'r')):read('*l')
  start_stub(true) -- kill + new process, new token, same socket path
  local new_token = assert(io.open(TOKEN_FILE, 'r')):read('*l')
  ok(old_token ~= new_token, 'the restarted stub should issue a new token')
  local answer
  ok(
    wait(function()
      ipc.request({ type = 'state' }, function(resp)
        answer = answer or resp
      end)
      vim.wait(300, function()
        return answer ~= nil
      end, 10)
      return answer ~= nil
    end, 30000),
    'never reconnected'
  )
  eq(answer.state.repo, 'o/n')
  eq(ipc.status().status, 'ready')
end)

-- ─── run ─────────────────────────────────────────────────────────────────────

local failed = 0
for _, c in ipairs(CASES) do
  local good, err = pcall(c.fn)
  vim.notify, vim.ui.select = orig_notify, orig_select
  if good then
    io.write('ok   - ' .. c.name .. '\n')
  else
    failed = failed + 1
    io.write('FAIL - ' .. c.name .. '\n  ' .. tostring(err):gsub('\n', '\n  ') .. '\n')
  end
end
pcall(function()
  require('lazyhub.ipc').close()
end)
stop_stub()
io.write(('%d case(s), %d failed\n'):format(#CASES, failed))
vim.cmd(failed == 0 and 'qa!' or 'cquit 1')
