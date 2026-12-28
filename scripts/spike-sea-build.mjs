#!/usr/bin/env node
/**
 * scripts/spike-sea-build.mjs — #623 spike: build Node SEA (single executable) variants of the snapshot
 * entry that scripts/spike-snapshot-build.mjs bundled into <outdir>/snap-entry.cjs.
 *
 * Usage: node scripts/spike-sea-build.mjs <outdir> <path-to-postject-bin> [heap-flag]
 * Writes <outdir>/lazyhub-sea-{plain,cc,snap[,heap]} (macOS: re-signed ad hoc). Variants:
 *   plain  SEA, no snapshot, no code cache        cc    SEA with useCodeCache
 *   snap   SEA with useSnapshot                   heap  SEA + snapshot + execArgv "--max-old-space-size=N" (SEA execArgv)
 * postject is a throwaway tool for the spike (`npm install --prefix <dir> postject`), not a dependency.
 * Every child process is run with an argv list, never a shell string.
 */
import { execFileSync } from 'child_process'
import { copyFileSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'

const out = resolve(process.argv[2] ?? 'snap-out')
const postject = resolve(process.argv[3] ?? 'node_modules/.bin/postject')
const heapMb = process.argv[4]
const entry = join(out, 'snap-entry.cjs')
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'

const variants = {
  plain: { disableExperimentalSEAWarning: true },
  cc: { disableExperimentalSEAWarning: true, useCodeCache: true },
  snap: { disableExperimentalSEAWarning: true, useSnapshot: true },
  ...(heapMb ? { heap: { disableExperimentalSEAWarning: true, useSnapshot: true, execArgv: [`--max-old-space-size=${heapMb}`] } } : {}),
}

for (const [name, extra] of Object.entries(variants)) {
  const blob = join(out, `sea-${name}.blob`)
  const bin = join(out, `lazyhub-sea-${name}`)
  const cfg = join(out, `sea-${name}.json`)
  writeFileSync(cfg, JSON.stringify({ main: entry, output: blob, ...extra }))
  try {
    execFileSync(process.execPath, ['--experimental-sea-config', cfg], { stdio: ['ignore', 'inherit', 'inherit'] })
    copyFileSync(process.execPath, bin)
    if (process.platform === 'darwin') execFileSync('codesign', ['--remove-signature', bin])
    const args = [bin, 'NODE_SEA_BLOB', blob, '--sentinel-fuse', FUSE]
    if (process.platform === 'darwin') args.push('--macho-segment-name', 'NODE_SEA')
    execFileSync(postject, args, { stdio: 'inherit' })
    if (process.platform === 'darwin') execFileSync('codesign', ['--sign', '-', bin])
    console.log(`sea ${name}: ok -> ${bin}`)
  } catch (error) {
    console.log(`sea ${name}: FAILED ${String(error.message).split('\n')[0]}`)
  }
}
