-- lazyhub.review — inline PR review overlay: review comments as virtual text on the lines
-- they annotate. Migrated onto ipc + core (P7): data comes from the app over IPC only (no gh
-- fallback), every comment is sanitised in core.reviewview, state lives in state.lua (key
-- `review`), and live updates ride features.live instead of User autocmd hooks.
--
-- Commands (registered by init.lua): :LazyHubReview, :LazyHubReviewRefresh, :LazyHubReviewDetach
-- <Plug> mappings: (lazyhub-review-reply|resolve|next|prev)
-- Namespace: lazyhub.review. Never auto-attaches; only re-renders a PR that was attached.
local M = {}

local ctx = require('lazyhub.features.review_ctx')
local state = require('lazyhub.state')
local safety = require('lazyhub.core.safety')
local view = require('lazyhub.core.reviewview')

local NS = vim.api.nvim_create_namespace('lazyhub.review')
local INFO, WARN = vim.log.levels.INFO, vim.log.levels.WARN

local function get()
  return state.get('review') or { active_pr = nil, comments = {}, marks = {} }
end

local function set(patch)
  state.update('review', function(old)
    return vim.tbl_extend('force', old or { active_pr = nil, comments = {}, marks = {} }, patch)
  end)
end

local function win_width()
  local ok, w = pcall(vim.api.nvim_win_get_width, 0)
  return ok and w > 0 and math.min(w, 200) or 80
end

local function virt(thread, width)
  local hl = thread.resolved and 'LazyhubReviewResolved' or 'LazyhubReviewComment'
  local text = ('▎ @%s: %s'):format(thread.user, thread.text)
  local max = math.max(10, width - 4)
  if vim.fn.strchars(text) > max then
    text = vim.fn.strcharpart(text, 0, max - 1) .. '…'
  end
  return { { text, hl } }
end

--- Repo-relative path of a loaded buffer, or nil.
local function buf_rel(buf)
  local name = vim.api.nvim_buf_get_name(buf)
  local root = ctx.repo_root()
  local real = name ~= '' and vim.uv.fs_realpath(name) or nil
  return real and root and safety.rel_under(root, real) or nil
end

local function clear_buf(buf)
  if vim.api.nvim_buf_is_valid(buf) then
    vim.api.nvim_buf_clear_namespace(buf, NS, 0, -1)
  end
end

--- Place one extmark per commented line; `groups` is remembered for reply/resolve/navigation.
local function render_buf(buf, threads)
  clear_buf(buf)
  local by_line, order = {}, {}
  for _, t in ipairs(threads) do
    if not by_line[t.line] then
      by_line[t.line] = {}
      order[#order + 1] = t.line
    end
    table.insert(by_line[t.line], t)
  end
  local count = vim.api.nvim_buf_line_count(buf)
  local width = win_width()
  local marks = {}
  for _, line in ipairs(order) do
    local group = by_line[line]
    local extra = {}
    for i = 2, #group do
      extra[#extra + 1] = virt(group[i], width)
    end
    local ok, id = pcall(vim.api.nvim_buf_set_extmark, buf, NS, math.min(line, count) - 1, 0, {
      virt_text = virt(group[1], width),
      virt_text_pos = 'eol',
      virt_lines = #extra > 0 and extra or nil,
      sign_text = '▎',
      sign_hl_group = 'LazyhubReviewSign',
      hl_mode = 'combine',
    })
    if ok then
      marks[id] = group
    end
  end
  set({ marks = vim.tbl_extend('force', get().marks, { [buf] = marks }) })
end

local function render_all()
  local review = get()
  local by_path = view.threads_by_path(review.comments)
  for _, buf in ipairs(vim.api.nvim_list_bufs()) do
    if vim.api.nvim_buf_is_loaded(buf) then
      local rel = buf_rel(buf)
      if rel and by_path[rel] then
        render_buf(buf, by_path[rel])
      end
    end
  end
end

local function clear_all()
  for buf in pairs(get().marks) do
    clear_buf(buf)
  end
  set({ marks = {} })
end

local function load(pr, done)
  ctx.threads(pr, function(comments, err)
    if not comments then
      return ctx.fail(err or { code = 'internal', message = '' }, 'loading review comments')
    end
    set({ comments = comments })
    clear_all()
    render_all()
    done(#comments)
  end)
end

-- ─── Public API ──────────────────────────────────────────────────────────────

--- One-time setup: highlight links, <Plug> mappings, BufEnter re-render. Idempotent.
function M.setup()
  if state.get('review_ready') then
    return
  end
  state.update('review_ready', function()
    return true
  end)
  vim.api.nvim_set_hl(0, 'LazyhubReviewComment', { link = 'Comment', default = true })
  vim.api.nvim_set_hl(0, 'LazyhubReviewSign', { link = 'DiagnosticSignInfo', default = true })
  vim.api.nvim_set_hl(0, 'LazyhubReviewAuthor', { link = 'DiagnosticInfo', default = true })
  vim.api.nvim_set_hl(0, 'LazyhubReviewResolved', { link = 'NonText', default = true })
  local maps = {
    { '<Plug>(lazyhub-review-reply)', M.reply, 'Reply to review thread under cursor' },
    { '<Plug>(lazyhub-review-resolve)', M.resolve, 'Resolve review thread under cursor' },
    { '<Plug>(lazyhub-review-next)', M.next_comment, 'Jump to next review comment' },
    { '<Plug>(lazyhub-review-prev)', M.prev_comment, 'Jump to previous review comment' },
  }
  for _, m in ipairs(maps) do
    vim.keymap.set('n', m[1], m[2], { desc = m[3] })
  end
  vim.api.nvim_create_autocmd('BufEnter', {
    group = vim.api.nvim_create_augroup('lazyhub.review', { clear = true }),
    callback = function(ev)
      local review = get()
      if not review.active_pr or (review.marks[ev.buf] and next(review.marks[ev.buf])) then
        return
      end
      local rel = buf_rel(ev.buf)
      local threads = rel and view.threads_by_path(review.comments)[rel]
      if threads then
        render_buf(ev.buf, threads)
      end
    end,
  })
end

--- :LazyHubReview — fetch and render the review comments of the current PR.
function M.attach()
  M.setup()
  ctx.resolve_pr('', function(pr, why)
    if not pr then
      return ctx.say(why or 'no PR found for current branch', WARN)
    end
    set({ active_pr = pr })
    ctx.say(('loading review comments for PR #%d...'):format(pr))
    load(pr, function(n)
      ctx.say(('review overlay attached (%d comment%s)'):format(n, n == 1 and '' or 's'))
      pcall(function()
        require('lazyhub.features.live').attach('review', { pr = pr, refresh = M.refresh_quiet })
      end)
    end)
  end)
end

function M.detach()
  clear_all()
  set({ active_pr = nil, comments = {} })
  pcall(function()
    require('lazyhub.features.live').detach('review')
  end)
  ctx.say('review overlay detached')
end

--- Re-fetch and re-render without a notification (live updates).
function M.refresh_quiet()
  local pr = get().active_pr
  if pr then
    load(pr, function() end)
  end
end

function M.refresh()
  local pr = get().active_pr
  if not pr then
    return M.attach()
  end
  load(pr, function()
    ctx.say('review overlay refreshed')
  end)
end

-- ─── Cursor helpers ──────────────────────────────────────────────────────────

--- The comment group on the cursor line of the current buffer, or nil.
local function group_at_cursor()
  local buf = vim.api.nvim_get_current_buf()
  local row = vim.api.nvim_win_get_cursor(0)[1] - 1
  for id, group in pairs(get().marks[buf] or {}) do
    local pos = vim.api.nvim_buf_get_extmark_by_id(buf, NS, id, {})
    if pos and pos[1] == row then
      return group
    end
  end
  return nil
end

local function mark_resolved(thread_id)
  local comments = {}
  for _, c in ipairs(get().comments) do
    comments[#comments + 1] = (c.threadId == thread_id) and vim.tbl_extend('force', c, { resolved = true }) or c
  end
  set({ comments = comments })
  render_all()
end

function M.reply()
  local group = group_at_cursor()
  local thread = group and group[1]
  if not thread or not thread.threadId then
    return ctx.say('no review comment at cursor')
  end
  ctx.edit_text(('reply to @%s'):format(thread.user), { '' }, function(lines)
    local body = vim.trim(require('lazyhub.core.draft').clean(table.concat(lines, '\n')))
    if body == '' then
      return
    end
    ctx.call('reply-thread', { threadId = thread.threadId, body = body }, function(_, err)
      if err then
        return ctx.fail(err, 'reply')
      end
      ctx.say('reply posted')
      M.refresh_quiet()
    end, { raw = true })
  end)
end

function M.resolve()
  local group = group_at_cursor()
  local thread = group and group[1]
  if not thread or not thread.threadId then
    return ctx.say('no review comment at cursor')
  end
  if thread.resolved then
    return ctx.say('thread is already resolved')
  end
  require('lazyhub.adapters.input').select(
    { 'Yes', 'No' },
    { prompt = ('Resolve thread by @%s?'):format(thread.user) },
    function(choice)
      if choice ~= 'Yes' then
        return
      end
      ctx.call('resolve-thread', { threadId = thread.threadId, prNumber = get().active_pr }, function(_, err)
        if err then
          return ctx.fail(err, 'resolve')
        end
        mark_resolved(thread.threadId)
        ctx.say('thread resolved')
      end, { raw = true })
    end
  )
end

-- ─── Navigation ──────────────────────────────────────────────────────────────

local function sorted_rows(buf)
  local rows = {}
  for id in pairs(get().marks[buf] or {}) do
    local pos = vim.api.nvim_buf_get_extmark_by_id(buf, NS, id, {})
    if pos and pos[1] then
      rows[#rows + 1] = pos[1]
    end
  end
  table.sort(rows)
  return rows
end

--- Jump to the next (dir = 1) or previous (dir = -1) comment line, wrapping.
local function jump(dir)
  local buf = vim.api.nvim_get_current_buf()
  local rows = sorted_rows(buf)
  if #rows == 0 then
    return ctx.say('no review comments in this buffer', INFO)
  end
  local cur = vim.api.nvim_win_get_cursor(0)[1] - 1
  local target
  if dir > 0 then
    for _, r in ipairs(rows) do
      if r > cur then
        target = r
        break
      end
    end
    target = target or rows[1]
  else
    for i = #rows, 1, -1 do
      if rows[i] < cur then
        target = rows[i]
        break
      end
    end
    target = target or rows[#rows]
  end
  vim.api.nvim_win_set_cursor(0, { target + 1, 0 })
end

function M.next_comment()
  jump(1)
end

function M.prev_comment()
  jump(-1)
end

return M
