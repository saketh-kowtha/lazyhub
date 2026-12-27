local eq = MiniTest.expect.equality
local b = require('lazyhub.core.backoff')

local T = MiniTest.new_set()

T['delay: doubles from 1s and caps at 30s without jitter'] = function()
  local got = {}
  for a = 1, 8 do
    got[a] = b.delay(a)
  end
  eq(got, { 1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000 })
end

T['delay: jitter stays within +/-20% and never exceeds the cap'] = function()
  eq(
    b.delay(3, function()
      return 0
    end),
    3200
  )
  eq(
    b.delay(3, function()
      return 0.5
    end),
    4000
  )
  eq(b.delay(3, function()
    return 0.999999
  end) <= 4800, true)
  eq(
    b.delay(10, function()
      return 0.999999
    end),
    30000
  )
end

T['delay: bad attempts are treated as the first'] = function()
  eq(b.delay(0), 1000)
  eq(b.delay(-5), 1000)
  eq(b.delay(nil), 1000)
  eq(b.delay('x'), 1000)
  eq(b.delay(1e9), 30000)
end

T['should_retry: idle attempts are bounded, demanded ones are not'] = function()
  eq(b.should_retry(8, false), true)
  eq(b.should_retry(9, false), false)
  eq(b.should_retry(50, true), true)
end

return T
