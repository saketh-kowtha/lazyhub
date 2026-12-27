-- lazyhub.core.backoff — PURE. Reconnect delay schedule.
local M = {}

M.BASE_MS = 1000
M.CAP_MS = 30000
M.JITTER = 0.2

--- Delay in ms before reconnect attempt `attempt` (1-based): 1s, 2s, 4s ... capped at 30s,
--- spread by +/-20% so a crowd of editors does not retry in lockstep.
--- `rng` is injected (returns a number in [0,1)); without it no jitter is applied.
function M.delay(attempt, rng)
  attempt = math.max(1, math.floor(tonumber(attempt) or 1))
  local exp = math.min(attempt - 1, 20)
  local base = math.min(M.BASE_MS * 2 ^ exp, M.CAP_MS)
  if not rng then
    return base
  end
  local spread = (rng() * 2 - 1) * M.JITTER
  return math.min(M.CAP_MS, math.max(1, math.floor(base * (1 + spread))))
end

--- Idle (no caller waiting) reconnect attempts stop after this many failures; the next
--- request starts over. Keeps a missing app from being pinged forever.
M.MAX_IDLE_ATTEMPTS = 8

function M.should_retry(attempt, demanded)
  return demanded == true or attempt <= M.MAX_IDLE_ATTEMPTS
end

return M
