-- lazyhub.core.safety — PURE. Validation of the few strings the review features hand to
-- Neovim itself: git refs (for diffview.nvim) and file paths (for open-file, D3.5).
-- The shell does the realpath step and passes its results back through `verify_open`.
local paths = require('lazyhub.core.paths')

local M = {}

M.REF_MAX = 200

--- A conservative git ref / SHA: letters, digits and . _ / - only; no leading '-' (it would read
--- as an option), no `..` (a range operator), no leading or trailing '/', no empty segment.
function M.valid_ref(ref)
  if type(ref) ~= 'string' or ref == '' or #ref > M.REF_MAX then
    return false
  end
  if not ref:match('^[A-Za-z0-9._/-]+$') or ref:sub(1, 1) == '-' then
    return false
  end
  if ref:find('..', 1, true) or ref:find('//', 1, true) or ref:sub(1, 1) == '/' or ref:sub(-1) == '/' then
    return false
  end
  if ref:sub(-5) == '.lock' or ref:sub(-1) == '.' then
    return false
  end
  return true
end

--- Arguments for `DiffviewOpen`: `origin/<base>...<head>`. nil, err unless both refs validate.
--- The result is a single argument (the caller passes it in an args table, never a string).
function M.diffview_range(base, head)
  if not M.valid_ref(base) then
    return nil, 'bad_base_ref'
  end
  if not M.valid_ref(head) then
    return nil, 'bad_head_ref'
  end
  return ('origin/%s...%s'):format(base, head)
end

--- Lexically collapse `.`/empty segments of an absolute path that has no `..` segment.
local function normalise_abs(p)
  local out = {}
  for seg in (p .. '/'):gmatch('([^/]*)/') do
    if seg ~= '' and seg ~= '.' then
      out[#out + 1] = seg
    end
  end
  return '/' .. table.concat(out, '/')
end

--- Step 1 of opening a file requested from outside (D3.5): decide the candidate absolute path.
--- `root` is the (realpath'd) repo root. A repo-relative path is joined under it; an absolute path
--- must already lie lexically under it. Both reject `..`, backslashes and control characters.
--- Returns candidate | nil, err. The shell must still realpath the candidate and call verify_open.
function M.open_plan(root, file)
  if type(root) ~= 'string' or root:sub(1, 1) ~= '/' then
    return nil, 'no_repo_root'
  end
  if type(file) ~= 'string' or file == '' or #file > paths.MAX_LEN then
    return nil, 'unsafe_path'
  end
  if file:sub(1, 1) ~= '/' then
    return paths.join_under(root, file)
  end
  if file:find('[%z\1-\31\127]') or file:find('\\', 1, true) then
    return nil, 'unsafe_path'
  end
  for seg in (file .. '/'):gmatch('([^/]*)/') do
    if seg == '..' then
      return nil, 'unsafe_path'
    end
  end
  local abs = normalise_abs(file)
  if not paths.within(root, abs) or abs == root:gsub('/+$', '') then
    return nil, 'outside_repo'
  end
  return abs
end

--- Step 2: after the shell resolved symlinks (`root_real`, `target_real`), the target must still be
--- inside the repo. Returns true | false, err.
function M.verify_open(root_real, target_real)
  if type(target_real) ~= 'string' then
    return false, 'not_found'
  end
  if not paths.within(root_real, target_real) or target_real == root_real then
    return false, 'outside_repo'
  end
  return true
end

--- Repo-relative form of an absolute (already realpath'd) buffer path, or nil when outside.
function M.rel_under(root_real, abs)
  if type(root_real) ~= 'string' or type(abs) ~= 'string' or not paths.within(root_real, abs) then
    return nil
  end
  local rel = abs:sub(#root_real:gsub('/+$', '') + 2)
  if rel == '' or not paths.is_safe_rel(rel) then
    return nil
  end
  return rel
end

--- Clamp a requested line to 1..line_count (a hostile huge number must not reach the cursor API).
function M.clamp_line(line, line_count)
  if type(line) ~= 'number' or line ~= line or line < 1 then
    return 1
  end
  line = math.floor(line)
  if line_count and line > line_count then
    return math.max(line_count, 1)
  end
  return line
end

return M
