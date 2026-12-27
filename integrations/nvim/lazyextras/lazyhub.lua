--[[
  lazyhub LazyExtras module
  =========================
  Works as a plain lazy.nvim spec today (copy it into any lua/plugins/*.lua), and is the
  file that will be submitted upstream to LazyVim as
    lua/lazyvim/plugins/extras/tool/lazyhub.lua

  Install:
    a) LazyVim: drop this file at ~/.config/nvim/lua/plugins/extras/tool/lazyhub.lua
       (or paste it into lua/plugins/lazyhub.lua).
    b) Any lazy.nvim config: paste the spec below into your plugin list.

  The plugin lives in a subdirectory of the monorepo. lazy.nvim has no `subdir` key, so the
  spec appends integrations/nvim to the runtimepath in `config` and calls setup() itself;
  setup() registers every command, keymap and autocmd (lazy.nvim only sources plugin/ from
  the repo root, so plugin/lazyhub.lua is not relied on). `version = "*"` pins to release
  tags (vX.Y.Z equals the npm version) instead of tracking main.

  Requires Neovim 0.10+ and the `lazyhub` binary (npm install -g lazyhub).
  Check the setup with :checkhealth lazyhub.

  Source repo: https://github.com/saketh-kowtha/lazyhub
--]]

return {
  {
    'saketh-kowtha/lazyhub',
    version = '*',

    cmd = {
      'LazyHub',
      'LazyHubPR',
      'LazyHubBlame',
      'LazyHubDiag',
      'LazyHubState',
      'LazyHubReview',
      'LazyHubReviewRefresh',
      'LazyHubReviewDetach',
    },

    keys = {
      -- which-key group: lazyhub
      { '<leader>gh', group = 'lazyhub' },

      { '<leader>gho', '<cmd>LazyHub<cr>', desc = 'Open lazyhub' },
      { '<leader>ghp', '<cmd>LazyHubPR<cr>', desc = 'Open PR for current branch' },
      { '<leader>ghb', '<cmd>LazyHubBlame<cr>', desc = 'Open PR for line under cursor' },
      { '<leader>ghd', '<cmd>LazyHubDiag<cr>', desc = 'Load PR review comments as diagnostics' },
      { '<leader>ghs', '<cmd>LazyHubState<cr>', desc = 'Show lazyhub IPC state' },

      -- which-key group: review
      { '<leader>gr', group = 'review' },

      { '<leader>grr', '<cmd>LazyHubReview<cr>', desc = 'Attach review overlay' },
      { '<leader>grR', '<Plug>(lazyhub-review-reply)', desc = 'Reply to thread under cursor' },
      { '<leader>grx', '<Plug>(lazyhub-review-resolve)', desc = 'Resolve thread under cursor' },

      -- navigation
      { ']r', '<Plug>(lazyhub-review-next)', desc = 'Next review comment' },
      { '[r', '<Plug>(lazyhub-review-prev)', desc = 'Previous review comment' },
    },

    -- Passed to require('lazyhub').setup(opts). Every key is optional; see :help lazyhub.
    opts = {
      width = 0.9,
      height = 0.9,
      border = 'rounded',
      close_key = '<C-q>',
      statusline = true, -- start the statusline poller (expose the component to lualine below)
    },

    config = function(plugin, opts)
      -- The Neovim plugin is in a monorepo subdirectory: put it on the runtimepath.
      vim.opt.rtp:append(plugin.dir .. '/integrations/nvim')
      require('lazyhub').setup(opts)
    end,
  },

  -- lualine integration (optional). Adds the PR status to section b when lualine is present.
  --
  -- {
  --   'nvim-lualine/lualine.nvim',
  --   optional = true,
  --   opts = function(_, opts)
  --     opts.sections = opts.sections or {}
  --     opts.sections.lualine_b = opts.sections.lualine_b or {}
  --     table.insert(opts.sections.lualine_b, {
  --       function() return require('lazyhub.statusline').component() end,
  --       cond = function() return require('lazyhub.statusline').component() ~= '' end,
  --     })
  --     return opts
  --   end,
  -- },
}
