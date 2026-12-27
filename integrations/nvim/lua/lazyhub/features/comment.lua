-- lazyhub.features.comment — review comments from the buffer: :LazyHubComment, :LazyHubDraft,
-- :LazyHubSubmit. The pending review is a client-side draft (core.draft, D2) persisted at
-- stdpath('state')/lazyhub/drafts/<host>_<owner>_<repo>_<pr>.json (mode 0600) and sent as ONE
-- `review-submit` call after a single confirmation. The server's allow_writes gate is
-- authoritative; the confirmation here is UX only (D3.1).
local M = {}

local ctx = require('lazyhub.features.review_ctx')
local state = require('lazyhub.state')
local draft = require('lazyhub.core.draft')
local diffmap = require('lazyhub.core.diffmap')
local safety = require('lazyhub.core.safety')
local sanitize = require('lazyhub.core.sanitize')

local NS = vim.api.nvim_create_namespace('lazyhub.draft')
local MAX_DRAFT_BYTES = 4 * 1024 * 1024

-- ─── Persistence (the only filesystem I/O of this feature) ──────────────────

local function drafts_dir()
  return vim.fs.joinpath(vim.fn.stdpath('state'), 'lazyhub', 'drafts')
end

--- Absolute path of the draft file for `pr`, or nil, err. cb(path | nil, err).
local function draft_file(pr, cb)
  ctx.repo_info(function(repo)
    if not repo then
      return cb(nil, 'no lazyhub instance is running for this repository')
    end
    local name, err = draft.filename(repo.host, repo.owner, repo.name, pr)
    if not name then
      return cb(nil, 'cannot name the draft file (' .. tostring(err) .. ')')
    end
    cb(vim.fs.joinpath(drafts_dir(), name), nil, repo)
  end)
end

local function read_file(path)
  local st = vim.uv.fs_lstat(path)
  if not st then
    return nil
  end
  if st.type ~= 'file' or st.size > MAX_DRAFT_BYTES then
    return nil, 'unsafe draft file'
  end
  local fd = vim.uv.fs_open(path, 'r', 384)
  if not fd then
    return nil
  end
  local data = vim.uv.fs_read(fd, st.size, 0)
  vim.uv.fs_close(fd)
  return data
end

local function write_file(path, text)
  vim.fn.mkdir(vim.fs.dirname(path), 'p', tonumber('700', 8))
  local tmp = path .. '.tmp'
  local fd, err = vim.uv.fs_open(tmp, 'w', tonumber('600', 8))
  if not fd then
    return false, err
  end
  vim.uv.fs_write(fd, text, 0)
  vim.uv.fs_close(fd)
  vim.uv.fs_chmod(tmp, tonumber('600', 8))
  local ok, rerr = vim.uv.fs_rename(tmp, path)
  return ok and true or false, rerr
end

--- Load the draft of `pr` (state cache first, then disk). cb(draft, file | nil, err | nil).
function M.load(pr, cb)
  local cur = state.get('draft')
  if cur and cur.pr == pr then
    return cb(cur.draft, cur.file)
  end
  draft_file(pr, function(file, err)
    if not file then
      return cb(nil, nil, err)
    end
    local racing = state.get('draft')
    if racing and racing.pr == pr then
      return cb(racing.draft, racing.file) -- another caller finished loading first
    end
    local d = draft.new(pr)
    local text = read_file(file)
    if text then
      local loaded, derr = draft.decode(text, pr)
      if loaded then
        d = loaded
      else
        ctx.say('ignoring an unreadable draft file (' .. tostring(derr) .. ')', ctx.WARN)
      end
    end
    state.update('draft', function()
      return { pr = pr, draft = d, file = file }
    end)
    cb(d, file)
  end)
end

local function store(pr, d, file)
  state.update('draft', function()
    return { pr = pr, draft = d, file = file }
  end)
  local ok, err = write_file(file, draft.encode(d))
  if not ok then
    ctx.say('could not save the draft: ' .. sanitize.oneline(tostring(err), 100), ctx.ERROR)
  end
  M.decorate(pr)
  return ok
end

local function discard(pr, file)
  state.update('draft', function()
    return { pr = pr, draft = draft.new(pr), file = file }
  end)
  pcall(vim.uv.fs_unlink, file)
  M.decorate(pr)
end

-- ─── Marks in the diff buffers ───────────────────────────────────────────────

--- Draw the draft's comments as virtual text in this PR's open diff buffers.
function M.decorate(pr)
  local cur = state.get('draft')
  for buf, info in pairs(state.get('diff_bufs') or {}) do
    if info.pr == pr and vim.api.nvim_buf_is_valid(buf) then
      vim.api.nvim_buf_clear_namespace(buf, NS, 0, -1)
      if cur and cur.pr == pr then
        for _, c in ipairs(cur.draft.comments) do
          if c.path == info.path and c.side == info.side then
            local row = diffmap.row_of(info.entry.map, info.side, c.line)
            if row then
              vim.api.nvim_buf_set_extmark(buf, NS, row - 1, 0, {
                virt_text = { { '  [draft] ' .. sanitize.oneline(c.body, 80), 'DiagnosticVirtualTextHint' } },
                virt_text_pos = 'eol',
              })
            end
          end
        end
      end
    end
  end
end

-- ─── :LazyHubComment ─────────────────────────────────────────────────────────

--- First and last mapped file line among buffer rows r1..r2 (filler and gap rows have none).
local function edge_lines(map, side, r1, r2)
  local first, last
  for r = r1, r2 do
    local n = diffmap.line_of(map, side, r)
    if n then
      first = first or n
      last = n
    end
  end
  return first, last
end

--- Work out what the cursor/selection anchors to. cb(anchor | nil, message | nil).
--- anchor = { pr, path, side, start_line, line, texts (selected lines) }
local function anchor_here(r1, r2, cb)
  local buf = vim.api.nvim_get_current_buf()
  local info = require('lazyhub.features.diff').buf_info(buf)
  local texts = vim.api.nvim_buf_get_lines(buf, r1 - 1, r2, false)
  if info then
    -- Only rows that carry a file line belong in a suggestion (not filler or gap rows).
    local mapped = {}
    for i, text in ipairs(texts) do
      if diffmap.line_of(info.entry.map, info.side, r1 + i - 1) then
        mapped[#mapped + 1] = text
      end
    end
    texts = mapped
    local first, last = edge_lines(info.entry.map, info.side, r1, r2)
    if not first then
      return cb(nil, 'no commentable line here (the cursor is on a filler or gap row)')
    end
    local ok, why = diffmap.range_valid(info.entry.map, info.side, first ~= last and first or nil, last)
    if not ok then
      return cb(nil, 'cannot comment here: ' .. tostring(why))
    end
    return cb({
      pr = info.pr,
      path = info.path,
      side = info.side,
      start_line = first ~= last and first or nil,
      line = last,
      texts = texts,
      head_sha = info.entry.file.headSha,
    })
  end
  -- A normal file buffer: the repo-relative path, RIGHT side, checked against the PR's patch.
  ctx.resolve_pr('', function(pr, why)
    if not pr then
      return cb(nil, why)
    end
    local name = vim.api.nvim_buf_get_name(buf)
    local real = name ~= '' and vim.uv.fs_realpath(name) or nil
    local root = ctx.repo_root()
    local rel = real and root and safety.rel_under(root, real) or nil
    if not rel then
      return cb(nil, 'this buffer is not a file of the lazyhub repository (or open a :LazyHubDiff buffer)')
    end
    require('lazyhub.features.diff').load_patch(pr, rel, function(entry, err)
      if not entry then
        return cb(
          nil,
          err and err.code == 'no_patch' and 'this file has no patch in the PR' or 'could not load the PR patch'
        )
      end
      local start_line = r1 ~= r2 and r1 or nil
      local ok, reason = diffmap.range_valid(entry.map, 'RIGHT', start_line, r2)
      if not ok then
        return cb(nil, 'line ' .. r2 .. ' is not part of the PR diff (' .. tostring(reason) .. ')')
      end
      cb({
        pr = pr,
        path = rel,
        side = 'RIGHT',
        start_line = start_line,
        line = r2,
        texts = texts,
        head_sha = entry.file.headSha,
      })
    end)
  end)
end

local function initial_text(anchor, suggestion)
  if not suggestion then
    return { '' }
  end
  local out = { '```suggestion' }
  for _, l in ipairs(anchor.texts) do
    out[#out + 1] = (draft.clean(l):gsub('\n', ' '))
  end
  out[#out + 1] = '```'
  return out
end

--- Add a comment at the cursor (r1 == r2) or over a range. `suggestion` wraps the lines in a block.
function M.comment(r1, r2, suggestion)
  if r1 > r2 then
    r1, r2 = r2, r1
  end
  anchor_here(r1, r2, function(anchor, why)
    if not anchor then
      return ctx.say(why, ctx.WARN)
    end
    if suggestion and anchor.side ~= 'RIGHT' then
      return ctx.say('a suggestion applies to the new (head) side only', ctx.WARN)
    end
    M.load(anchor.pr, function(d, file, err)
      if not d then
        return ctx.say(err or 'no draft available', ctx.WARN)
      end
      local where = anchor.start_line and ('%s:%d-%d'):format(anchor.path, anchor.start_line, anchor.line)
        or ('%s:%d'):format(anchor.path, anchor.line)
      ctx.edit_text('comment ' .. where, initial_text(anchor, suggestion), function(lines)
        -- Build on the freshest draft: it may have been edited while the float was open.
        local fresh = state.get('draft')
        local base = fresh and fresh.pr == anchor.pr and fresh.draft or d
        local nd, aerr = draft.add_comment(base, {
          path = anchor.path,
          line = anchor.line,
          side = anchor.side,
          start_line = anchor.start_line,
          body = table.concat(lines, '\n'),
        })
        if not nd then
          return ctx.say(
            aerr == 'empty_comment' and 'empty comment discarded' or ('comment rejected (' .. tostring(aerr) .. ')'),
            ctx.WARN
          )
        end
        nd = draft.set_head_sha(nd, anchor.head_sha)
        if store(anchor.pr, nd, file) then
          ctx.say(('comment added to the draft (%d pending)'):format(#nd.comments))
        end
      end)
    end)
  end)
end

-- ─── :LazyHubDraft ───────────────────────────────────────────────────────────

local function open_draft_buffer(pr, d, file)
  local buf = vim.api.nvim_create_buf(false, true)
  vim.bo[buf].buftype = 'acwrite'
  vim.bo[buf].bufhidden = 'wipe'
  vim.bo[buf].swapfile = false
  vim.bo[buf].modeline = false
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, draft.render(d))
  pcall(vim.api.nvim_buf_set_name, buf, ('lazyhub://draft/%d'):format(pr))
  vim.bo[buf].filetype = 'markdown'
  vim.bo[buf].modified = false
  vim.cmd('botright split')
  vim.api.nvim_win_set_buf(0, buf)
  vim.api.nvim_create_autocmd('BufWriteCmd', {
    buffer = buf,
    callback = function()
      local cur = state.get('draft')
      local base = cur and cur.pr == pr and cur.draft or d
      local nd, err = draft.parse(base, vim.api.nvim_buf_get_lines(buf, 0, -1, false))
      if not nd then
        return ctx.say('draft not saved (' .. tostring(err) .. ')', ctx.WARN)
      end
      if store(pr, nd, file) then
        vim.bo[buf].modified = false
        ctx.say('draft saved')
      end
    end,
  })
end

function M.show_draft(arg)
  ctx.resolve_pr(arg, function(pr, why)
    if not pr then
      return ctx.say(why, ctx.WARN)
    end
    M.load(pr, function(d, file, err)
      if not d then
        return ctx.say(err or 'no draft available', ctx.WARN)
      end
      open_draft_buffer(pr, d, file)
    end)
  end)
end

-- ─── :LazyHubSubmit ──────────────────────────────────────────────────────────

local EVENT_WORDS = { approve = 'approve', request = 'request changes on', comment = 'comment on' }

function M.submit(word)
  local event = draft.event_from_word(word)
  if not event then
    return ctx.say('usage: :LazyHubSubmit approve|request|comment', ctx.WARN)
  end
  ctx.resolve_pr('', function(pr, why)
    if not pr then
      return ctx.say(why, ctx.WARN)
    end
    M.load(pr, function(d, file, lerr)
      if not d then
        return ctx.say(lerr or 'no draft available', ctx.WARN)
      end
      local with_event = draft.set_event(d, event)
      local payload, perr = draft.to_submit_payload(with_event)
      if not payload then
        local msg = perr == 'empty_review'
            and 'nothing to submit: add a comment or a body first (:LazyHubComment, :LazyHubDraft)'
          or ('draft is not valid (' .. tostring(perr) .. ')')
        return ctx.say(msg, ctx.WARN)
      end
      if
        not require('lazyhub.core.protocol').write_allowed(
          require('lazyhub.ipc').status().write_methods,
          'review-submit'
        )
      then
        return ctx.fail({ code = 'writes_disabled', message = '' }, 'submit')
      end
      ctx.repo_info(function(repo)
        local sum = draft.summary(with_event)
        local prompt = ('%s %s#%d: %d comment%s in %d file%s%s?'):format(
          EVENT_WORDS[word:lower()],
          repo and (repo.owner .. '/' .. repo.name) or 'this repository',
          pr,
          sum.comments,
          sum.comments == 1 and '' or 's',
          sum.files,
          sum.files == 1 and '' or 's',
          sum.body_chars > 0 and (', body of ' .. sum.body_chars .. ' characters') or ''
        )
        require('lazyhub.adapters.input').select({ 'Submit', 'Cancel' }, { prompt = prompt }, function(choice)
          if choice ~= 'Submit' then
            return ctx.say('submit cancelled')
          end
          ctx.call('review-submit', payload, function(data, err)
            if not data then
              return ctx.fail(err or { code = 'internal', message = '' }, 'submit')
            end
            discard(pr, file)
            ctx.say(
              ('review submitted (%s, %d comment%s)'):format(event, sum.comments, sum.comments == 1 and '' or 's')
            )
            local ok, live = pcall(require, 'lazyhub.features.live')
            if ok and live.refresh_now then
              live.refresh_now(pr)
            end
          end)
        end)
      end)
    end)
  end)
end

function M.discard_draft(arg)
  ctx.resolve_pr(arg, function(pr, why)
    if not pr then
      return ctx.say(why, ctx.WARN)
    end
    M.load(pr, function(d, file)
      if not d or #d.comments == 0 and d.body == '' then
        return ctx.say('the draft is already empty')
      end
      require('lazyhub.adapters.input').select(
        { 'Discard', 'Keep' },
        { prompt = ('discard the draft of PR #%d (%d comments)?'):format(pr, #d.comments) },
        function(c)
          if c == 'Discard' then
            discard(pr, file)
            ctx.say('draft discarded')
          end
        end
      )
    end)
  end)
end

function M.setup()
  vim.api.nvim_create_user_command('LazyHubComment', function(o)
    local suggestion = o.args == 'suggestion'
    if o.args ~= '' and not suggestion then
      return ctx.say('usage: :LazyHubComment [suggestion]', ctx.WARN)
    end
    local r1, r2
    if o.range == 0 then
      r1 = vim.api.nvim_win_get_cursor(0)[1]
      r2 = r1
    else
      r1, r2 = o.line1, o.line2
    end
    M.comment(r1, r2, suggestion)
  end, {
    nargs = '?',
    range = true,
    desc = 'Add a review comment (or a suggestion) to the pending draft',
    complete = function()
      return { 'suggestion' }
    end,
  })
  vim.api.nvim_create_user_command('LazyHubDraft', function(o)
    M.show_draft(o.args)
  end, { nargs = '?', desc = 'Show and edit the pending review draft' })
  vim.api.nvim_create_user_command('LazyHubDraftDiscard', function(o)
    M.discard_draft(o.args)
  end, { nargs = '?', desc = 'Discard the pending review draft' })
  vim.api.nvim_create_user_command('LazyHubSubmit', function(o)
    M.submit(o.args)
  end, {
    nargs = 1,
    desc = 'Submit the draft as one review: approve|request|comment',
    complete = function()
      return { 'approve', 'request', 'comment' }
    end,
  })
end

return M
