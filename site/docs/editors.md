# Editors

lazyhub has a Neovim plugin, a small shim for Vim 8.2 and Vim 9, and a VS Code extension. They open lazyhub from the editor, load review comments and run review actions from a buffer. You can also open files from lazyhub in your own editor.

## Requirements

- Neovim 0.10 or newer. This is the minimum; older versions are not supported.
- The `lazyhub` binary on your PATH: `npm install -g lazyhub`.
- Optional: the `gh` CLI, signed in with `gh auth login`.

After install, run `:checkhealth lazyhub`. See [Health](#health) below.

## Install the Neovim plugin

The plugin lives in the `integrations/nvim` folder of the repository. Each snippet puts that folder on the runtime path and calls `require('lazyhub').setup(opts)`. Snippets use `version = '*'` or a release tag. They do not track `main`.

The lazy.nvim spec uses `init` to append the folder to the runtime path at startup. That way `:checkhealth lazyhub` and `:help lazyhub` work before the plugin loads.

### lazy.nvim

```
{
  'saketh-kowtha/lazyhub',
  version = '*',
  cmd = {
    'LazyHub', 'LazyHubPR', 'LazyHubBlame', 'LazyHubDiag', 'LazyHubState',
    'LazyHubReview', 'LazyHubReviewRefresh', 'LazyHubReviewDetach',
    'LazyHubPRs', 'LazyHubQueue', 'LazyHubIssues', 'LazyHubChecks',
    'LazyHubNotifs', 'LazyHubReviewers', 'LazyHubRuns', 'LazyHubQf',
    'LazyHubDiff', 'LazyHubComment', 'LazyHubDraft', 'LazyHubDraftDiscard',
    'LazyHubSubmit', 'LazyHubEvidence', 'LazyHubEvidenceClear',
    'LazyHubStory', 'LazyHubCollisions',
  },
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

Put the table in any file under `lua/plugins/`, or in the list you pass to `require('lazy').setup()`.

### LazyVim

Create `lua/plugins/lazyhub.lua` in your config directory:

```
return {
  {
    'saketh-kowtha/lazyhub',
    version = '*',
    cmd = {
      'LazyHub', 'LazyHubPR', 'LazyHubBlame', 'LazyHubDiag', 'LazyHubState',
      'LazyHubReview', 'LazyHubReviewRefresh', 'LazyHubReviewDetach',
      'LazyHubPRs', 'LazyHubQueue', 'LazyHubIssues', 'LazyHubChecks',
      'LazyHubNotifs', 'LazyHubReviewers', 'LazyHubRuns', 'LazyHubQf',
      'LazyHubDiff', 'LazyHubComment', 'LazyHubDraft', 'LazyHubDraftDiscard',
      'LazyHubSubmit', 'LazyHubEvidence', 'LazyHubEvidenceClear',
      'LazyHubStory', 'LazyHubCollisions',
    },
    opts = {},
    -- init runs at startup, so :checkhealth lazyhub and :help lazyhub work before the plugin loads.
    init = function(plugin)
      vim.opt.rtp:append(plugin.dir .. '/integrations/nvim')
    end,
    config = function(_, opts)
      require('lazyhub').setup(opts)
    end,
  },
}
```

The repository also has a LazyExtras file, `integrations/nvim/lazyextras/lazyhub.lua`. It holds the same spec, plus example key maps.

### AstroNvim

AstroNvim uses lazy.nvim. Create `lua/plugins/lazyhub.lua` in your config directory with the same file as LazyVim above.

### NvChad

NvChad uses lazy.nvim. Add the same spec to the plugin list in `lua/plugins/init.lua`, or in a file under `lua/plugins/`:

```
return {
  {
    'saketh-kowtha/lazyhub',
    version = '*',
    cmd = {
      'LazyHub', 'LazyHubPR', 'LazyHubBlame', 'LazyHubDiag', 'LazyHubState',
      'LazyHubReview', 'LazyHubReviewRefresh', 'LazyHubReviewDetach',
      'LazyHubPRs', 'LazyHubQueue', 'LazyHubIssues', 'LazyHubChecks',
      'LazyHubNotifs', 'LazyHubReviewers', 'LazyHubRuns', 'LazyHubQf',
      'LazyHubDiff', 'LazyHubComment', 'LazyHubDraft', 'LazyHubDraftDiscard',
      'LazyHubSubmit', 'LazyHubEvidence', 'LazyHubEvidenceClear',
      'LazyHubStory', 'LazyHubCollisions',
    },
    opts = {},
    -- init runs at startup, so :checkhealth lazyhub and :help lazyhub work before the plugin loads.
    init = function(plugin)
      vim.opt.rtp:append(plugin.dir .. '/integrations/nvim')
    end,
    config = function(_, opts)
      require('lazyhub').setup(opts)
    end,
  },
}
```

### kickstart.nvim

kickstart.nvim uses lazy.nvim. Add the spec to the table passed to `require('lazy').setup({ ... })` in `init.lua`:

```
require('lazy').setup({
  -- other plugins
  {
    'saketh-kowtha/lazyhub',
    version = '*',
    cmd = {
      'LazyHub', 'LazyHubPR', 'LazyHubBlame', 'LazyHubDiag', 'LazyHubState',
      'LazyHubReview', 'LazyHubReviewRefresh', 'LazyHubReviewDetach',
      'LazyHubPRs', 'LazyHubQueue', 'LazyHubIssues', 'LazyHubChecks',
      'LazyHubNotifs', 'LazyHubReviewers', 'LazyHubRuns', 'LazyHubQf',
      'LazyHubDiff', 'LazyHubComment', 'LazyHubDraft', 'LazyHubDraftDiscard',
      'LazyHubSubmit', 'LazyHubEvidence', 'LazyHubEvidenceClear',
      'LazyHubStory', 'LazyHubCollisions',
    },
    opts = {},
    -- init runs at startup, so :checkhealth lazyhub and :help lazyhub work before the plugin loads.
    init = function(plugin)
      vim.opt.rtp:append(plugin.dir .. '/integrations/nvim')
    end,
    config = function(_, opts)
      require('lazyhub').setup(opts)
    end,
  },
})
```

### packer

```
use {
  'saketh-kowtha/lazyhub',
  rtp = 'integrations/nvim',
  tag = '*',
  config = function()
    require('lazyhub').setup({})
  end,
}
```

### vim-plug

In `init.vim` or `init.lua`, add the plugin and then call setup:

```
Plug 'saketh-kowtha/lazyhub', { 'rtp': 'integrations/nvim', 'tag': '*' }
```

After `plug#end()`, run:

```
lua require('lazyhub').setup({})
```

### mini.deps

Add the plugin with a pinned tag, then append the folder to the runtime path. Replace `v27.0.0` with the release you want.

```
local MiniDeps = require('mini.deps')
MiniDeps.add({ source = 'saketh-kowtha/lazyhub', checkout = 'v27.0.0' })
vim.opt.rtp:append(vim.fn.stdpath('data') .. '/site/pack/deps/start/lazyhub/integrations/nvim')
require('lazyhub').setup({})
```

### Native packages

Neovim loads `pack/*/start` folders, but the plugin code is under `integrations/nvim`. Clone a release tag, then append that folder to the runtime path:

```
git clone --depth 1 --branch v27.0.0 https://github.com/saketh-kowtha/lazyhub \
  ~/.config/nvim/pack/lazyhub/start/lazyhub
```

```
vim.opt.rtp:append(vim.fn.stdpath('config') .. '/pack/lazyhub/start/lazyhub/integrations/nvim')
require('lazyhub').setup({})
```

To update, fetch and check out the new tag in that clone.

### Symlink (development)

If you work from a local checkout, link the folder into your config:

```
ln -s /path/to/lazyhub/integrations/nvim ~/.config/nvim/pack/lazyhub/start/lazyhub-nvim
```

Then call `require('lazyhub').setup({})` in your config.

## Commands

Every command is also listed in `:help lazyhub-commands`.

| Command | What it does |
| --- | --- |
| `:LazyHub [path] [line]`, `:LazyHubPR`, `:LazyHubBlame` | Open lazyhub for the current file's repository, a directory's repository (`:LazyHub .`), or the PR that last changed a file or line (`:LazyHub src/app.js 42`); on the branch PR; or on the PR of the line under the cursor. |
| `:LazyHubDiag [pr]`, `:LazyHubState` | Review comments as diagnostics (a PR, else the one open in lazyhub, else the branch PR); show the app state. |
| `:LazyHubReview`, `:LazyHubReviewRefresh`, `:LazyHubReviewDetach` | Inline review overlay: attach, load again, remove. |
| `:LazyHubPRs [open\|mine\|review]`, `:LazyHubQueue`, `:LazyHubIssues [assigned\|mentioned\|created]`, `:LazyHubChecks`, `:LazyHubNotifs`, `:LazyHubRuns` | Pickers (snacks, telescope, fzf-lua or `vim.ui.select`). |
| `:LazyHubReviewers` | Request reviewers (a write). |
| `:LazyHubQf {checks\|why-red\|claims\|comments} [pr]` | Fill the quickfix list. |
| `:LazyHubDiff[!] [pr]` | Pick a changed file and open it as a diff (`!` fills quickfix). |
| `:LazyHubComment [suggestion]`, `:LazyHubDraft`, `:LazyHubDraftDiscard`, `:LazyHubSubmit approve\|request\|comment` | Review from a buffer: draft comments, then submit them as one review (a write). |
| `:LazyHubEvidence`, `:LazyHubEvidenceClear`, `:LazyHubStory`, `:LazyHubCollisions` | Evidence marks, the PR story, and collisions with other open PRs. |

`:LazyHubComment` adds a comment (or a suggestion) at the cursor line, or over a range, to the pending draft. The draft is saved on disk until you submit it or discard it with `:LazyHubDraftDiscard`. If the pull request head moved since the draft was started, the app refuses the submit with the `stale` error. Discard the draft or add your comments again.

Replying to or resolving threads, submitting a review, requesting reviewers, re-running failed jobs and marking notifications read are writes. The app refuses them unless `[ipc].allow_writes = true`. See [The writes gate](#writes).

## Setup options

`require('lazyhub').setup({opts})` checks the options, stores them, and registers the commands and keymaps. Calling it more than once replaces the stored options. An invalid option raises an error that names the bad key, and unknown keys are errors too.

Setup is optional. The commands work with the defaults if you never call `setup()`.

| Option | Default | What it does |
| --- | --- | --- |
| `width` | `0.9` | Width of the floating window. From 0 to 1 is a fraction of the screen; a larger value is a number of columns. |
| `height` | `0.9` | Height of the floating window. Same rules as `width`. |
| `border` | `'rounded'` | Border style: `none`, `single`, `double`, `rounded`, `solid` or `shadow`. |
| `close_key` | `'<C-q>'` | Key that closes the floating window. |
| `cmd` | `nil` | The `lazyhub` command as a list of strings, for example `{ '/opt/bin/lazyhub' }`. A plain string is an error. The first entry is resolved with `exepath`. |
| `allow_npx` | `false` | When true, and `lazyhub` is not on the path, run `npx --yes lazyhub@<version>`. Off by default; it runs a pinned version only. |
| `npx_version` | `nil` | Exact version for the npx fallback, for example `27.0.0`. When nil, the plugin uses its own version. |
| `socket` | `nil` | Path to the lazyhub IPC socket. When nil, the plugin finds the socket itself. The `LAZYHUB_SOCKET` environment variable overrides this option. |
| `request_timeout_ms` | `10000` | Time in milliseconds before an IPC request fails. Minimum is 100. |
| `gh_host` | `'github.com'` | GitHub host name. Browser links are opened only when they start with `https://<gh_host>/`. |
| `auto_diagnostics` | `false` | When true, load review comments as diagnostics on every `BufEnter`. |
| `diagnostics_severity` | `'INFO'` | Severity of the review diagnostics: `ERROR`, `WARN`, `INFO` or `HINT`. |
| `statusline` | `false` | When true, start the statusline poller. The component is `require('lazyhub.statusline').component()`. |
| `debug` | `false` | When true, log IPC frames at DEBUG level with `vim.notify`. The `auth` field is redacted. |
| `picker` | `'auto'` | Picker backend: `auto`, `snacks`, `telescope`, `fzf_lua` or `select`. `auto` uses the first installed of snacks, telescope and fzf-lua, then `vim.ui.select`. `vim.g.lazyhub_picker` is read when this is `auto`. A named backend that is not installed falls back the same way. |
| `terminal` | `'auto'` | Terminal backend for the floating window: `auto`, `snacks`, `toggleterm` or `float`. `auto` uses snacks, then toggleterm, then the built-in float. |
| `keymaps` | `{}` | Maps an action name to a key. The default is empty, so no keys are set. Set an action to `false` to skip it. |
| `features` | `{}` | Maps a feature name to `false` to turn it off, for example `features = { review = false }`. |

```
require('lazyhub').setup({
  border = 'single',
  keymaps = {
    open = '<leader>gho',
    pr = '<leader>ghp',
    review = '<leader>grr',
  },
})
```

## Keymaps

The plugin sets no keys by default. Map actions in `opts.keymaps`, or take the suggested set with `keymaps = require('lazyhub').default_keymaps`. The suggested keys all sit under `<leader>gh`. Each action runs the command of the same name.

| Action | Command | Suggested key |
| --- | --- | --- |
| `open` | `:LazyHub` | `<leader>gho` |
| `pr` | `:LazyHubPR` | `<leader>ghp` |
| `blame` | `:LazyHubBlame` | `<leader>ghb` |
| `diag` | `:LazyHubDiag` | `<leader>ghd` |
| `state` | `:LazyHubState` | `<leader>ghs` |
| `review` | `:LazyHubReview` | `<leader>ghr` |
| `prs` | `:LazyHubPRs` | `<leader>ghP` |
| `queue` | `:LazyHubQueue` | `<leader>ghq` |
| `issues` | `:LazyHubIssues` | `<leader>ghi` |
| `checks` | `:LazyHubChecks` | `<leader>ghc` |
| `notifs` | `:LazyHubNotifs` | `<leader>ghn` |
| `runs` | `:LazyHubRuns` | `<leader>ghR` |
| `qf` | `:LazyHubQf` | `<leader>ghf` |
| `diff` | `:LazyHubDiff` | `<leader>ghD` |
| `comment` | `:LazyHubComment` | `<leader>ghC` |
| `draft` | `:LazyHubDraft` | `<leader>ghT` |
| `submit` | `:LazyHubSubmit` | `<leader>ghS` |
| `evidence` | `:LazyHubEvidence` | `<leader>ghe` |
| `story` | `:LazyHubStory` | `<leader>ghy` |
| `collisions` | `:LazyHubCollisions` | `<leader>ghx` |

The suggested set has no key for `:LazyHubReviewers`. Map it yourself with a `keymaps` entry if you want one.

The review module also defines these `<Plug>` mappings. Bind them yourself:

| Mapping | What it does |
| --- | --- |
| `<Plug>(lazyhub-review-reply)` | Reply to the thread under the cursor (a write). |
| `<Plug>(lazyhub-review-resolve)` | Resolve the thread under the cursor (a write). |
| `<Plug>(lazyhub-review-next)` | Jump to the next review comment. |
| `<Plug>(lazyhub-review-prev)` | Jump to the previous review comment. |

Highlight groups all link to standard groups, so a colorscheme can override them: `LazyHubTitle`, `LazyHubPass`, `LazyHubFail`, `LazyHubPending`, `LazyHubMuted`, `LazyHubAdded` and `LazyHubRemoved`.

## Health

Run `:checkhealth lazyhub`. It reports:

- The Neovim version. It must be 0.10 or newer.
- The `lazyhub` binary: where it was found, the source (`opts.cmd`, the path, or npx), and the version.
- The `gh` command, and whether it is signed in to `gh_host`. The output of `gh auth status` is not shown.
- The IPC sockets found, and any that were ignored, with the reason for each.
- Whether the running app answers, and which protocol version it speaks.
- Whether writes are enabled in the app.
- The picker, terminal and which-key backends found.

Health never shows the contents of a token file. It shows only the path and the permission problem, if any.

## The IPC socket

The running lazyhub app opens a local socket that the plugin and the VS Code extension use. The plugin uses a socket and its token file only when they are owned by you, are not symbolic links, and the token file has mode `0600`. Anything else is ignored, and `:checkhealth lazyhub` reports why. The plugin runs `lazyhub`, `gh` and `git` as argument lists. Nothing is passed through a shell, and the plugin never runs `gh auth token`. The [security page](https://lazyhub.dev/docs/security.html) describes the socket in full.

## The writes gate

Writes are off by default. To allow them, set `allow_writes` under `[ipc]` in `~/.config/lazyhub/lazyhub.toml`:

```
[ipc]
allow_writes = true
write_methods = ["reply-thread", "resolve-thread"]   # optional: allow only these
```

- `[ipc].allow_writes` (default `false`) lets editor integrations reply to and resolve PR review threads, submit reviews, request reviewers, re-run failed jobs and mark notifications read. Reads and navigation always work. The app checks this setting on its own side, and a remote `config_url` cannot set it.
- `[ipc].write_methods` is an optional list of write method names. Its default is all of them: `review-submit`, `reviewers-request`, `run-rerun-failed`, `notification-mark-read`, `reply-thread` and `resolve-thread`. It narrows the allowed writes.
- The app accepts at most 30 writes per minute. The app reports the effective list in its answer to `ping`, and the plugin does not offer a write that the app would refuse.

## Vim 8.2 and Vim 9

The same folder works in plain Vim through a small shim, `plugin/lazyhub.vim`. It defines `:LazyHub`, `:LazyHubPR`, `:LazyHubBlame` and `:LazyHubQf {checks|why-red}`. It opens lazyhub in a terminal window and fills the quickfix list from the `lazyhub` command line. The other commands need Neovim.

## VS Code extension

The VS Code extension lives in `integrations/vscode`. The list below is what its `package.json` contributes.

| Command | Title in the palette |
| --- | --- |
| `lazyhub.open` | LazyHub: Open |
| `lazyhub.openPR` | LazyHub: Open PR for current branch |
| `lazyhub.showDiagnostics` | LazyHub: Load PR review comments as diagnostics |
| `lazyhub.showState` | LazyHub: Show IPC state |
| `lazyhub.blamePR` | LazyHub: Open PR for line under cursor (blame) |

Two keybindings are contributed, both only when the terminal does not have focus: `Ctrl`+`g` then `h` (`Cmd`+`g` then `h` on macOS) opens LazyHub, and `Ctrl`+`g` then `p` (`Cmd`+`g` then `p`) opens the PR for the current branch.

Settings:

| Setting | Default | What it does |
| --- | --- | --- |
| `lazyhub.terminalName` | `"lazyhub"` | Name for the integrated terminal panel. |
| `lazyhub.reuseTerminal` | `true` | Reuse an existing lazyhub terminal instead of opening a new one. |
| `lazyhub.showStatusBar` | `true` | Show PR status in the status bar. |
| `lazyhub.autoLoadDiagnostics` | `false` | Automatically load PR review comments as editor diagnostics. |

## Open files in your editor

In the terminal UI, `E` in the PR detail or the diff opens the first changed file, or the cursor line in the diff, in your editor. `Ctrl`+`E` opens the current field in a text box or dialog. In an AI review, `e` edits a comment in the editor. Lazyhub starts the editor and does not wait for it.

Choose the editor under `[editor]`:

```
[editor]
command = "auto"     # or: vscode, cursor, windsurf, zed, nvim, vim, emacs, nano, idea, webstorm, goland, pycharm
custom_command = ""  # used with command = "custom"; {file} and {line} are replaced

# Example: any editor that takes a file and a line
# command = "custom"
# custom_command = "code --goto {file}:{line}"
```

With `auto` (the default), lazyhub uses the first of these that applies:

1. Inside a Neovim terminal, the Neovim that hosts it, for files inside the repository. lazyhub uses it when the `$NVIM` socket is yours and is a real socket.
2. The name in `$VISUAL` or `$EDITOR`, when it matches a known editor.
3. A `.vscode` or `.idea` folder in the current directory.
4. The first editor found on your PATH, in this order: cursor, vscode, windsurf, zed, nvim, vim, emacs, nano.
5. The raw command in `$VISUAL` or `$EDITOR`, opened at the line.

Custom commands are split into arguments without a shell, so a path with spaces stays one argument.

## See also

- [Keybindings](https://lazyhub.dev/docs/keybindings.html) for the keys inside lazyhub.
- [Configuration](https://lazyhub.dev/docs/configuration.html) for the full `lazyhub.toml` reference.
- [AI and MCP](https://lazyhub.dev/docs/ai.html) for the agent surface, which is read-only.

---

Canonical page: https://lazyhub.dev/docs/editors.html
