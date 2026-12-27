-- lazyhub.adapters.picker.telescope — telescope.nvim backend.
local M = {}

function M.pick(spec, picker)
  local pickers = require('telescope.pickers')
  local finders = require('telescope.finders')
  local conf = require('telescope.config').values
  local actions = require('telescope.actions')
  local action_state = require('telescope.actions.state')
  local previewers = require('telescope.previewers')

  local function chosen(bufnr)
    local sel = action_state.get_selected_entry()
    actions.close(bufnr)
    return sel and sel.value
  end

  pickers
    .new({}, {
      prompt_title = spec.title,
      finder = finders.new_table({
        results = spec.items,
        entry_maker = function(it)
          return { value = it, display = it.text, ordinal = it.ordinal or it.text }
        end,
      }),
      sorter = conf.generic_sorter({}),
      previewer = previewers.new_buffer_previewer({
        title = 'Preview',
        define_preview = function(self, entry)
          vim.api.nvim_buf_set_lines(self.state.bufnr, 0, -1, false, spec.preview(entry.value))
        end,
      }),
      attach_mappings = function(bufnr, map)
        actions.select_default:replace(function()
          local it = chosen(bufnr)
          if it then
            vim.schedule(function()
              picker.run_default(spec, it)
            end)
          end
        end)
        map({ 'i', 'n' }, '<C-a>', function()
          local it = chosen(bufnr)
          if it then
            vim.schedule(function()
              picker.choose(spec, it)
            end)
          end
        end)
        return true
      end,
    })
    :find()
end

return M
