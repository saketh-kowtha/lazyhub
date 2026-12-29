# Install

lazyhub is a terminal app. It needs Node.js 20 or later and the GitHub CLI (`gh`), signed in to your account. Install it with npm or Homebrew, or run it once with npx.

## Requirements

| Requirement | What you need |
| --- | --- |
| Node.js | Version 20 or later. Check with `node --version`. |
| GitHub CLI (`gh`) | Installed, and signed in with `gh auth login`. Check with `gh auth status`. See [the gh install guide](https://github.com/cli/cli#installation). |
| A terminal | lazyhub draws a screen. Run it in an interactive terminal, not in a pipe or a CI job. |

lazyhub has no login of its own. It uses the account that `gh` is signed in to. It never asks you for a token.

## npm

```
npm install -g lazyhub
```

npm is the main channel. The package is [lazyhub on npm](https://www.npmjs.com/package/lazyhub).

## Homebrew

```
brew install saketh-kowtha/tap/lazyhub
```

Use the full name, with the tap. The tap is [saketh-kowtha/homebrew-tap](https://github.com/saketh-kowtha/homebrew-tap). Do not confuse this project with the unrelated Go project `ryo-ma/lazyhub`.

## Try it with npx

```
npx lazyhub
```

`npx` runs lazyhub once without a global install. Use it to try lazyhub. For daily use, install it.

## Verify the install

```
lazyhub --version
gh auth status
lazyhub doctor
```

| Command | What it does |
| --- | --- |
| `lazyhub --version` | Prints the version number and exits. `-v` works too. |
| `gh auth status` | Shows the account `gh` is signed in to. This is a `gh` command, not a lazyhub one. |
| `lazyhub doctor` | Checks the config file, that `gh` is installed and signed in. It changes nothing. Add `--coverage` for the review-coverage evidence. Add `--json` for scripts. Exit code 0 means the checks passed. |

If your shell says `lazyhub: command not found` right after an install, open a new terminal or run `hash -r`. Also check that the npm global bin folder is on your `PATH`. Run `npm prefix -g` and look in its `bin` folder.

## Upgrade

```
# npm
npm install -g lazyhub@latest

# Homebrew
brew upgrade saketh-kowtha/tap/lazyhub

lazyhub --version
```

Read the [release notes](https://github.com/saketh-kowtha/lazyhub/releases) or the [changelog](https://github.com/saketh-kowtha/lazyhub/blob/main/CHANGELOG.md) before you upgrade. Keys, views and config can change between releases.

## Uninstall

```
# npm
npm uninstall -g lazyhub

# Homebrew
brew uninstall lazyhub
```

Uninstalling does not remove your settings. Your config is in `~/.config/lazyhub/`. Delete that folder to remove it. lazyhub also writes diagnostic files and recorded timings to `~/.cache/lazyhub/`. Delete that folder too if you do not need them.

## GitHub Enterprise Server

lazyhub uses `gh`, so it works with any host that `gh` is signed in to. Sign in to your server first.

```
gh auth login --hostname github.example.com

# In a clone whose remote is on github.example.com
cd ~/work/some-clone
lazyhub

# Outside a clone, or to be explicit
GH_HOST=github.example.com lazyhub --repo owner/name
```

- lazyhub takes the host from the repository's remote. SSH host aliases work too.
- With `--repo` inside a clone whose host `gh` is not signed in to, lazyhub prints a note and uses github.com. Set `GH_HOST` for an Enterprise repository.
- A saved default repository is ignored when `GH_HOST` names a different host than the one it was saved under.
- Pull request and issue URLs on your configured host are accepted, for example `lazyhub https://github.example.com/owner/repo/pull/123`.

## Neovim and other editors

The Neovim plugin ships in the same repository. It needs Neovim 0.10 or newer and the `lazyhub` command on your `PATH`. Install steps, commands and the Vim shim are on the [Editors](https://lazyhub.dev/docs/editors.html) page.

## Next steps

Read the [quickstart](https://lazyhub.dev/docs/quickstart.html) for the first run, sign-in and your first review. The [CLI reference](https://lazyhub.dev/docs/cli.html) lists every command and flag.

---

Canonical page: https://lazyhub.dev/docs/install.html
