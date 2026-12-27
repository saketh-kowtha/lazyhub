-- lazyhub.state — THE only module-level mutable state in the plugin (D4).
-- get(k) / update(k, fn) only; every other module is stateless or keeps its state here.
local M = {}

local store = {}

function M.get(key)
  return store[key]
end

--- Replace `key` with fn(old). Returns the new value.
function M.update(key, fn)
  local new = fn(store[key])
  store[key] = new
  return new
end

--- Drop everything. Tests only.
function M.reset()
  store = {}
end

return M
