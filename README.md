<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/saketh-kowtha/lazyhub/main/assets/brand/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/saketh-kowtha/lazyhub/main/assets/brand/logo-light.svg">
    <img alt="lazyhub" src="https://raw.githubusercontent.com/saketh-kowtha/lazyhub/main/assets/brand/logo-light.svg" height="48">
  </picture>
</h1>

> This is `saketh-kowtha/lazyhub`, installed with `npm i -g lazyhub`. It is not the unrelated Go project `ryo-ma/lazyhub`.

**Know which PRs need you, and why CI is red, in one keypress.**

![lazyhub demo: the review queue says why each PR needs you, and one key shows why CI is red](docs/demo/out/hook.gif)

Try it in 5 seconds:

```sh
npx lazyhub --repo cli/cli
```

[![CI](https://github.com/saketh-kowtha/lazyhub/actions/workflows/ci.yml/badge.svg)](https://github.com/saketh-kowtha/lazyhub/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/lazyhub?color=3fb950&label=npm)](https://www.npmjs.com/package/lazyhub)
[![Node.js ≥20](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

lazyhub is in its **Review Alpha** stage: the read-only review journey is the focus, and keys, views and config may still change between releases. See the [changelog](CHANGELOG.md).

lazyhub is a keyboard-driven view of the pull requests that need you. It reads through the [`gh` CLI](https://github.com/cli/cli) you already use, and it writes to GitHub only when you press a write key yourself.

The review queue and PR header [estimate review time](https://lazyhub.dev/docs/review.html#estimate) locally from changed lines and files. Generated output and lockfiles are counted separately.

In the [diff](https://lazyhub.dev/docs/review.html#diff), use `]e` and `[e` to jump between CI annotations. The file tree shows a count for each affected file.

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
- [How lazyhub compares with tuicr, hunk, lumen, gh-dash, gh and lazygit](https://lazyhub.dev/docs/compare.html)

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
