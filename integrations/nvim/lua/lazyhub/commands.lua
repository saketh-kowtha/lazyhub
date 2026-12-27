-- lazyhub.commands — IMPERATIVE SHELL. Handlers for :LazyHub, :LazyHubPR, :LazyHubBlame,
-- :LazyHubDiag and :LazyHubState. Loaded lazily by init.lua; no state of its own.
--
-- Every external process is an argv list (cli.exec / vim.system); GitHub-sourced text is
-- sanitised before it reaches diagnostics or notifications; ids are validated as positive
-- integers before they are used in an argument.
local M = {}

local cli = require('lazyhub.cli')
local ipc = require('lazyhub.ipc')
local state = require('lazyhub.state')
local config = require('lazyhub.core.config')
local paths = require('lazyhub.core.paths')
local sanitize = require('lazyhub.core.sanitize')

local WARN, INFO = vim.log.levels.WARN, vim.log.levels.INFO

local function cfg()
  return state.get('config') or config.merge()
end

local function say(msg, level)
  vim.notify('[lazyhub] ' .. sanitize.oneline(msg, 300), level or INFO)
end

local function pos_int(n)
  return type(n) == 'number' and n == math.floor(n) and n > 0 and n < 2 ^ 31
end

local function valid_repo(r)
  return type(r) == 'string' and #r < 200 and r:match('^[%w%-%._]+/[%w%-%._]+$') ~= nil
end

local function open_float(argv)
  require('lazyhub.float')._config = cfg()
  return require('lazyhub.float').open_float(argv)
end

--- Open lazyhub in a floating terminal (argv list; env through env(1)).
function M.open(opts)
  opts = opts or {}
  local env = {}
  if opts.repo and valid_repo(opts.repo) then
    env.GHUI_REPO = opts.repo
  end
  if pos_int(opts.pr) then
    env.GHUI_PR = tostring(opts.pr)
    env.GHUI_VIEW = 'diff'
  end
  local argv, reason = cli.argv({}, env)
  if not argv then
    say(
      reason == 'npx_unpinned' and 'npx fallback needs opts.npx_version'
        or 'lazyhub binary not found: npm install -g lazyhub (see :checkhealth lazyhub)',
      WARN
    )
    return
  end
  return open_float(argv)
end

local function git_out(args, cwd, cb)
  cli.exec(vim.list_extend({ 'git' }, args), { cwd = cwd, timeout = 5000 }, function(res)
    cb(res and res.code == 0 and (res.stdout:gsub('%s+$', '')) or nil)
  end)
end

--- Smart open: jump to the PR for the current branch.
function M.open_pr()
  git_out({ 'rev-parse', '--abbrev-ref', 'HEAD' }, vim.uv.cwd(), function(branch)
    if not branch or branch == '' or branch == 'HEAD' then
      return say('not in a git repo or detached HEAD', WARN)
    end
    ipc.request({ type = 'pr-for-branch', branch = branch }, function(resp)
      local pr = resp and resp.prNumber
      if pos_int(pr) then
        return ipc.request({ type = 'navigate', view = 'diff', prNumber = pr }, function()
          M.open()
        end)
      end
      -- No app running (or no PR through IPC): ask gh directly.
      cli.exec({ 'gh', 'pr', 'list', '--head', branch, '--json', 'number', '--limit', '1' }, nil, function(res)
        local ok, parsed = pcall(vim.json.decode, res and res.code == 0 and res.stdout or '')
        local n = ok and type(parsed) == 'table' and parsed[1] and parsed[1].number
        if pos_int(n) then
          return M.open({ pr = n })
        end
        say('No open PR for branch `' .. branch .. '`')
        M.open()
      end)
    end)
  end)
end

--- Open the PR that introduced the line under the cursor.
function M.blame_pr()
  local file = vim.api.nvim_buf_get_name(0)
  if file == '' then
    return say('buffer has no file', WARN)
  end
  local line = vim.api.nvim_win_get_cursor(0)[1]
  local range = ('%d,%d'):format(line, line)
  git_out({ 'blame', '-L', range, '--porcelain', '--', file }, vim.fs.dirname(file), function(out)
    local sha = out and out:match('^(%x+)')
    if not sha or #sha < 7 or #sha > 64 or sha:match('^0+$') then
      return say('could not determine commit for this line', WARN)
    end
    cli.exec({ 'gh', 'pr', 'list', '--search', sha, '--json', 'number', '--jq', '.[0].number' }, nil, function(res)
      local n = tonumber(res and res.code == 0 and res.stdout:match('%d+') or nil)
      if pos_int(n) then
        return ipc.request({ type = 'navigate', prNumber = n }, function()
          M.open()
        end)
      end
      say('no PR found for commit ' .. sha:sub(1, 8))
      M.open()
    end)
  end)
end

local function apply_diagnostics(comments)
  local ns = vim.api.nvim_create_namespace('lazyhub')
  vim.diagnostic.reset(ns)
  local sev = vim.diagnostic.severity[cfg().diagnostics_severity] or vim.diagnostic.severity.INFO
  local by_file = {}
  for _, c in ipairs(comments) do
    if type(c) == 'table' and paths.is_safe_rel(c.path) and pos_int(c.line) then
      by_file[c.path] = by_file[c.path] or {}
      table.insert(by_file[c.path], c)
    end
  end
  for _, bufnr in ipairs(vim.api.nvim_list_bufs()) do
    if vim.api.nvim_buf_is_loaded(bufnr) then
      local bufpath = vim.api.nvim_buf_get_name(bufnr)
      for file_path, file_comments in pairs(by_file) do
        if bufpath:sub(-#file_path - 1) == '/' .. file_path then
          local diags = {}
          for _, c in ipairs(file_comments) do
            diags[#diags + 1] = {
              lnum = c.line - 1,
              col = 0,
              severity = sev,
              message = ('[%s] %s'):format(sanitize.oneline(c.user, 40), sanitize.line(c.body)),
              source = 'lazyhub',
            }
          end
          vim.diagnostic.set(ns, bufnr, diags)
        end
      end
    end
  end
  say(('loaded %d review comment%s as diagnostics'):format(#comments, #comments == 1 and '' or 's'))
end

--- Load PR review comments as diagnostics (needs the running app for the PR number).
function M.load_diagnostics()
  ipc.request({ type = 'state' }, function(resp)
    local s = resp and resp.state
    if not s or not pos_int(s.prNumber) then
      return say('no PR open in lazyhub')
    end
    local function fetch(repo)
      if not valid_repo(repo) then
        return say('could not determine the repository', WARN)
      end
      local endpoint = ('repos/%s/pulls/%d/comments'):format(repo, s.prNumber)
      cli.exec(
        {
          'gh',
          'api',
          endpoint,
          '--jq',
          '[.[] | {path: .path, line: .line, body: .body, user: .user.login}]',
        },
        nil,
        function(res)
          if not res or res.code ~= 0 then
            return say('could not fetch review comments', WARN)
          end
          local ok, comments = pcall(vim.json.decode, res.stdout)
          if ok and type(comments) == 'table' then
            apply_diagnostics(comments)
          end
        end
      )
    end
    if valid_repo(s.repo) then
      return fetch(s.repo)
    end
    cli.exec({ 'gh', 'repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner' }, nil, function(res)
      fetch(res and res.code == 0 and (res.stdout:gsub('%s+$', '')) or nil)
    end)
  end)
end

--- Show the running app's state.
function M.show_state()
  ipc.request({ type = 'state' }, function(resp, err)
    if not resp or not resp.state then
      local why = err and err.code == 'incompatible' and err.message or 'not running or IPC unavailable'
      return say(why, WARN)
    end
    local s = resp.state
    local lines = {
      ('repo:  %s'):format(sanitize.oneline(s.repo or '-', 100)),
      ('pane:  %s'):format(sanitize.oneline(s.pane or '-', 40)),
      ('view:  %s'):format(sanitize.oneline(s.view or '-', 40)),
    }
    if pos_int(s.prNumber) then
      lines[#lines + 1] = ('PR:    #%d'):format(s.prNumber)
    end
    if pos_int(s.issueNumber) then
      lines[#lines + 1] = ('issue: #%d'):format(s.issueNumber)
    end
    vim.notify(table.concat(lines, '\n'), INFO, { title = 'lazyhub state' })
  end)
end

return M
