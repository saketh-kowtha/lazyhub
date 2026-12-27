local eq = MiniTest.expect.equality
local s = require('lazyhub.core.sanitize')

local T = MiniTest.new_set()

-- Hostile corpus: input -> expected output of sanitize.line
local CASES = {
  { 'plain text', 'plain text' },
  { 'tab\tand\nnewline stay', 'tab\tand\nnewline stay' },
  { 'red \27[31mtext\27[0m', 'red text' },
  { 'cursor \27[2J\27[H gone', 'cursor  gone' },
  { 'osc title \27]0;owned\7 after', 'osc title  after' },
  { 'osc52 \27]52;c;SGVsbG8=\27\\ after', 'osc52  after' },
  { 'unterminated \27]52;c;AAAA', 'unterminated ' },
  { 'dcs \27Pq#0;2;0;0;0\27\\ ok', 'dcs  ok' },
  { 'apc \27_Gi=1;AAAA\27\\ ok', 'apc  ok' },
  { 'two byte \27c reset', 'two byte  reset' },
  { 'nul\0byte', 'nulbyte' },
  { 'bell\7 back\8space cr\r', 'bell backspace cr' },
  { 'del\127x', 'delx' },
  { 'c1 \194\155 csi', 'c1  csi' },
  { 'bidi \226\128\174evil\226\128\172', 'bidi <U+202E>evil<U+202C>' },
  { 'isolate \226\129\166x\226\129\169', 'isolate <U+2066>x<U+2069>' },
  { 'unicode kept: caf\195\169 \240\159\152\128', 'unicode kept: caf\195\169 \240\159\152\128' },
  { '', '' },
}

T['line: hostile corpus'] = function()
  for _, c in ipairs(CASES) do
    eq(s.line(c[1]), c[2])
  end
end

T['line: non-strings become empty'] = function()
  eq(s.line(nil), '')
  eq(s.line(42), '')
  eq(s.line({}), '')
end

T['line: output never contains ESC or C0 other than tab/newline'] = function()
  local blob = {}
  for b = 0, 255 do
    blob[#blob + 1] = string.char(b)
  end
  local out = s.line(table.concat(blob))
  eq(out:find('[%z\1-\8\11-\31\127]') == nil, true)
end

T['oneline: collapses whitespace and trims'] = function()
  eq(s.oneline('  a \n\n b\t\tc  '), 'a b c')
end

T['oneline: truncates by characters, not bytes'] = function()
  eq(s.oneline('abcdefghij', 5), 'abcd\226\128\166')
  eq(s.oneline('abc', 5), 'abc')
  eq(s.oneline('\195\169\195\169\195\169\195\169\195\169\195\169', 4), '\195\169\195\169\195\169\226\128\166')
end

T['oneline: sanitises before collapsing'] = function()
  eq(s.oneline('a\27[31m\nb'), 'a b')
end

T['statusline: escapes percent'] = function()
  eq(s.statusline('100% %{evil()}'), '100%% %%{evil()}')
end

T['redact: hides auth structurally, any depth, without mutating'] = function()
  local frame = { id = '1', auth = 'SECRET', nested = { token = 'T', keep = 1, list = { { Auth = 'x' } } } }
  local out = s.redact(frame)
  eq(out.auth, '<redacted>')
  eq(out.nested.token, '<redacted>')
  eq(out.nested.keep, 1)
  eq(out.nested.list[1].Auth, '<redacted>')
  eq(frame.auth, 'SECRET')
  eq(vim.json.encode(out):find('SECRET', 1, true), nil)
end

return T
