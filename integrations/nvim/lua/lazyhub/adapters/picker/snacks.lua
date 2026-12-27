-- lazyhub.adapters.picker.snacks — snacks.nvim picker backend.
local M = {}

function M.pick(spec, picker)
  local Snacks = require('snacks')
  local items = {}
  for i, it in ipairs(spec.items) do
    items[i] = {
      idx = i,
      text = it.ordinal or it.text,
      label = it.text,
      item = it,
      preview = { text = table.concat(spec.preview(it), '\n'), ft = 'text' },
    }
  end
  Snacks.picker.pick({
    title = spec.title,
    items = items,
    format = function(entry)
      return { { entry.label } }
    end,
    preview = 'preview',
    confirm = function(p, entry)
      p:close()
      if entry then
        vim.schedule(function()
          picker.run_default(spec, entry.item)
        end)
      end
    end,
    actions = {
      lazyhub_actions = function(p, entry)
        p:close()
        if entry then
          vim.schedule(function()
            picker.choose(spec, entry.item)
          end)
        end
      end,
    },
    win = { input = { keys = { ['<C-a>'] = { 'lazyhub_actions', mode = { 'i', 'n' } } } } },
  })
end

return M
