// Review-submit fixture set (#803): POST repos/{o}/{r}/pulls/{n}/reviews with the payload on stdin.
// Env hooks (all optional):
//   LAZYHUB_GH_LOG            one JSON line per call: { args, stdin }
//   LAZYHUB_GH_REVIEW_FAIL    'validation' (HTTP 422, line not in the diff) or a GH_STDERR entry name
import { appendFileSync, readFileSync } from 'node:fs'
import { GH_STDERR } from '../../../src/executor/gh-stderr-fixtures.js'

export const VALIDATION_STDERR = 'gh: Unprocessable Entity (HTTP 422)\nPull request review thread line must be part of the diff\nSee https://docs.github.com/rest/pulls/reviews?apiVersion=2022-11-28&token=ghp_abcdefghijklmnopqrstuvwxyz0123456789\n'

export default function handle(args, out) {
  let stdin = ''
  if (args.includes('--input')) { try { stdin = readFileSync(0, 'utf8') } catch { /* no stdin */ } }
  if (process.env.LAZYHUB_GH_LOG) appendFileSync(process.env.LAZYHUB_GH_LOG, JSON.stringify({ args, stdin }) + '\n')
  if (args[0] !== 'api' || !/\/pulls\/\d+\/reviews$/.test(args[1] || '')) return
  const mode = process.env.LAZYHUB_GH_REVIEW_FAIL
  if (mode === 'validation') { process.stderr.write(VALIDATION_STDERR); process.exit(1) }
  if (mode === 'server') { process.stderr.write('gh: Server Error (HTTP 502)\n'); process.exit(1) }
  if (mode === 'forbidden') { process.stderr.write('gh: Can not approve your own pull request (HTTP 403)\n'); process.exit(1) }
  if (mode && GH_STDERR[mode]) { process.stderr.write(GH_STDERR[mode].stderr); process.exit(GH_STDERR[mode].exitCode) }
  out({ id: 4242, state: 'PENDING' })
}
