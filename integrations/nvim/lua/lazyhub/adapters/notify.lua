-- lazyhub.adapters.notify — the one way plugin messages reach the user (vim.notify).
-- Every message is single-line and sanitised here, so callers may pass GitHub text as is.
local M = {}

local sanitize = require('lazyhub.core.sanitize')

local PREFIX = '[lazyhub] '

--- @param msg string
--- @param level? integer  vim.log.levels value, default INFO
function M.notify(msg, level)
  vim.notify(PREFIX .. sanitize.oneline(msg, 300), level or vim.log.levels.INFO)
end

return M
