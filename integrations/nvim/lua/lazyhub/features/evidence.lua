-- lazyhub.features.evidence — :LazyHubEvidence [pr] and :LazyHubCollisions [pr].
--
-- Evidence: claims checked against the diff and the lines a failing check points at become
-- diagnostics (namespace lazyhub.evidence) in the matching buffers, plus a quickfix list.
-- Collisions: other open PRs that change the same files, narrowed to overlapping hunks of the
-- shared base, as a quickfix list you can jump through.
local M = {}

local ctx = require('lazyhub.features.review_ctx')
local state = require('lazyhub.state')
local diffmap = require('lazyhub.core.diffmap')
local paths = require('lazyhub.core.paths')
local safety = require('lazyhub.core.safety')
local view = require('lazyhub.core.reviewview')

local NS = vim.api.nvim_create_namespace('lazyhub.evidence')

local SEVERITY = {
  ERROR = vim.diagnostic.severity.ERROR,
  WARN = vim.diagnostic.severity.WARN,
  INFO = vim.diagnostic.severity.INFO,
  HINT = vim.diagnostic.severity.HINT,
}
local QF_TYPE = { ERROR = 'E', WARN = 'W', INFO = 'I', HINT = 'N' }

--- Repo-relative path of a loaded buffer, or nil (not a file, outside the repo).
local function buf_rel(buf)
  local name = vim.api.nvim_buf_get_name(buf)
  local root = ctx.repo_root()
  local real = name ~= '' and vim.uv.fs_realpath(name) or nil
  return real and root and safety.rel_under(root, real) or nil
end

local function apply_buf(buf, by_path)
  if not vim.api.nvim_buf_is_loaded(buf) then
    return
  end
  local rel = buf_rel(buf)
  local marks = rel and by_path[rel]
  if not marks then
    return
  end
  local count = vim.api.nvim_buf_line_count(buf)
  local diags = {}
  for _, m in ipairs(marks) do
    diags[#diags + 1] = {
      lnum = math.min(m.line, count) - 1,
      col = 0,
      severity = SEVERITY[m.severity] or vim.diagnostic.severity.INFO,
      message = m.message,
      source = 'lazyhub ' .. m.source,
    }
  end
  vim.diagnostic.set(NS, buf, diags)
end

local function apply_all()
  local cur = state.get('evidence_marks')
  if not cur then
    return
  end
  for _, buf in ipairs(vim.api.nvim_list_bufs()) do
    apply_buf(buf, cur.by_path)
  end
end

local function group_by_path(marks)
  local out = {}
  for _, m in ipairs(marks) do
    out[m.path] = out[m.path] or {}
    table.insert(out[m.path], m)
  end
  return out
end

--- Fetch evidence, claims and why-red for `pr` and show them as marks.
function M.evidence(arg)
  ctx.resolve_pr(arg, function(pr, why)
    if not pr then
      return ctx.say(why, ctx.WARN)
    end
    local kinds = { 'evidence', 'claims', 'why-red' }
    ctx.map_async(kinds, 3, function(kind, done)
      ctx.call(kind, { pr = pr }, function(env, err)
        done({ env = env, err = err })
      end)
    end, function(res)
      if not res[1].env and not res[2].env and not res[3].env then
        return ctx.fail(res[1].err or { code = 'internal', message = '' }, 'evidence')
      end
      local marks = {}
      local function extend(list)
        for _, m in ipairs(list) do
          marks[#marks + 1] = m
        end
      end
      if res[2].env then
        extend(view.claim_marks(res[2].env.data))
      end
      if res[3].env then
        extend(view.whyred_marks(res[3].env.data))
      end
      state.update('evidence_marks', function()
        return { pr = pr, by_path = group_by_path(marks) }
      end)
      apply_all()
      local root = ctx.repo_root()
      local items = {}
      for _, m in ipairs(marks) do
        local abs = root and paths.join_under(root, m.path) or nil
        if abs then
          items[#items + 1] = { filename = abs, lnum = m.line, col = 1, text = m.message, type = QF_TYPE[m.severity] }
        end
      end
      vim.fn.setqflist({}, ' ', { title = ('lazyhub evidence PR #%d'):format(pr), items = items })
      local attention = res[1].env and view.attention_lines(res[1].env.data) or {}
      local head = ('PR #%d: %d marked line%s'):format(pr, #marks, #marks == 1 and '' or 's')
      ctx.say(#attention > 0 and (head .. '. Attention: ' .. table.concat(attention, '; ')) or head)
      if #items > 0 then
        vim.cmd('copen')
      end
    end)
  end)
end

function M.clear()
  state.update('evidence_marks', function()
    return nil
  end)
  vim.diagnostic.reset(NS)
end

--- :LazyHubCollisions [pr]
local MAX_OTHERS, MAX_FILES = 5, 10

function M.collisions(arg)
  ctx.resolve_pr(arg, function(pr, why)
    if not pr then
      return ctx.say(why, ctx.WARN)
    end
    ctx.call('collisions', { pr = pr }, function(env, err)
      if not env then
        return ctx.fail(err or { code = 'internal', message = '' }, 'collisions')
      end
      local pairs_ = view.collision_pairs(env.data, pr)
      if #pairs_ == 0 then
        return ctx.say(('PR #%d does not collide with another open PR'):format(pr))
      end
      local jobs = {}
      for i, p in ipairs(pairs_) do
        if i <= MAX_OTHERS then
          for j, f in ipairs(p.files) do
            if j <= MAX_FILES then
              jobs[#jobs + 1] = { other = p.other, likely = p.likely or f.likely, path = f.path, detail = f.detail }
            end
          end
        end
      end
      local diff = require('lazyhub.features.diff')
      ctx.map_async(jobs, 4, function(job, done)
        diff.load_patch(pr, job.path, function(mine)
          if not mine then
            return done({ job = job, overlaps = {} })
          end
          diff.load_patch(job.other, job.path, function(theirs)
            local overlaps = theirs
                and diffmap.overlaps(diffmap.hunk_ranges(mine.parsed), diffmap.hunk_ranges(theirs.parsed))
              or {}
            done({ job = job, overlaps = overlaps })
          end)
        end)
      end, function(results)
        local root = ctx.repo_root()
        local items = {}
        for _, r in ipairs(results) do
          local job = r.job
          local abs = root and paths.join_under(root, job.path) or nil
          if abs then
            local tag = job.likely and 'likely conflict' or 'same file'
            if #r.overlaps == 0 then
              items[#items + 1] = {
                filename = abs,
                lnum = 1,
                text = ('#%d %s: %s'):format(job.other, tag, job.detail),
                type = job.likely and 'W' or 'I',
              }
            end
            for _, o in ipairs(r.overlaps) do
              items[#items + 1] = {
                filename = abs,
                lnum = safety.clamp_line(o.a.new_start),
                text = ('#%d %s: overlaps base lines %d-%d (their hunk %d-%d) %s'):format(
                  job.other,
                  tag,
                  o.a.old_start,
                  math.max(o.a.old_end, o.a.old_start),
                  o.b.old_start,
                  math.max(o.b.old_end, o.b.old_start),
                  job.detail
                ),
                type = 'W',
              }
            end
          end
        end
        vim.fn.setqflist({}, ' ', { title = ('lazyhub collisions of PR #%d'):format(pr), items = items })
        ctx.say(
          ('PR #%d overlaps %d other PR%s (%d locations)'):format(pr, #pairs_, #pairs_ == 1 and '' or 's', #items)
        )
        if #items > 0 then
          vim.cmd('copen')
          vim.cmd('cfirst')
        end
      end)
    end)
  end)
end

function M.setup()
  vim.api.nvim_create_user_command('LazyHubEvidence', function(o)
    M.evidence(o.args)
  end, { nargs = '?', desc = 'Show claims and failing-check lines as diagnostics and quickfix' })
  vim.api.nvim_create_user_command('LazyHubEvidenceClear', function()
    M.clear()
  end, { desc = 'Clear lazyhub evidence diagnostics' })
  vim.api.nvim_create_user_command('LazyHubCollisions', function(o)
    M.collisions(o.args)
  end, { nargs = '?', desc = 'List hunks that overlap with other open PRs and jump to them' })
  vim.api.nvim_create_autocmd({ 'BufEnter', 'BufReadPost' }, {
    group = vim.api.nvim_create_augroup('lazyhub_evidence', { clear = true }),
    callback = function(ev)
      local cur = state.get('evidence_marks')
      if cur then
        apply_buf(ev.buf, cur.by_path)
      end
    end,
  })
end

return M
