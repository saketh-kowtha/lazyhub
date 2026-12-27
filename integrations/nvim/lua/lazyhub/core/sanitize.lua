-- lazyhub.core.sanitize — PURE. Every GitHub-sourced string passes through here before
-- any display sink (D3.6): strips terminal escape sequences and control characters,
-- and makes bidi overrides visible.
local M = {}

local BIDI = {
  ['\226\128\170'] = 'U+202A',
  ['\226\128\171'] = 'U+202B',
  ['\226\128\172'] = 'U+202C',
  ['\226\128\173'] = 'U+202D',
  ['\226\128\174'] = 'U+202E',
  ['\226\129\166'] = 'U+2066',
  ['\226\129\167'] = 'U+2067',
  ['\226\129\168'] = 'U+2068',
  ['\226\129\169'] = 'U+2069',
}

--- Strip ESC/CSI/OSC/DCS/APC/PM/SOS, C0 (keeping \n and \t), C1, DEL; mark bidi controls.
function M.line(s)
  if type(s) ~= 'string' then
    return ''
  end
  -- String-type sequences first (OSC, DCS, SOS, PM, APC): terminated by BEL or ST,
  -- or swallowed to the end when unterminated.
  s = s:gsub('\27%][^\7\27]*\7', '')
  s = s:gsub('\27[%]PX^_][^\27]*\27\\', '')
  s = s:gsub('\27[%]PX^_].*$', '')
  -- CSI: ESC [ params intermediates final
  s = s:gsub('\27%[[0-?]*[ -/]*[@-~]?', '')
  -- Two-byte escapes (ESC + intermediates + final)
  s = s:gsub('\27[ -/]*[0-~]', '')
  -- C1 controls as UTF-8 (U+0080..U+009F)
  s = s:gsub('\194[\128-\159]', '')
  -- Remaining C0 except \t \n, plus DEL (this also removes a lone ESC)
  s = s:gsub('[%z\1-\8\11-\31\127]', '')
  s = s:gsub('\226[\128\129][\166-\174]', function(m)
    local name = BIDI[m]
    return name and ('<' .. name .. '>') or m
  end)
  return s
end

--- Alias for multi-line sinks (scratch buffers).
M.lines = M.line

--- UTF-8 aware prefix of at most `n` characters.
local function utf8_prefix(s, n)
  local count, i, len = 0, 1, #s
  while i <= len do
    if count == n then
      return s:sub(1, i - 1), true
    end
    local b = s:byte(i)
    local step = b < 0x80 and 1 or b >= 0xF0 and 4 or b >= 0xE0 and 3 or b >= 0xC0 and 2 or 1
    i = i + step
    count = count + 1
  end
  return s, false
end

--- Single-line sinks (picker rows, virt_text, notify, qf): sanitise, collapse every run
--- of whitespace (newlines included) to one space, trim, truncate to `max` characters.
function M.oneline(s, max)
  s = M.line(s):gsub('%s+', ' '):gsub('^ ', ''):gsub(' $', '')
  if max and max > 0 then
    local head, cut = utf8_prefix(s, max)
    if cut then
      local keep = utf8_prefix(s, max - 1)
      return keep .. '\226\128\166'
    end
    return head
  end
  return s
end

--- Escape a string for a statusline `%` expression sink.
function M.statusline(s)
  return (M.oneline(s):gsub('%%', '%%%%'))
end

local SECRET_KEYS = { auth = true, token = true, secret = true, authorization = true }

--- Structural redaction for the debug logger: a copy of `frame` with every secret key
--- replaced by '<redacted>' at any depth. Never mutates the input.
function M.redact(frame, depth)
  depth = depth or 0
  if type(frame) ~= 'table' then
    return frame
  end
  if depth > 8 then
    return '<truncated>'
  end
  local out = {}
  for k, v in pairs(frame) do
    if type(k) == 'string' and SECRET_KEYS[k:lower()] then
      out[k] = '<redacted>'
    else
      out[k] = M.redact(v, depth + 1)
    end
  end
  return out
end

return M
