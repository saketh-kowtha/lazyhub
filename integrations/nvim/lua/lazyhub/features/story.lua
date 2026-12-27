-- lazyhub.features.story — :LazyHubStory [pr]: the PR diff as an ordered walkthrough in a
-- read-only markdown scratch buffer. <CR> on a file line opens that file's diff.
local M = {}

local ctx = require('lazyhub.features.review_ctx')
local view = require('lazyhub.core.reviewview')

function M.story(arg)
  ctx.resolve_pr(arg, function(pr, why)
    if not pr then
      return ctx.say(why, ctx.WARN)
    end
    ctx.call('story', { pr = pr }, function(env, err)
      if not env then
        return ctx.fail(err or { code = 'internal', message = '' }, 'story')
      end
      -- `env` is the CLI envelope; the walkthrough is its `data`.
      local lines, row_paths = view.story_lines(env.data, pr)
      -- scratch() turns modelines off before any text goes in (D3.6).
      local buf = ctx.scratch(('lazyhub://story/%d'):format(pr), lines, 'markdown')
      vim.cmd('botright vsplit')
      vim.api.nvim_win_set_buf(0, buf)
      vim.keymap.set('n', '<CR>', function()
        local path = row_paths[vim.api.nvim_win_get_cursor(0)[1]]
        if path then
          require('lazyhub.features.diff').open_file(pr, path)
        end
      end, { buffer = buf, silent = true, desc = 'lazyhub: open the diff of this file' })
      vim.keymap.set('n', 'q', '<Cmd>close<CR>', { buffer = buf, silent = true, desc = 'lazyhub: close' })
    end)
  end)
end

function M.setup()
  vim.api.nvim_create_user_command('LazyHubStory', function(o)
    M.story(o.args)
  end, { nargs = '?', desc = 'Walk through the PR diff as an ordered story' })
end

return M
