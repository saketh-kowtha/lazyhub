-- lazyhub.adapters.picker.select — vim.ui.select backend; always available (D4 fallback).
-- No preview. With several actions, a second select asks which one to run.
local M = {}

function M.pick(spec, picker)
  vim.ui.select(spec.items, {
    prompt = spec.title,
    format_item = function(it)
      return it.text
    end,
  }, function(item)
    if not item then
      return
    end
    if #picker.action_names(spec.actions) > 1 then
      picker.choose(spec, item)
    else
      picker.run_default(spec, item)
    end
  end)
end

return M
