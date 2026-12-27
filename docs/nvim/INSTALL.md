# Install lazyhub in Neovim

The lazyhub plugin lives in the `integrations/nvim` folder of this repository.
Each snippet below puts that folder on the runtime path and calls
`require('lazyhub').setup(opts)`.

Before you start:

1. Neovim 0.10 or newer.
2. The `lazyhub` binary on your PATH: `npm install -g lazyhub`.
3. Optional: the `gh` CLI, signed in with `gh auth login`.

After install, run `:checkhealth lazyhub`. See `:help lazyhub` for every
option and command, or `integrations/nvim/doc/lazyhub.txt` in the repository.

Snippets use `version = '*'` or a release tag. They do not track `main`.

## lazy.nvim

```lua
{
  'saketh-kowtha/lazyhub',
  version = '*',
  cmd = {
    'LazyHub', 'LazyHubPR', 'LazyHubBlame', 'LazyHubDiag', 'LazyHubState',
    'LazyHubReview', 'LazyHubReviewRefresh', 'LazyHubReviewDetach',
  },
  opts = {},
  config = function(plugin, opts)
    vim.opt.rtp:append(plugin.dir .. '/integrations/nvim')
    require('lazyhub').setup(opts)
  end,
}
```

Put the table in any file under `lua/plugins/`, or in the list you pass to
`require('lazy').setup()`.

## LazyVim

Create `lua/plugins/lazyhub.lua` in your config directory:

```lua
return {
  {
    'saketh-kowtha/lazyhub',
    version = '*',
    cmd = {
      'LazyHub', 'LazyHubPR', 'LazyHubBlame', 'LazyHubDiag', 'LazyHubState',
      'LazyHubReview', 'LazyHubReviewRefresh', 'LazyHubReviewDetach',
    },
    opts = {},
    config = function(plugin, opts)
      vim.opt.rtp:append(plugin.dir .. '/integrations/nvim')
      require('lazyhub').setup(opts)
    end,
  },
}
```

The repository also has a LazyExtras file, `integrations/nvim/lazyextras/lazyhub.lua`.
It holds the same spec, plus example key maps.

## AstroNvim

AstroNvim uses lazy.nvim. Create `lua/plugins/lazyhub.lua` in your config
directory with the same file as LazyVim above.

## NvChad

NvChad uses lazy.nvim. Add the same spec to the plugin list in
`lua/plugins/init.lua`, or in a file under `lua/plugins/`:

```lua
return {
  {
    'saketh-kowtha/lazyhub',
    version = '*',
    cmd = {
      'LazyHub', 'LazyHubPR', 'LazyHubBlame', 'LazyHubDiag', 'LazyHubState',
      'LazyHubReview', 'LazyHubReviewRefresh', 'LazyHubReviewDetach',
    },
    opts = {},
    config = function(plugin, opts)
      vim.opt.rtp:append(plugin.dir .. '/integrations/nvim')
      require('lazyhub').setup(opts)
    end,
  },
}
```

## kickstart.nvim

kickstart.nvim uses lazy.nvim. Add the spec to the table passed to
`require('lazy').setup({ ... })` in `init.lua`:

```lua
require('lazy').setup({
  -- other plugins
  {
    'saketh-kowtha/lazyhub',
    version = '*',
    cmd = {
      'LazyHub', 'LazyHubPR', 'LazyHubBlame', 'LazyHubDiag', 'LazyHubState',
      'LazyHubReview', 'LazyHubReviewRefresh', 'LazyHubReviewDetach',
    },
    opts = {},
    config = function(plugin, opts)
      vim.opt.rtp:append(plugin.dir .. '/integrations/nvim')
      require('lazyhub').setup(opts)
    end,
  },
})
```

## packer

```lua
use {
  'saketh-kowtha/lazyhub',
  rtp = 'integrations/nvim',
  tag = '*',
  config = function()
    require('lazyhub').setup({})
  end,
}
```

## vim-plug

In `init.vim` or `init.lua`, add the plugin and then call setup:

```vim
Plug 'saketh-kowtha/lazyhub', { 'rtp': 'integrations/nvim', 'tag': '*' }
```

After `plug#end()`, run:

```vim
lua require('lazyhub').setup({})
```

## mini.deps

Add the plugin with a pinned tag, then append the folder to the runtime path.
Replace `v27.0.0` with the release you want.

```lua
local MiniDeps = require('mini.deps')
MiniDeps.add({ source = 'saketh-kowtha/lazyhub', checkout = 'v27.0.0' })
vim.opt.rtp:append(vim.fn.stdpath('data') .. '/site/pack/deps/start/lazyhub/integrations/nvim')
require('lazyhub').setup({})
```

## Native packages (`pack/*/start`)

Neovim loads `pack/*/start` folders, but the plugin code is under
`integrations/nvim`. Clone a release tag, then append that folder to the
runtime path:

```sh
git clone --depth 1 --branch v27.0.0 https://github.com/saketh-kowtha/lazyhub \
  ~/.config/nvim/pack/lazyhub/start/lazyhub
```

```lua
vim.opt.rtp:append(vim.fn.stdpath('config') .. '/pack/lazyhub/start/lazyhub/integrations/nvim')
require('lazyhub').setup({})
```

To update, fetch and check out the new tag in that clone.

## Symlink (development)

If you work from a local checkout, link the folder into your config:

```sh
ln -s /path/to/lazyhub/integrations/nvim ~/.config/nvim/pack/lazyhub/start/lazyhub-nvim
```

Then call `require('lazyhub').setup({})` in your config.
