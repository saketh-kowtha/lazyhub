-- lazyhub.adapters.input — single-line prompt through vim.ui.input (the fallback every
-- plugin can rely on). The prompt and default are sanitised; the reply is returned as typed.
local M = {}

local sanitize = require('lazyhub.core.sanitize')

--- @param opts? { prompt?: string, default?: string, on_cancel?: fun() }
--- @param on_confirm fun(text: string)
function M.input(opts, on_confirm)
  opts = opts or {}
  vim.ui.input({
    prompt = sanitize.oneline(opts.prompt or 'lazyhub: ', 120),
    default = opts.default and sanitize.oneline(opts.default, 500) or nil,
  }, function(text)
    if text == nil then
      if opts.on_cancel then
        opts.on_cancel()
      end
      return
    end
    on_confirm(text)
  end)
end

return M
