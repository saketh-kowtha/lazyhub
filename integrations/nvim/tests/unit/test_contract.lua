-- Contract test (D2): every method the Lua client sends must exist in the Node registry
-- snapshot with the protocol minor it gates on. P1 owns test/fixtures/ipc-contract.json;
-- until that file exists the cases are skipped, never faked.
local eq = MiniTest.expect.equality
local env = require('lazyhub_test_env')
local protocol = require('lazyhub.core.protocol')

local T = MiniTest.new_set()

local path = env.root .. '/../../test/fixtures/ipc-contract.json'

local function load()
  local f = io.open(path, 'r')
  if not f then
    return nil
  end
  local data = f:read('*a')
  f:close()
  return vim.json.decode(data)
end

--- The fixture lists methods either as { name = {...} } or as [{ name = '...', ... }].
local function method_map(fixture)
  local methods = fixture.methods
  local out = {}
  if type(methods) ~= 'table' then
    return out
  end
  if #methods > 0 then
    for _, m in ipairs(methods) do
      out[m.name] = m
    end
  else
    for name, m in pairs(methods) do
      out[name] = m
    end
  end
  return out
end

T['every client method exists in the contract with a compatible since'] = function()
  local fixture = load()
  if not fixture then
    MiniTest.skip('test/fixtures/ipc-contract.json not present yet (P1)')
  end
  local methods = method_map(fixture)
  local missing = {}
  for name, spec in pairs(protocol.CLIENT_METHODS) do
    local m = methods[name]
    if not m then
      missing[#missing + 1] = name
    elseif m.since ~= nil then
      eq(
        spec.since >= m.since,
        true,
        ('client calls %s assuming since=%d but the server says %d'):format(name, spec.since, m.since)
      )
    end
  end
  table.sort(missing)
  eq(missing, {})
end

T['write flags agree with the contract'] = function()
  local fixture = load()
  if not fixture then
    MiniTest.skip('test/fixtures/ipc-contract.json not present yet (P1)')
  end
  local methods = method_map(fixture)
  for name, m in pairs(methods) do
    if m.write ~= nil and protocol.CLIENT_METHODS[name] then
      eq(protocol.is_write(name), m.write == true, 'write flag drift for ' .. name)
    end
  end
  for name in pairs(protocol.WRITE_TYPES) do
    if methods[name] and methods[name].write ~= nil then
      eq(methods[name].write, true, name .. ' is write-gated in the client but not in the contract')
    end
  end
end

T['the client protocol major matches the contract'] = function()
  local fixture = load()
  if not fixture then
    MiniTest.skip('test/fixtures/ipc-contract.json not present yet (P1)')
  end
  local major = type(fixture.protocol) == 'table' and fixture.protocol.major or fixture.major
  if major ~= nil then
    eq(major, protocol.SUPPORTED_MAJOR)
  end
end

return T
