-- lazyhub.adapters.terminal.float — built-in terminal, always available. One floating window
-- and one terminal buffer, kept in lazyhub.state so toggle() reuses the same instance.
-- The process is started with jobstart(argv, {term=true}); there is no shell string.
local M = {}

local state = require('lazyhub.state')
local spec = require('lazyhub.adapters.terminal.spec')

local KEY = 'terminal.float'

-- Handles live in state as numbers, or false when absent (state keeps no nil holes).
local function win_alive(win)
  return type(win) == 'number' and vim.api.nvim_win_is_valid(win)
end

local function buf_alive(buf)
  return type(buf) == 'number' and vim.api.nvim_buf_is_valid(buf)
end

local function patch(fields)
  state.update(KEY, function(old)
    return vim.tbl_extend('force', old or {}, fields)
  end)
end

local function hide()
  local inst = state.get(KEY) or {}
  if win_alive(inst.win) then
    vim.api.nvim_win_close(inst.win, true)
  end
  patch({ win = false })
end

--- Called when the process ends: forget the job and drop its buffer.
local function on_exit(job)
  vim.schedule(function()
    local inst = state.get(KEY) or {}
    if inst.job ~= job then
      return
    end
    if win_alive(inst.win) then
      vim.api.nvim_win_close(inst.win, true)
    end
    if buf_alive(inst.buf) then
      vim.api.nvim_buf_delete(inst.buf, { force = true })
    end
    patch({ buf = false, win = false, job = false })
  end)
end

local function open(s, buf)
  local d = spec.dims(s.size, vim.o.columns, vim.o.lines)
  return vim.api.nvim_open_win(buf, true, {
    relative = 'editor',
    width = d.width,
    height = d.height,
    row = d.row,
    col = d.col,
    style = 'minimal',
    border = s.border or 'rounded',
    title = ' lazyhub ',
    title_pos = 'center',
  })
end

--- Show the terminal when hidden, hide it when shown. Returns the window (nil when hidden).
--- @return integer|nil win
--- @return string? err
function M.toggle(s)
  local inst = state.get(KEY) or {}
  -- A different repository needs its own app: stop the old one instead of showing it.
  if buf_alive(inst.buf) and s.cwd and inst.cwd and s.cwd ~= inst.cwd then
    if win_alive(inst.win) then
      vim.api.nvim_win_close(inst.win, true)
    end
    if inst.job then
      pcall(vim.fn.jobstop, inst.job)
    end
    vim.api.nvim_buf_delete(inst.buf, { force = true })
    patch({ buf = false, win = false, job = false })
    inst = state.get(KEY) or {}
  end
  if win_alive(inst.win) then
    hide()
    return nil
  end

  -- Reuse the buffer (and its running job) when it survived a hide.
  local fresh = not buf_alive(inst.buf)
  local buf = fresh and vim.api.nvim_create_buf(false, true) or inst.buf
  local win = open(s, buf)
  patch({ buf = buf, win = win })

  if fresh then
    local job = vim.fn.jobstart(s.cmd, {
      term = true,
      cwd = s.cwd,
      on_exit = function(job_id)
        on_exit(job_id)
      end,
    })
    if job <= 0 then
      vim.api.nvim_win_close(win, true)
      vim.api.nvim_buf_delete(buf, { force = true })
      patch({ buf = false, win = false, job = false })
      return nil, 'could not start ' .. s.cmd[1]
    end
    patch({ job = job, cwd = s.cwd or false })
    vim.api.nvim_buf_set_keymap(buf, 't', s.close_key or '<C-q>', '<C-\\><C-n><Cmd>close<CR>', {
      noremap = true,
      silent = true,
    })
  end

  vim.cmd.startinsert()
  return win
end

return M
