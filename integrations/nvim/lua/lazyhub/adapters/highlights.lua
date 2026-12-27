-- lazyhub.adapters.highlights — plugin highlight groups. Each group only links to a standard
-- group (D4): no hex colours, and default=true so a colorscheme can override any of them.
local M = {}

--- group -> standard group it links to
M.LINKS = {
  LazyHubTitle = 'Title',
  LazyHubPass = 'DiffAdd',
  LazyHubFail = 'DiagnosticError',
  LazyHubPending = 'DiagnosticWarn',
  LazyHubMuted = 'Comment',
  LazyHubAdded = 'DiffAdd',
  LazyHubRemoved = 'DiffDelete',
}

--- Define every group. Safe to call more than once.
function M.setup()
  for group, target in pairs(M.LINKS) do
    vim.api.nvim_set_hl(0, group, { link = target, default = true })
  end
end

return M
