local eq = MiniTest.expect.equality
local f = require('lazyhub.core.features')

local T = MiniTest.new_set()

local function names(list)
  local out = {}
  for _, m in ipairs(list) do
    out[#out + 1] = m.name
  end
  return out
end

T['modules: planned features and review load by default, statusline is opt-in'] = function()
  local got = names(f.modules({}))
  eq(vim.tbl_contains(got, 'review'), true)
  eq(vim.tbl_contains(got, 'statusline'), false)
  eq(vim.tbl_contains(got, 'queue'), true)
  eq(vim.tbl_contains(got, 'story'), true)
end

T['modules: statusline on request'] = function()
  eq(vim.tbl_contains(names(f.modules({ statusline = true })), 'statusline'), true)
end

T['modules: a feature switched off is skipped'] = function()
  local got = names(f.modules({ features = { review = false, queue = false } }))
  eq(vim.tbl_contains(got, 'review'), false)
  eq(vim.tbl_contains(got, 'queue'), false)
  eq(vim.tbl_contains(got, 'prs'), true)
end

T['modules: module paths'] = function()
  for _, m in ipairs(f.modules({ statusline = true })) do
    if m.legacy then
      eq(m.module, 'lazyhub.' .. m.name)
    else
      eq(m.module, 'lazyhub.features.' .. m.name)
    end
  end
end

T['is_missing: only the exact module not found counts'] = function()
  local err = "module 'lazyhub.features.prs' not found:\n\tno field package.preload"
  eq(f.is_missing(err, 'lazyhub.features.prs'), true)
  eq(f.is_missing(err, 'lazyhub.features.queue'), false)
  eq(f.is_missing("module 'other.dep' not found", 'lazyhub.features.prs'), false)
  eq(f.is_missing('syntax error near x', 'lazyhub.features.prs'), false)
  eq(f.is_missing(nil, 'x'), false)
end

return T
