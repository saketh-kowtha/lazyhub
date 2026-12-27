-- lazyhub.features.queue — :LazyHubQueue: the review queue (PRs needing attention).
-- IPC `review-queue` (scoped to the app repo), else `lazyhub queue --json` (account-wide).
local common = require('lazyhub.features.common')

local M = {}

function M.run()
  common.list('LazyHub review queue', 'queue', { limit = 50 }, common.actions_for('pr'))
end

function M.setup()
  common.command('LazyHubQueue', M.run, 'Pick a PR from the review queue')
end

return M
