-- lazyhub.features.diff — :LazyHubDiff [pr]. Lists the PR's changed files (pr-files) and
-- opens one as a native two-window `diffthis` built from the server's patch (pr-diff), or
-- through diffview.nvim when it is installed. Existing review threads show as diagnostics.
--
-- Fetch (ipc) -> core.diffmap transform -> render here. No local git is run on hostile input;
-- the only data that reaches vim.cmd is a ref validated by core.safety.valid_ref.
local M = {}

local ctx = require('lazyhub.features.review_ctx')
local state = require('lazyhub.state')
local diffmap = require('lazyhub.core.diffmap')
local paths = require('lazyhub.core.paths')
local safety = require('lazyhub.core.safety')
local sanitize = require('lazyhub.core.sanitize')
local view = require('lazyhub.core.reviewview')

local NS = vim.api.nvim_create_namespace('lazyhub.diff')
local MAX_PAGES = 10

local TYPE_LABEL = { ADDED = 'A', DELETED = 'D', RENAMED = 'R', COPIED = 'C', MODIFIED = 'M', CHANGED = 'T' }

--- Fetch every changed file of `pr` (bounded). cb(files, head_oid | nil, err | nil, partial).
local function fetch_files(pr, cb)
  local all, pages = {}, 0
  local function page(cursor)
    ctx.call('pr-files', { pr = pr, cursor = cursor }, function(data, err)
      if not data then
        return cb(nil, nil, err)
      end
      for _, f in ipairs(type(data.files) == 'table' and data.files or {}) do
        if paths.is_safe_rel(f.path) then
          all[#all + 1] = f
        end
      end
      pages = pages + 1
      if data.hasNextPage and type(data.nextCursor) == 'string' and pages < MAX_PAGES then
        return page(data.nextCursor)
      end
      cb(all, data.headRefOid, nil, data.hasNextPage == true)
    end)
  end
  page(nil)
end

local function label(f)
  return ('[%s] %s  +%d -%d'):format(
    TYPE_LABEL[f.changeType] or '?',
    sanitize.oneline(f.path, 200),
    tonumber(f.additions) or 0,
    tonumber(f.deletions) or 0
  )
end

--- Fetch + parse one file's patch (cached per PR/path). cb(entry | nil, err | nil).
--- entry = { parsed, map, file = { path, oldPath, status, truncated, headSha } }
function M.load_patch(pr, path, cb)
  local hit = ctx.cache_get(pr, path)
  if hit then
    return vim.schedule(function()
      cb(hit)
    end)
  end
  ctx.call('pr-diff', { pr = pr, path = path }, function(data, err)
    if not data then
      return cb(nil, err)
    end
    if type(data.patch) ~= 'string' or data.patch == '' then
      return cb(nil, { code = 'no_patch', message = tostring(data.status) })
    end
    local parsed = diffmap.parse(data.patch)
    local entry = {
      parsed = parsed,
      map = diffmap.sides(parsed),
      file = {
        path = path,
        oldPath = paths.is_safe_rel(data.oldPath) and data.oldPath or nil,
        status = data.status,
        truncated = data.truncated == true,
        headSha = type(data.headSha) == 'string' and data.headSha or nil,
      },
    }
    ctx.cache_put(pr, path, entry)
    cb(entry)
  end)
end

--- Diagnostics for review threads on the right-hand (head) buffer.
local function show_threads(buf, entry, threads)
  local diags = {}
  for _, t in ipairs(threads or {}) do
    local row = diffmap.row_of(entry.map, 'RIGHT', t.line)
    if row then
      diags[#diags + 1] = {
        lnum = row - 1,
        col = 0,
        severity = t.resolved and vim.diagnostic.severity.HINT or vim.diagnostic.severity.INFO,
        message = ('@%s: %s'):format(t.user, t.text),
        source = 'lazyhub',
      }
    end
  end
  vim.diagnostic.set(NS, buf, diags, { virtual_text = true })
end

--- (Re)load the threads of the diff buffers that are still open, e.g. after a live event.
function M.refresh_threads(pr)
  local bufs = state.get('diff_bufs') or {}
  ctx.threads(pr, function(comments)
    if not comments then
      return
    end
    local by_path = view.threads_by_path(comments)
    for buf, info in pairs(bufs) do
      if info.pr == pr and info.side == 'RIGHT' and vim.api.nvim_buf_is_valid(buf) then
        show_threads(buf, info.entry, by_path[info.path])
      end
    end
  end)
end

local function register_buf(buf, info)
  state.update('diff_bufs', function(old)
    local out = {}
    for b, v in pairs(old or {}) do
      if vim.api.nvim_buf_is_valid(b) then
        out[b] = v
      end
    end
    out[buf] = info
    return out
  end)
end

--- The registered diff-buffer info (pr, path, side, entry) for `buf`, or nil.
function M.buf_info(buf)
  return (state.get('diff_bufs') or {})[buf]
end

local function side_buffer(pr, entry, side)
  local s = entry.map[side]
  local file = entry.file
  local name = ('lazyhub://pr/%d/%s/%s'):format(
    pr,
    side == 'LEFT' and 'base' or 'head',
    side == 'LEFT' and (file.oldPath or file.path) or file.path
  )
  -- The server strips terminal escapes already; sanitise again at the render boundary (D3.6).
  local lines = {}
  for i, text in ipairs(s.lines) do
    lines[i] = sanitize.line(text)
  end
  local buf = ctx.scratch(name, lines, nil)
  local ft = vim.filetype.match({ filename = file.path })
  if ft then
    vim.bo[buf].filetype = ft
  end
  register_buf(buf, { pr = pr, path = file.path, side = side, entry = entry })
  return buf
end

local function open_native(pr, entry)
  vim.cmd('tab split')
  local lwin = vim.api.nvim_get_current_win()
  local lbuf = side_buffer(pr, entry, 'LEFT')
  vim.api.nvim_win_set_buf(lwin, lbuf)
  vim.cmd('rightbelow vsplit')
  local rwin = vim.api.nvim_get_current_win()
  local rbuf = side_buffer(pr, entry, 'RIGHT')
  vim.api.nvim_win_set_buf(rwin, rbuf)
  for _, win in ipairs({ lwin, rwin }) do
    vim.api.nvim_win_call(win, function()
      vim.cmd('diffthis')
    end)
  end
  -- Land on the first hunk.
  local first = entry.map.RIGHT.rows
  for r = 1, #first do
    if first[r].kind == 'add' or first[r].kind == 'ctx' then
      pcall(vim.api.nvim_win_set_cursor, rwin, { r, 0 })
      break
    end
  end
  if entry.file.truncated then
    ctx.say('patch was truncated at 256 KiB: the rest of this file is not shown', ctx.WARN)
  end
  pcall(function()
    require('lazyhub.features.comment').decorate(pr)
  end)
  M.refresh_threads(pr)
  -- Live updates while either side is visible; dropped when both are hidden or wiped.
  pcall(function()
    require('lazyhub.features.live').attach(('diff:%d'):format(rbuf), {
      pr = pr,
      bufs = { lbuf, rbuf },
      refresh = function()
        ctx.cache_clear()
        M.refresh_threads(pr)
      end,
    })
  end)
  return rbuf
end

--- Open one file of the PR (native diff, or diffview when installed and not disabled).
function M.open_file(pr, path)
  if not paths.is_safe_rel(path) then
    return ctx.say('refusing an unsafe file path', ctx.WARN)
  end
  local backend = vim.g.lazyhub_diff_backend or 'auto'
  if backend ~= 'native' and pcall(require, 'diffview') then
    ctx.call('evidence', { pr = pr }, function(data)
      local base, head = view.refs_from_evidence(data and data.data)
      local range = data and safety.diffview_range(base, head) or nil
      if range then
        -- Structured command: each element is one argument, no string is parsed.
        local ok, err = pcall(vim.cmd, { cmd = 'DiffviewOpen', args = { range, '--', path } })
        if ok then
          return
        end
        ctx.say('diffview failed, using the native diff: ' .. tostring(err), ctx.WARN)
      end
      M.open_native_file(pr, path)
    end)
    return
  end
  M.open_native_file(pr, path)
end

function M.open_native_file(pr, path)
  M.load_patch(pr, path, function(entry, err)
    if not entry then
      if err and err.code == 'no_patch' then
        return ctx.say(
          ('no patch for %s (%s): binary, too large or unchanged'):format(path, tostring(err.message)),
          ctx.WARN
        )
      end
      return ctx.fail(err or { code = 'internal', message = '' }, 'diff')
    end
    open_native(pr, entry)
  end)
end

local function to_qf(files, root)
  local items = {}
  for _, f in ipairs(files) do
    local abs = root and paths.join_under(root, f.path) or nil
    items[#items + 1] = { filename = abs, text = label(f), valid = abs ~= nil and 1 or 0 }
  end
  return items
end

--- :LazyHubDiff [pr]  (bang: quickfix list instead of a chooser)
function M.diff(arg, bang)
  ctx.resolve_pr(arg, function(pr, why)
    if not pr then
      return ctx.say(why, ctx.WARN)
    end
    fetch_files(pr, function(files, _, err, partial)
      if not files then
        return ctx.fail(err or { code = 'internal', message = '' }, 'listing files')
      end
      if #files == 0 then
        return ctx.say(('PR #%d has no changed files'):format(pr))
      end
      if partial then
        ctx.say(('showing the first %d changed files'):format(#files), ctx.WARN)
      end
      if bang then
        vim.fn.setqflist(
          {},
          ' ',
          { title = ('lazyhub PR #%d files'):format(pr), items = to_qf(files, ctx.repo_root()) }
        )
        return vim.cmd('copen')
      end
      local rows = {}
      for _, f in ipairs(files) do
        local text = label(f)
        rows[#rows + 1] = { text = text, ordinal = text, payload = f }
      end
      require('lazyhub.adapters.picker').pick({
        title = ('PR #%d changed files'):format(pr),
        items = rows,
        preview = function(it)
          return { it.text }
        end,
        actions = {
          default = function(it)
            M.open_file(pr, it.payload.path)
          end,
        },
      })
    end)
  end)
end

function M.setup()
  vim.api.nvim_create_user_command('LazyHubDiff', function(o)
    M.diff(o.args, o.bang)
  end, { nargs = '?', bang = true, desc = 'List the PR changed files and open one as a diff' })
end

return M
