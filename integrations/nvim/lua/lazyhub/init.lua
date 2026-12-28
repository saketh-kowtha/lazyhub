-- lazyhub.nvim — Neovim integration for lazyhub (https://github.com/saketh-kowtha/lazyhub)
--
-- init.lua only wires things: config -> state -> commands/keymaps -> features.
-- Requiring this module has no side effects (D1); everything happens in setup() or
-- register_commands(), both idempotent.
--
-- Commands:
--   :LazyHub              open lazyhub in a floating terminal
--   :LazyHubPR            open the PR for the current branch
--   :LazyHubBlame         open the PR that introduced the line under the cursor
--   :LazyHubDiag          load PR review comments as diagnostics
--   :LazyHubState         show the running app's state
--   :LazyHubReview[Refresh|Detach]   inline review overlay
--   :LazyHubPRs :LazyHubQueue :LazyHubIssues :LazyHubChecks :LazyHubNotifs :LazyHubReviewers
--   :LazyHubRuns :LazyHubQf :LazyHubDiff :LazyHubComment :LazyHubDraft[Discard] :LazyHubSubmit
--   :LazyHubEvidence[Clear] :LazyHubStory :LazyHubCollisions   (feature modules)
--
-- Options (all optional; see lazyhub.core.config for the schema and validation):
--   width, height = 0.9, border = 'rounded', close_key = '<C-q>'
--   cmd = nil (argv list), allow_npx = false, npx_version = nil
--   socket = nil, request_timeout_ms = 10000, gh_host = 'github.com'
--   auto_diagnostics = false, diagnostics_severity = 'INFO', statusline = false, debug = false
--   picker = 'auto', terminal = 'auto'
--   keymaps = {} (action -> lhs; see M.default_keymaps for every action), features = {} (name -> false)

local M = {}

local state = require('lazyhub.state')
local config = require('lazyhub.core.config')
local features = require('lazyhub.core.features')

-- Compatibility: external callers read require('lazyhub').config.
M.config = config.merge()

local function cmds()
  return require('lazyhub.commands')
end

local function review()
  return require('lazyhub.review')
end

--- Name, handler, description. Handlers load their module on first use.
local COMMANDS = {
  {
    'LazyHub',
    function(o)
      cmds().open_target(o.fargs)
    end,
    'Open lazyhub: [dir] its repository, [file] the PR that last changed it, [file line] that line',
    { nargs = '*', complete = 'file' },
  },
  {
    'LazyHubPR',
    function()
      cmds().open_pr()
    end,
    'Open lazyhub for the current branch PR',
  },
  {
    'LazyHubBlame',
    function()
      cmds().blame_pr()
    end,
    'Open the PR that introduced the line under the cursor',
  },
  {
    'LazyHubDiag',
    function(o)
      cmds().load_diagnostics(o.args)
    end,
    'Load PR review comments as diagnostics: [pr], else the open or current-branch PR',
    { nargs = '?' },
  },
  {
    'LazyHubState',
    function()
      cmds().show_state()
    end,
    'Show the lazyhub IPC state',
  },
  {
    'LazyHubReview',
    function()
      review().attach()
    end,
    'Attach the inline PR review overlay',
  },
  {
    'LazyHubReviewRefresh',
    function()
      review().refresh()
    end,
    'Refresh the inline PR review overlay',
  },
  {
    'LazyHubReviewDetach',
    function()
      review().detach()
    end,
    'Detach the inline PR review overlay',
  },
}

--- Command names (for lazy-loading specs and tests).
function M.command_names()
  local out = {}
  for _, c in ipairs(COMMANDS) do
    out[#out + 1] = c[1]
  end
  return out
end

--- Register every user command. Idempotent; commands work without setup() (defaults apply).
function M.register_commands()
  if state.get('commands_registered') then
    return
  end
  state.update('commands_registered', function()
    return true
  end)
  for _, c in ipairs(COMMANDS) do
    vim.api.nvim_create_user_command(c[1], function(o)
      M.ensure_setup()
      c[2](o)
    end, vim.tbl_extend('force', { desc = c[3] }, c[4] or {}))
  end
end

--- Run setup() with defaults once, for commands invoked before the user configured anything.
function M.ensure_setup()
  if not state.get('config_done') then
    M.setup()
  end
end

local KEYMAP_ACTIONS = {
  open = { 'LazyHub', 'Open lazyhub' },
  pr = { 'LazyHubPR', 'Open PR for current branch' },
  blame = { 'LazyHubBlame', 'Open PR for line under cursor' },
  diag = { 'LazyHubDiag', 'Load PR review comments as diagnostics' },
  state = { 'LazyHubState', 'Show lazyhub IPC state' },
  review = { 'LazyHubReview', 'Attach review overlay' },
  prs = { 'LazyHubPRs', 'Pick a pull request' },
  queue = { 'LazyHubQueue', 'Pick a PR from the review queue' },
  issues = { 'LazyHubIssues', 'Pick an issue' },
  checks = { 'LazyHubChecks', 'Pick a CI check' },
  notifs = { 'LazyHubNotifs', 'Pick a notification' },
  reviewers = { 'LazyHubReviewers', 'Request reviewers' },
  runs = { 'LazyHubRuns', 'Pick a workflow run' },
  qf = { 'LazyHubQf', 'Fill quickfix' },
  diff = { 'LazyHubDiff', 'Pick a changed file of the PR' },
  comment = { 'LazyHubComment', 'Comment on the cursor line' },
  draft = { 'LazyHubDraft', 'Show the review draft' },
  submit = { 'LazyHubSubmit', 'Submit the review draft' },
  evidence = { 'LazyHubEvidence', 'Show evidence for the PR' },
  story = { 'LazyHubStory', 'Show the PR story' },
  collisions = { 'LazyHubCollisions', 'Show file collisions' },
}

--- Suggested mappings, all under <leader>gh. Opt-in: `keymaps = require('lazyhub').default_keymaps`.
M.default_keymaps = {
  open = '<leader>gho',
  pr = '<leader>ghp',
  blame = '<leader>ghb',
  diag = '<leader>ghd',
  state = '<leader>ghs',
  review = '<leader>ghr',
  prs = '<leader>ghP',
  queue = '<leader>ghq',
  issues = '<leader>ghi',
  checks = '<leader>ghc',
  notifs = '<leader>ghn',
  runs = '<leader>ghR',
  qf = '<leader>ghf',
  diff = '<leader>ghD',
  comment = '<leader>ghC',
  draft = '<leader>ghT',
  submit = '<leader>ghS',
  evidence = '<leader>ghe',
  story = '<leader>ghy',
  collisions = '<leader>ghx',
}

local function register_keymaps(cfg)
  for action, lhs in pairs(cfg.keymaps) do
    local def = KEYMAP_ACTIONS[action]
    if lhs and def then
      vim.keymap.set('n', lhs, function()
        vim.cmd(def[1])
      end, { desc = def[2], silent = true })
    end
  end
end

--- vim.validate across versions: positional form on 0.11+, table form (the only one) on 0.10.
local function validate(name, value, expected, optional)
  if vim.fn.has('nvim-0.11') == 1 then
    vim.validate(name, value, expected, optional)
  else
    vim.validate({ [name] = { value, expected, optional } })
  end
end

--- Load every feature module that exists; a missing one is a lane that has not landed yet.
local function load_features(cfg)
  for _, f in ipairs(features.modules(cfg)) do
    local ok, mod = pcall(require, f.module)
    if ok then
      if type(mod) == 'table' and type(mod.setup) == 'function' then
        local sok, serr = pcall(mod.setup, cfg)
        if not sok then
          require('lazyhub.adapters.notify').notify(
            ('feature %s failed to start: %s'):format(f.name, tostring(serr):sub(1, 200)),
            vim.log.levels.WARN
          )
        end
      end
    elseif not features.is_missing(mod, f.module) then
      require('lazyhub.adapters.notify').notify(
        ('feature %s failed to load: %s'):format(f.name, tostring(mod):sub(1, 200)),
        vim.log.levels.WARN
      )
    end
  end
end

--- setup(opts): validate, store config, register commands/keymaps/autocmds, load features.
--- Safe to call more than once; later calls replace the config.
function M.setup(opts)
  validate('opts', opts, 'table', true)
  local cfg = config.merge(opts)
  for key, spec in pairs(config.schema) do
    validate(key, cfg[key], spec[1], spec.optional or false)
  end
  local ok, errs = config.validate(cfg)
  if not ok then
    error('lazyhub: invalid options: ' .. table.concat(errs, '; '), 2)
  end

  M.config = cfg
  state.update('config', function()
    return cfg
  end)
  state.update('config_done', function()
    return true
  end)
  require('lazyhub.float')._config = cfg

  require('lazyhub.adapters.highlights').setup()
  M.register_commands()
  register_keymaps(cfg)
  if not state.get('whichkey_done') then
    state.update('whichkey_done', function()
      return true
    end)
    require('lazyhub.adapters.whichkey').register()
  end

  local group = vim.api.nvim_create_augroup('lazyhub_auto_diag', { clear = true })
  if cfg.auto_diagnostics then
    vim.api.nvim_create_autocmd('BufEnter', {
      group = group,
      callback = function()
        cmds().load_diagnostics()
      end,
    })
  end

  load_features(cfg)
  return M
end

-- Thin delegates kept for callers of the old API.
function M.open(opts)
  return cmds().open(opts)
end
function M.open_pr()
  return cmds().open_pr()
end
function M.blame_pr()
  return cmds().blame_pr()
end
function M.load_diagnostics()
  return cmds().load_diagnostics()
end
function M.show_state()
  return cmds().show_state()
end

return M
