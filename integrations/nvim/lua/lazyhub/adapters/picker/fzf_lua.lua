-- lazyhub.adapters.picker.fzf_lua — fzf-lua backend. Rows are "<index>\t<text>"; the index
-- maps a selection back to its item, so row text is never parsed as data.
local M = {}

function M.pick(spec, picker)
  local fzf = require('fzf-lua')
  local function item_of(selected)
    local idx = selected and selected[1] and tonumber(selected[1]:match('^(%d+)\t'))
    return idx and spec.items[idx] or nil
  end
  fzf.fzf_exec(function(add)
    for i, it in ipairs(spec.items) do
      add(i .. '\t' .. it.text)
    end
    add(nil)
  end, {
    prompt = spec.title .. '> ',
    fzf_opts = { ['--delimiter'] = '\t', ['--with-nth'] = '2..' },
    preview = function(selected)
      local it = item_of(selected)
      return it and table.concat(spec.preview(it), '\n') or ''
    end,
    actions = {
      ['default'] = function(selected)
        picker.run_default(spec, item_of(selected))
      end,
      ['ctrl-a'] = function(selected)
        local it = item_of(selected)
        if it then
          vim.schedule(function()
            picker.choose(spec, it)
          end)
        end
      end,
    },
  })
end

return M
