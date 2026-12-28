#!/usr/bin/env node
/**
 * scripts/spike-snapshot-build.mjs — #623 spike: try to build a V8 startup snapshot of the TUI.
 * Usage: node scripts/spike-snapshot-build.mjs <outdir> [module, default src/app.jsx]   (needs `npm ci`; run from the repo root)
 * Step 1 bundles src/app.jsx (Ink + React + yoga-wasm + highlight.js) into ONE CommonJS script.
 * Step 2 runs `node --snapshot-blob <outdir>/app.blob --build-snapshot <outdir>/snap-entry.cjs`.
 * Prints what breaks. Nothing here is imported by the product.
 */
import * as esbuild from 'esbuild'
import { execFileSync } from 'child_process'
import { mkdirSync, writeFileSync } from 'fs'
import { readFile } from 'fs/promises'
import { join, resolve } from 'path'

const out = resolve(process.argv[2] ?? 'snap-out')
mkdirSync(out, { recursive: true })
// Entry: evaluate the whole TUI module graph at snapshot time, render nothing.
// With module "entry" the real prototype (scripts/spike-snapshot-entry.jsx) is bundled and sets its own main.
const mod = process.argv[3] ?? 'src/app.jsx'
writeFileSync(join(out, 'entry-src.jsx'), mod === 'entry' || mod.endsWith('entry.jsx')
  ? `import '${resolve(mod === 'entry' ? 'scripts/spike-snapshot-entry.jsx' : mod)}'\n`
  : `
import * as entryMod from '${resolve(mod)}'
globalThis.__lazyhubRenderApp = entryMod
require('node:v8').startupSnapshot.setDeserializeMainFunction(() => { console.log('snapshot main ran', typeof globalThis.__lazyhubRenderApp) })
`)
try {
  await esbuild.build({
    entryPoints: [join(out, 'entry-src.jsx')], outfile: join(out, 'snap-entry.cjs'), bundle: true, platform: 'node',
    format: 'cjs', loader: { '.js': 'jsx', '.jsx': 'jsx' }, logLevel: 'warning',
    // import.meta.url has no CJS equivalent: define it to the entry's own file URL (a real port needs a runtime value).
    define: { 'import.meta.url': '__importMetaUrl' },
    banner: { js: "const __importMetaUrl = require('node:url').pathToFileURL(__filename).href" },
    plugins: [{ name: 'spike-workarounds', setup(b) {
      // Blocker 1: Ink's reconciler has a top-level await (DEV devtools only). CJS cannot contain one.
      b.onLoad({ filter: /node_modules[\\/]ink[\\/]build[\\/]reconciler\.js$/ }, async args => ({
        contents: (await readFile(args.path, 'utf8')).replace("await import('./devtools.js')", "undefined"), loader: 'js',
      }))
      // Blocker 3: string-width@9 does `const segmenter = new Intl.Segmenter()` at module level. The
      // ICU-backed object is a native handle V8 cannot serialize ("global handle not serialized: Foreign",
      // fatal CheckGlobalAndEternalHandles). Make it lazy so it is created at run time.
      b.onLoad({ filter: /node_modules[\\/]string-width[\\/]index\.js$/ }, async args => ({
        contents: (await readFile(args.path, 'utf8')).replace('const segmenter = new Intl.Segmenter();', 'let __seg; const segmenter = { segment: s => (__seg ??= new Intl.Segmenter()).segment(s) };'), loader: 'js',
      }))
      // Blocker 4: after deserialization `console.Console` is undefined (the key exists, the lazy getter
      // yields undefined), so patch-console's `new console.Console(stdout, stderr)` throws inside Ink's
      // constructor. Use a util.format based stand-in for the Console it needs.
      b.onLoad({ filter: /node_modules[\\/]patch-console[\\/]dist[\\/]index\.js$/ }, async args => ({
        contents: (await readFile(args.path, 'utf8')).replace('new console.Console(stdout, stderr)', "new (class { constructor(o, e) { for (const m of ['assert','count','countReset','debug','dir','dirxml','error','group','groupCollapsed','groupEnd','info','log','table','time','timeEnd','timeLog','trace','warn']) this[m] = (...a) => (['error','warn','trace','assert'].includes(m) ? e : o).write(require('node:util').format(...a) + '\\\\n') } })(stdout, stderr)"), loader: 'js',
      }))
      // Blocker 2: yoga-wasm-web/auto does `await WebAssembly.instantiate(...)` at module level, and
      // WebAssembly does not exist while the snapshot is built. Replace it with an empty Yoga that the
      // deserialize-main function fills in once the wasm is instantiated at run time.
      b.onResolve({ filter: /^(yoga-wasm-web\/auto|yoga-deferred)$/ }, () => ({ path: 'yoga-deferred', namespace: 'spike' }))
      b.onLoad({ filter: /^yoga-deferred$/, namespace: 'spike' }, () => ({
        contents: `const Yoga = {}\nexport default Yoga\nexport const fillYoga = real => { for (const k in real) Yoga[k] = real[k] }`,
        loader: 'js',
      }))
    } }],
  })
  console.log('bundle: ok')
} catch (e) { console.log('bundle: FAILED'); console.log(String(e.message).split('\n').slice(0, 12).join('\n')); process.exit(1) }
try {
  execFileSync(process.execPath, ['--snapshot-blob', join(out, 'app.blob'), '--build-snapshot', join(out, 'snap-entry.cjs')], { stdio: 'inherit' })
  console.log('snapshot: ok')
} catch { console.log('snapshot: FAILED'); process.exit(1) }
