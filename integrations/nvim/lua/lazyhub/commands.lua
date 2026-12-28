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
  require('lazyhub.adapters.notify').notify(msg, level or INFO)
end

local function pos_int(n)
  return type(n) == 'number' and n == math.floor(n) and n > 0 and n < 2 ^ 31
end

local function valid_repo(r)
  return type(r) == 'string' and #r < 200 and r:match('^[%w%-%._]+/[%w%-%._]+$') ~= nil
end

local function open_float(argv, cwd)
  require('lazyhub.float')._config = cfg()
  return require('lazyhub.float').open_float(argv, cwd)
end

--- Open lazyhub in a floating terminal (argv list; env through env(1)). opts.cwd picks the repository;
--- opts.pr deep-links a fresh instance to that PR (a running one is moved there over IPC instead).
function M.open(opts)
  opts = opts or {}
  local env = {}
  if opts.repo and valid_repo(opts.repo) then
    env.GHUI_REPO = opts.repo
  end
  if pos_int(opts.pr) then
    env.GHUI_PR = tostring(opts.pr)
    env.GHUI_VIEW = opts.view == 'diff' and 'diff' or 'detail'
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
  return open_float(argv, opts.cwd)
end

local function git_out(args, cwd, cb)
  cli.exec(vim.list_extend({ 'git' }, args), { cwd = cwd, timeout = 5000 }, function(res)
    cb(res and res.code == 0 and (res.stdout:gsub('%s+$', '')) or nil)
  end)
end

--- The git repository root containing `dir`: cb(root | nil).
local function repo_root(dir, cb)
  git_out({ 'rev-parse', '--show-toplevel' }, dir, function(root)
    cb(root ~= '' and root or nil)
  end)
end

--- A buffer that is a real file: the current one, else the window used before it (a terminal, a file
--- tree or a dashboard has no file). -> path, cursor line | nil.
local function file_buffer()
  local function file_of(buf)
    if not vim.api.nvim_buf_is_valid(buf) or vim.bo[buf].buftype ~= '' then
      return nil
    end
    local name = vim.api.nvim_buf_get_name(buf)
    return name ~= '' and name or nil
  end
  local name = file_of(vim.api.nvim_get_current_buf())
  if name then
    return name, vim.api.nvim_win_get_cursor(0)[1]
  end
  local prev = vim.fn.win_getid(vim.fn.winnr('#'))
  if prev ~= 0 and vim.api.nvim_win_is_valid(prev) then
    name = file_of(vim.api.nvim_win_get_buf(prev))
    if name then
      return name, vim.api.nvim_win_get_cursor(prev)[1]
    end
  end
  return nil
end

--- Where the current work lives: the directory of the current file, else the working directory.
local function current_dir()
  local file = file_buffer()
  return file and vim.fs.dirname(file) or vim.uv.cwd()
end

--- Open lazyhub for `root`, on PR `pr` when given: a running app for that repository is moved to the
--- PR over IPC; a fresh one starts on it.
local function open_at(root, pr)
  if not pos_int(pr) then
    return M.open({ cwd = root })
  end
  ipc.request({ type = 'navigate', view = 'detail', prNumber = pr }, function()
    M.open({ cwd = root, pr = pr })
  end)
end

local function valid_sha(sha)
  return type(sha) == 'string' and #sha >= 7 and #sha <= 64 and sha:match('^%x+$') ~= nil and not sha:match('^0+$')
end

--- The PR that brought commit `sha` into the repository at `root` (merged or open, squash merges
--- included): cb(number | nil). gh fills {owner}/{repo} from the repository in `root`.
local function pr_for_commit(sha, root, cb)
  cli.exec({
    'gh',
    'api',
    ('repos/{owner}/{repo}/commits/%s/pulls'):format(sha),
    '--jq',
    '.[0].number // empty',
  }, { cwd = root, timeout = 15000 }, function(res)
    cb(tonumber(res and res.code == 0 and res.stdout:match('%d+') or nil))
  end)
end

--- Open the PR that last changed `file` (line `line` when given), in the file's repository.
local function open_for_file(file, line)
  local dir = vim.fs.dirname(file)
  repo_root(dir, function(root)
    if not root then
      return say('not in a git repository: ' .. sanitize.oneline(file, 200), WARN)
    end
    local args = line and { 'blame', '-L', ('%d,%d'):format(line, line), '--porcelain', '--', file }
      or { 'log', '-1', '--format=%H', '--', file }
    git_out(args, root, function(out)
      local sha = out and out:match('^(%x+)')
      if not valid_sha(sha) then
        say(
          line and 'could not determine the commit for this line (not committed yet?)'
            or 'no commit found for this file',
          WARN
        )
        return open_at(root)
      end
      pr_for_commit(sha, root, function(n)
        if pos_int(n) then
          return open_at(root, n)
        end
        say('no PR found for commit ' .. sha:sub(1, 8))
        open_at(root)
      end)
    end)
  end)
end

--- :LazyHub [path] [line]: the repository of the current file, a directory's repository, or the PR
--- that last changed a file or one of its lines.
function M.open_target(fargs)
  local t, err = require('lazyhub.core.target').parse(fargs)
  if not t then
    return say(err, WARN)
  end
  if not t.path then
    return repo_root(current_dir(), function(root)
      M.open({ cwd = root or vim.uv.cwd() })
    end)
  end
  local path = vim.fn.fnamemodify(vim.fn.expand(t.path), ':p')
  local stat = vim.uv.fs_stat(path)
  local action, why = require('lazyhub.core.target').action(t, stat and stat.type)
  if not action then
    return say(why .. ': ' .. sanitize.oneline(t.path, 200), WARN)
  end
  if action == 'repo' then
    return repo_root(path, function(root)
      if not root then
        return say('not in a git repository: ' .. sanitize.oneline(t.path, 200), WARN)
      end
      M.open({ cwd = root })
    end)
  end
  open_for_file(path, t.line)
end

--- Smart open: jump to the PR for the current branch of the current file's repository.
function M.open_pr()
  repo_root(current_dir(), function(root)
    if not root then
      return say('not in a git repository', WARN)
    end
    git_out({ 'rev-parse', '--abbrev-ref', 'HEAD' }, root, function(branch)
      if not branch or branch == '' or branch == 'HEAD' then
        return say('detached HEAD: no branch to find a PR for', WARN)
      end
      ipc.request({ type = 'pr-for-branch', branch = branch }, function(resp)
        local pr = resp and resp.prNumber
        if pos_int(pr) then
          return open_at(root, pr)
        end
        -- No app running (or no PR through IPC): ask gh directly.
        cli.exec(
          { 'gh', 'pr', 'list', '--head', branch, '--json', 'number', '--limit', '1' },
          { cwd = root },
          function(res)
            local ok, parsed = pcall(vim.json.decode, res and res.code == 0 and res.stdout or '')
            local n = ok and type(parsed) == 'table' and parsed[1] and parsed[1].number
            if pos_int(n) then
              return open_at(root, n)
            end
            say('No open PR for branch `' .. sanitize.oneline(branch, 100) .. '`')
            open_at(root)
          end
        )
      end)
    end)
  end)
end

--- Open the PR that introduced the line under the cursor (merged or open).
function M.blame_pr()
  local file, line = file_buffer()
  if not file then
    return say('no file to blame: open a file first', WARN)
  end
  open_for_file(file, line)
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

--- Load PR review comments as diagnostics: PR `arg`, else the PR open in the app, else the PR of
--- the current branch.
function M.load_diagnostics(arg)
  local explicit = type(arg) == 'string' and arg ~= '' and tonumber(arg:match('^#?(%d+)$')) or nil
  if type(arg) == 'string' and arg ~= '' and not pos_int(explicit) then
    return say('usage: :LazyHubDiag [pr number]', WARN)
  end
  local function fetch(pr, root)
    cli.exec({
      'gh',
      'api',
      ('repos/{owner}/{repo}/pulls/%d/comments?per_page=100'):format(pr),
      '--jq',
      '[.[] | {path: .path, line: .line, body: .body, user: .user.login}]',
    }, { cwd = root }, function(res)
      if not res or res.code ~= 0 then
        return say('could not fetch review comments for PR #' .. pr, WARN)
      end
      local ok, comments = pcall(vim.json.decode, res.stdout)
      if ok and type(comments) == 'table' then
        apply_diagnostics(comments)
      end
    end)
  end
  repo_root(current_dir(), function(root)
    if not root then
      return say('not in a git repository', WARN)
    end
    if pos_int(explicit) then
      return fetch(explicit, root)
    end
    ipc.request({ type = 'state' }, function(resp)
      local s = resp and resp.state
      if s and pos_int(s.prNumber) then
        return fetch(s.prNumber, root)
      end
      require('lazyhub.features.common').resolve_pr(nil, function(n)
        if pos_int(n) then
          fetch(n, root)
        end
      end)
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
    require('lazyhub.adapters.notify').notify(table.concat(lines, ' | '), INFO)
  end)
end

return M
