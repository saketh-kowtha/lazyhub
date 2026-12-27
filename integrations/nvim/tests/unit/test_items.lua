local eq = MiniTest.expect.equality
local items = require('lazyhub.core.items')

local T = MiniTest.new_set()

local ESC = string.char(27)
local HOSTILE = ESC .. ']0;pwned' .. string.char(7) .. 'evil' .. ESC .. '[31m red\n\226\128\174rtl'

local function no_controls(s)
  return not s:find('[%z\1-\8\11-\31\127]')
end

local function assert_clean(it)
  assert(no_controls(it.text), 'row has controls: ' .. vim.inspect(it.text))
  assert(not it.text:find('\n'), 'row has newline')
  assert(not it.text:find('\226\128\174', 1, true), 'bidi override survived')
  for _, l in ipairs(it.preview_lines) do
    assert(no_controls(l) and not l:find('\n'), 'preview line is unsafe: ' .. vim.inspect(l))
  end
end

T['safe_url: only https://<configured host>/ survives'] = function()
  eq(items.safe_url('https://github.com/o/r/pull/1', 'github.com'), true)
  eq(items.safe_url('HTTPS://GitHub.com/o/r', 'github.com'), true)
  eq(items.safe_url('https://ghe.corp.example/o/r/1', 'ghe.corp.example'), true)
  for _, bad in ipairs({
    'http://github.com/o/r',
    'https://github.com.evil.example/o/r',
    'https://github.com@evil.example/o/r',
    'https://evil.example/https://github.com/',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'https://github.com/',
    'https://github.com/o r',
    'https://github.com/o\nr',
    'https://github.com/o\\r',
    'https://github.com/o' .. string.char(0),
    '',
    '-x',
  }) do
    eq({ bad, items.safe_url(bad, 'github.com') }, { bad, false })
  end
  eq(items.safe_url(nil, 'github.com'), false)
  eq(items.safe_url('https://github.com/o/r', nil), false)
  eq(items.safe_url('https://github.com/o/r', 'bad host/'), false)
  eq(items.safe_url('https://github.com/' .. ('a'):rep(3000), 'github.com'), false)
end

T['web_url: API subject URLs map onto the configured host only'] = function()
  eq(items.web_url('https://api.github.com/repos/o/r/pulls/12', 'github.com'), 'https://github.com/o/r/pull/12')
  eq(items.web_url('https://api.github.com/repos/o/r/issues/3', 'github.com'), 'https://github.com/o/r/issues/3')
  eq(items.web_url('https://ghe.corp/api/v3/repos/o/r/pulls/9', 'ghe.corp'), 'https://ghe.corp/o/r/pull/9')
  eq(items.web_url('https://api.github.com/repos/o/r/commits/abc', 'github.com'), nil)
  eq(items.web_url('https://api.github.com/repos/o/r/pulls/12/../x', 'github.com'), nil)
  eq(items.web_url('http://api.github.com/repos/o/r/pulls/12', 'github.com'), nil)
  eq(items.web_url(nil, 'github.com'), nil)
end

T['parse_logins: valid, deduplicated, capped at 15, rejects reported'] = function()
  local ok, bad = items.parse_logins('alice, @bob carol,alice;rm -rf')
  eq(ok, { 'alice', 'bob', 'carol' })
  eq(bad, { 'alice;rm', '-rf' })
  local many = {}
  for i = 1, 20 do
    many[#many + 1] = 'u' .. i
  end
  local capped, extra = items.parse_logins(table.concat(many, ' '))
  eq(#capped, 15)
  eq(#extra, 5)
  eq(items.valid_login(('a'):rep(40)), false)
  eq(items.valid_login('has_underscore'), false)
  eq({ items.parse_logins('') }, { {}, {} })
end

T['params: command arguments map to request params, hostile input is refused'] = function()
  eq(items.params('prs', nil).params, { state = 'open' })
  eq(items.params('prs', 'mine').params, { state = 'open', scope = 'own' })
  eq(items.params('prs', 'review').params, { state = 'open', scope = 'reviewing' })
  eq({ items.params('prs', 'merge; rm') }, { nil, 'usage: :LazyHubPRs [open|mine|review]' })
  eq(items.params('issues', 'assigned').needs_login, 'assignee')
  eq(items.params('issues', 'created').needs_login, 'author')
  eq(items.params('issues', 'mentioned').gh_args[1], 'issue')
  eq(items.params('issues', 'x') == nil, true)
  eq(items.params('runs', 'feature/x-1').params, { branch = 'feature/x-1' })
  eq(items.params('runs', '--help') == nil, true)
  eq(items.params('runs', 'a b') == nil, true)
end

T['unwrap and rows: IPC data and the CLI envelope decode identically'] = function()
  local inner = { groups = { { label = 'Needs review', items = { { number = 1 } } } } }
  local envelope = { schema_version = 1, tool = 'review_queue', complete = true, data = inner }
  eq(items.unwrap(envelope), inner)
  eq(items.unwrap(inner), inner)
  eq(items.rows('queue', envelope)[1].number, 1)
  eq(items.rows('queue', inner)[1].number, 1)
  eq(items.rows('queue', envelope)[1].group_label, 'Needs review')
  local _, meta = items.rows('queue', { schema_version = 1, complete = false, data = inner })
  eq(meta.truncated, true)
  eq(items.rows('prs', 'garbage'), {})
  eq(items.rows('nope', {}), {})
end

T['prs: rows carry number, flags and a preview; malformed rows are skipped'] = function()
  local data = {
    items = {
      {
        number = 12,
        title = 'Fix thing',
        state = 'OPEN',
        author = { login = 'alice' },
        isDraft = true,
        checkSummary = { total = 3, failing = 1, pending = 0 },
        reviewDecision = 'CHANGES_REQUESTED',
        headRefName = 'fix',
        baseRefName = 'main',
        url = 'https://github.com/o/r/pull/12',
        reviewRequests = { { login = 'bob' } },
        labels = { { name = 'bug' } },
      },
      { number = 'x', title = 'bad' },
      { number = -4, title = 'bad' },
      'junk',
    },
    hasNextPage = true,
    nextCursor = 'abc',
  }
  local list, meta = items.build('prs', data)
  eq(#list, 1)
  eq(meta.skipped, 3)
  eq(meta.truncated, true)
  eq(meta.next_cursor, 'abc')
  eq(list[1].text, '#12 Fix thing @alice [draft, CI failing, changes requested]')
  eq(list[1].payload.number, 12)
  eq(list[1].payload.url, 'https://github.com/o/r/pull/12')
  eq(list[1].payload.reviewers, { 'bob' })
  assert(vim.tbl_contains(list[1].preview_lines, 'review requested: bob'))
end

T['payload url: an off-host URL never reaches a payload'] = function()
  local list = items.build('prs', { items = { { number = 1, title = 't', url = 'https://evil.example/o/r/pull/1' } } })
  eq(list[1].payload.url, nil)
  local gh = items.build(
    'prs',
    { items = { { number = 1, title = 't', url = 'https://ghe.x/o/r/pull/1' } } },
    { host = 'ghe.x' }
  )
  eq(gh[1].payload.url, 'https://ghe.x/o/r/pull/1')
end

T['hostile GitHub text is sanitised in every kind (row, preview, payload)'] = function()
  local fixtures = {
    prs = {
      items = {
        {
          number = 1,
          title = HOSTILE,
          author = { login = HOSTILE },
          headRefName = HOSTILE,
          labels = { { name = HOSTILE } },
        },
      },
    },
    queue = {
      groups = {
        {
          label = HOSTILE,
          items = {
            {
              number = 2,
              why = HOSTILE,
              reasons = { { text = HOSTILE } },
              untrusted = { title = HOSTILE },
              author = { login = HOSTILE },
              repo = HOSTILE,
            },
          },
        },
      },
    },
    issues = {
      items = {
        {
          number = 3,
          title = HOSTILE,
          body = HOSTILE,
          author = { login = HOSTILE },
          labels = { { name = HOSTILE } },
          assignees = { { login = HOSTILE } },
        },
      },
    },
    checks = { checks = { { name = HOSTILE, status = 'completed', conclusion = 'failure', appName = HOSTILE } } },
    notifs = {
      notifications = {
        {
          subject = { title = HOSTILE, type = HOSTILE, url = 'https://api.github.com/repos/o/r/pulls/5' },
          repository = { fullName = HOSTILE },
          reason = HOSTILE,
        },
      },
    },
    runs = {
      runs = {
        {
          databaseId = 9,
          name = HOSTILE,
          headBranch = HOSTILE,
          event = HOSTILE,
          status = 'completed',
          conclusion = 'failure',
        },
      },
    },
  }
  for kind, data in pairs(fixtures) do
    local list = items.build(kind, data)
    eq({ kind, #list }, { kind, 1 })
    assert_clean(list[1])
  end
end

T['queue: groups flatten and keep their label; facts from the envelope'] = function()
  local env = {
    schema_version = 1,
    complete = true,
    data = {
      groups = {
        {
          id = 'needs_my_review',
          label = 'Needs my review',
          items = {
            {
              number = 7,
              repo = 'o/r',
              why = 'review requested',
              author = { login = 'zed' },
              untrusted = { title = 'T' },
              url = 'https://github.com/o/r/pull/7',
              reasons = { { text = 'asked' } },
            },
          },
        },
      },
    },
  }
  local list = items.build('queue', env)
  eq(list[1].text, '[Needs my review] #7 T @zed')
  eq(list[1].payload, { kind = 'pr', number = 7, url = 'https://github.com/o/r/pull/7' })
end

T['checks: failed state is flagged; the synthetic incomplete row is dropped'] = function()
  local list = items.build('checks', {
    checks = {
      { name = 'lint', status = 'completed', conclusion = 'success' },
      { name = 'test', status = 'completed', conclusion = 'failure', url = 'https://github.com/o/r/runs/1' },
      { name = 'x', status = 'incomplete' },
    },
  })
  eq(#list, 2)
  eq(list[1].payload.failed, false)
  eq(list[2].payload.failed, true)
  eq(list[2].text, '[failure] test')
end

T['notifs: subject URL becomes a web URL and a number'] = function()
  local list = items.build('notifs', {
    notifications = {
      {
        unread = true,
        reason = 'mention',
        subject = { title = 'T', type = 'PullRequest', url = 'https://api.github.com/repos/o/r/pulls/5' },
        repository = { fullName = 'o/r' },
      },
    },
  })
  eq(list[1].payload, { kind = 'notif', url = 'https://github.com/o/r/pull/5', number = 5 })
  eq(list[1].text, '* o/r T (PullRequest)')
end

T['runs: databaseId is the payload; a bare gh array decodes too'] = function()
  local row = {
    databaseId = 42,
    workflowName = 'CI',
    headBranch = 'main',
    status = 'completed',
    conclusion = 'failure',
    url = 'https://github.com/o/r/actions/runs/42',
  }
  local a = items.build('runs', { runs = { row } })
  local b = items.build('runs', { row })
  eq(a[1].payload, { kind = 'run', run = 42, url = 'https://github.com/o/r/actions/runs/42', failed = true })
  eq(a[1].text, b[1].text)
  eq(#items.build('runs', { { databaseId = 'x' } }), 0)
end

T['issues: a bare gh array (mentioned fallback) decodes'] = function()
  local list =
    items.build('issues', { { number = 4, title = 'I', state = 'OPEN', author = { login = 'a' }, labels = {} } })
  eq(list[1].payload.kind, 'issue')
  eq(list[1].payload.number, 4)
end

return T
