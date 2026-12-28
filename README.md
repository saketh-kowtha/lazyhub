# lazyhub

**Your GitHub pull request review queue, in the terminal and Neovim.**

lazyhub is a keyboard-driven view of the pull requests that need you. It reads through the [`gh` CLI](https://github.com/cli/cli) you already use, and it writes to GitHub only when you press a write key yourself.

![lazyhub demo: review queue, evidence, why CI is red, and back to the queue](docs/demo/out/tour.gif)

## Install

Requires Node.js 20 or later and `gh`, signed in with `gh auth login`. lazyhub never asks you for a token.

```sh
npm install -g lazyhub                  # npm
brew install saketh-kowtha/tap/lazyhub  # Homebrew
npx lazyhub                             # try it without installing
```

## Quick start

```sh
npm install -g lazyhub        # or: brew install saketh-kowtha/tap/lazyhub
gh auth login                 # once, if gh is not signed in yet
cd path/to/a-github-repo
lazyhub                       # press g q for the review queue, ? for the keys
```

## Documentation

Full docs are at [lazyhub.dev](https://lazyhub.dev):

- [Install](https://lazyhub.dev/docs/install.html)
- [Quickstart](https://lazyhub.dev/docs/quickstart.html)
- [Keybindings](https://lazyhub.dev/docs/keybindings.html)
- [Configuration](https://lazyhub.dev/docs/configuration.html)
- [Neovim](https://lazyhub.dev/docs/editors.html)
- [AI and MCP](https://lazyhub.dev/docs/ai.html)
- [Security](https://lazyhub.dev/docs/security.html)

Settings live in `~/.config/lazyhub/lazyhub.toml`. For example, to start on the review queue instead of Focus:

```toml
[app]
default_pane = "queue"   # the default is "focus"
```

## Neovim

The plugin lives in `integrations/nvim`. With lazy.nvim:

```lua
{
  'saketh-kowtha/lazyhub',
  version = '*',
  opts = {},
  -- init runs at startup, so :checkhealth lazyhub and :help lazyhub work before the plugin loads.
  init = function(plugin)
    vim.opt.rtp:append(plugin.dir .. '/integrations/nvim')
  end,
  config = function(_, opts)
    require('lazyhub').setup(opts)
  end,
}
```

Other plugin managers and every command are on the [Neovim page](https://lazyhub.dev/docs/editors.html). Run `:checkhealth lazyhub` after install.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup and checks. Release notes are in [CHANGELOG.md](CHANGELOG.md).

## License

MIT © [Saketh Kowtha](https://github.com/saketh-kowtha). lazyhub is an independent open-source project, not affiliated with GitHub, Inc.
