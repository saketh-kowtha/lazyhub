// Review Alpha gate (#295): the complete read-only maintainer journey, on real PTYs, with the fixture gh
// in test/support/gh-shim/alpha.mjs. No provider, App, MCP or AI configuration exists in any run.
//
// Flows (each has its own throwaway HOME, repository and stub `open`):
//   journey      first launch inside a repo (picker) -> Focus (footer names `g q queue`, T2 of #201) -> queue -> why -> evidence (1-4 sections, r) -> diff -> back
//                (row kept) -> queue keys -> find -> q -> PR list with the row popover open
//   boundary     approve / merge / request-changes / close / merged-filter keys, and approve / merge rebound to extra keys
//                in [actions.*] (a configured alias), in the queue, the evidence view and the read-only diff: no gh write,
//                no confirm dialog (with positive controls: the same keys open a dialog in the PR detail). Then the one
//                labelled way out, Enter `manage` in the evidence view, reaches the management PR detail; Esc returns to the queue row
//   narrow       the journey at 80x24 as a return launch (saved repository, no picker): every frame fits, nothing wraps
//   ascii        LANG=C at 120x30: the whole journey is ASCII; NO_COLOR is set in every flow, so no colour codes at all
//   outside      launched outside any git checkout (saved repository): the queue is account-wide, there is no repo scope
//   empty/auth/rate/sso/ghes   the queue's empty state and its day-one failures, each with the cause and the fix
//   hostile      GitHub text full of OSC 52 / OSC 8 / CSI / BEL / ESC reaches the terminal as none of them
//   start queue  [app].default_pane = "queue": plain lazyhub opens the queue; K / S / f on a row open collisions,
//                the story and why-red, Esc returns with the row kept; the blocking signal is on the sig line (#177)
//
// Waits are on screen text. No key is written before the app has put the terminal in raw mode: in cooked mode the
// kernel echoes it into whatever frame is being written (waitForRawMode). The only fixed pause is the short gap between the keys of a chord or burst, which
// the app must receive as separate key events; a busy app can still read a burst as one chunk, so a key that must
// arrive on its own after a burst waits for a probe key's effect first (s.settle). A negative assertion ("nothing happened") is ordered behind a
// positive probe key whose effect proves the earlier keys were handled.
import assert from 'assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { delimiter, join } from 'path'
import pty from 'node-pty'
import { removeTempDir, stopTerminal } from './cleanup.js'
import { nodePtyProblem, skipOrFail, TerminalScreen, waitForRawMode } from './fixtures.js'
import { installShim } from '../support/gh-shim/shim.mjs'
import { makeRepo } from '../support/launch-harness.mjs'
import { classifyGh } from '../../src/daemon/protocol.js'

const ROOT = new URL('../..', import.meta.url).pathname
const BIN = join(ROOT, 'dist', 'lazyhub.js')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const ptyProblem = nodePtyProblem(pty, ROOT)
if (ptyProblem) skipOrFail(`node-pty cannot spawn in this shell: ${ptyProblem}`)

async function waitUntil(check, label, timeoutMs = 10000) {
  const startedAt = Date.now()
  for (;;) {
    const verdict = check()
    if (verdict === true) return
    if (Date.now() - startedAt > timeoutMs) throw new Error(`alpha journey: timed out waiting for ${label}\n--- screen ---\n${verdict}`)
    await sleep(40)
  }
}

/** Start lazyhub inside a throwaway repository whose origin is acme/platform, with the alpha fixture gh. */
function start({ cols = 100, rows = 30, env = {}, saved = true, config = '', outside = false, origin = 'https://github.com/acme/platform.git' } = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-alpha-'))
  const bin = join(temp, 'bin')
  mkdirSync(bin, { recursive: true })
  installShim(bin, 'alpha')
  // The journey must never open a browser or touch the clipboard: stubs that record the call.
  const opened = join(temp, 'opened.log')
  for (const name of ['open', 'xdg-open', 'pbcopy']) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> ${JSON.stringify(opened)}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  // Outside a checkout the launch directory is a plain folder: no remote, and `gh repo view` fails there as it does for real.
  const cwd = outside ? join(temp, 'work', 'plain') : makeRepo(join(temp, 'work', 'platform'), { origin })
  if (outside) mkdirSync(cwd, { recursive: true })
  // A return launch has a saved repository (#290) and goes straight to Focus; a first launch shows the picker.
  if (saved || config) {
    mkdirSync(join(temp, '.config', 'lazyhub'), { recursive: true })
    writeFileSync(join(temp, '.config', 'lazyhub', 'lazyhub.toml'), `${saved ? '[defaults]\nrepo = "acme/platform"\n' : ''}${config}`)
  }
  const ghLog = join(temp, 'gh.log')
  writeFileSync(ghLog, '')
  const screen = new TerminalScreen(cols, rows)
  const s = { temp, screen, stream: '', opened, ghLog, term: null }
  s.term = pty.spawn(process.execPath, [BIN], {
    name: 'xterm-256color', cols, rows, cwd,
    env: {
      PATH: `${bin}${delimiter}${process.env.PATH}`, HOME: temp, XDG_CONFIG_HOME: join(temp, '.config'), USER: process.env.USER || 'lazyhub',
      TERM: 'xterm-256color', COLORTERM: 'truecolor', NO_COLOR: '1', LAZYHUB_NO_DAEMON: '1',
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', LAZYHUB_GH_LOG: ghLog, ...env,
    },
  })
  s.exited = new Promise(resolve => s.term.onExit(resolve))
  s.term.onData(data => { s.stream += data; screen.feed(data) })
  s.text = () => screen.text()
  s.showing = (re, want = true) => () => (re.test(screen.text()) === want ? true : screen.text())
  s.waitFor = (re, label, timeoutMs) => waitUntil(s.showing(re), label, timeoutMs)
  s.gone = (re, label) => waitUntil(s.showing(re, false), label)
  s.write = keys => s.term.write(keys)
  /** Keys written back to back reach Ink as ONE input string, so each key of a chord or a burst gets its own turn. */
  s.keys = async keys => { for (const ch of keys) { s.term.write(ch); await sleep(50) } }
  /**
   * Ink attaches its key handler after the first paint and drops keys sent before that, leaving no output
   * to wait on. `?` toggles the help overlay: re-send it until the overlay shows, then close it.
   */
  s.ready = async (first = /Focus|Review requested/) => {
    await s.waitFor(first, 'the first screen')
    await waitForRawMode(s.term, 'raw mode before the first key (a key echoed into the first frame widens it)')
    for (let attempt = 0; ; attempt += 1) {
      s.write('?')
      try { await waitUntil(s.showing(/Keyboard Reference/), 'help overlay', 2500); break } catch (error) { if (attempt >= 5) throw error }
    }
    // A `?` re-sent above can still be queued: read together with the Esc it swallows it, read after it it
    // reopens help. Esc on Focus does nothing, so close help until it stays closed.
    for (let attempt = 0; ; attempt += 1) {
      if (/Keyboard Reference/.test(screen.text())) s.write('\x1b')
      try {
        await waitUntil(s.showing(/Keyboard Reference/, false), 'help overlay closed', 2500)
        await s.waitFor(/Enter open|j\/k nav/, 'the pane footer is back')
        if (!/Keyboard Reference/.test(screen.text())) break
      } catch (error) { if (attempt >= 5) throw error }
    }
  }
  /** Re-send an idempotent key until the screen reacts: a freshly mounted pane may not have its handler yet. */
  s.sendUntil = async (keys, re, label) => {
    for (let attempt = 0; ; attempt += 1) {
      s.write(keys)
      try { await waitUntil(s.showing(re), label, 2500); return } catch (error) { if (attempt >= 4) throw error }
    }
  }
  /**
   * A busy app (a slow CI runner) can read several written keys as ONE chunk, and Ink 4 parses a chunk as one
   * key: "v<Esc>" is neither v nor Esc, so both are lost. Before a key that must arrive on its own (an Esc after
   * a burst), re-send a harmless probe until `read()` shows its effect: the app has then read every byte
   * written before the probe, so nothing is left for the next key to merge with.
   */
  s.settle = async (probe, read, label) => {
    const before = read()
    for (let attempt = 0; ; attempt += 1) {
      s.write(probe)
      try { await waitUntil(() => (read() !== before ? true : `${label}: still ${before}\n${screen.text()}`), label, 2500); return } catch (error) { if (attempt >= 4) throw error }
    }
  }
  /** Where the cursor of a row view (the evidence) is: the marked line's position and its label (values may tick). */
  s.selection = () => {
    const lines = screen.text().split('\n')
    const at = lines.findIndex(l => /^\s*>\s/.test(l))
    return at < 0 ? '' : `${at}:${lines[at].trim().slice(0, 24)}`
  }
  /** The evidence section heading the selected row sits under ("3 Checks"): the nearest heading above the `>` line. */
  s.sectionOfSelection = () => {
    const lines = screen.text().split('\n')
    const at = lines.findIndex(l => /^\s*>\s/.test(l))
    for (let i = at - 1; i >= 0; i -= 1) {
      const head = /^\s*(Attention|[1-4] (?:Conversation|Commits|Checks|Files changed)|Written by the author.*|Not read)\s*$/.exec(lines[i])
      if (head) return head[1]
    }
    return ''
  }
  /** Scroll a long view with j until a row is on screen (a short terminal shows only the top of the evidence). Each j is seen to land, so none is still queued when this returns. */
  s.scrollTo = async (re, label) => {
    for (let step = 0; step < 40 && !re.test(screen.text()); step += 1) await s.settle('j', s.selection, `${label}: j moves the cursor`)
    await s.waitFor(re, label)
  }
  /** g q. A chord swallowed whole (a pane still mounting) leaves Focus on screen, so it is sent again; a half-delivered one would quit the app, which fails loudly. */
  s.openQueue = async () => {
    for (let attempt = 0; ; attempt += 1) {
      await s.keys('gq')
      try { await waitUntil(s.showing(/Review queue/), 'the review queue', 3000); return } catch (error) { if (attempt >= 3) throw error }
    }
  }
  s.ghCalls = () => (existsSync(ghLog) ? readFileSync(ghLog, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [])
  s.quit = async () => {
    s.write('q')
    await Promise.race([s.exited, sleep(4000)])
  }
  s.close = async () => { await stopTerminal(s.term); removeTempDir(temp) }
  return s
}

// The group chips mark the current group with brackets; the row marker is the cursor.
// A count is printed with "+" while a search has pages not loaded yet (a lower bound, #177).
const START_GROUP = /\[\S+ Start \d+\+?\]/
const REVIEW_GROUP = /\[\S+ Review \d+\+?\]/
const cursorOn = id => new RegExp(`[▶>]\\s+\\S*${id}`)
const mutating = args => classifyGh(args) === 'write'
  || (args[0] === 'pr' && ['merge', 'review', 'close', 'edit', 'comment', 'ready', 'reopen'].includes(args[1]))
  || (args[0] === 'api' && args.some(a => /(^|[^A-Za-z])mutation\s*[({]/.test(a) || /^(-X|--method)$/i.test(a) || /^(POST|PUT|PATCH|DELETE)$/.test(a)))
const queueReads = s => s.ghCalls().filter(a => a[0] === 'api' && a.some(x => x.includes('reviewRequested: search')))
/** Strings only a confirm / write dialog would draw. */
const DIALOG = /Approve PR|Merge PR|Close PR|Request changes|Squash and merge|auto-merge|\(y\/n\)|Confirm|Are you sure/i

async function runJourney({ cols, rows, label, ascii = false, firstRun = false }) {
  const s = start({ cols, rows, env: ascii ? { LANG: 'C', LC_ALL: 'C' } : {}, saved: !firstRun })
  try {
    if (firstRun) {
      // First launch inside the repo, nothing named anywhere: the picker offers the launch directory's repository.
      await s.waitFor(/Pick a repository to open/, `${label}: the first-run repository list`)
      assert.match(s.text(), /acme\/platform\s+\(current directory\)/, `${label}: the picker offers the repository of the launch directory`)
      await waitForRawMode(s.term, 'raw mode before the first key (a key echoed into the picker frame garbles it)')
      // Keys sent before Ink attaches its handler are dropped: re-send Enter until Focus shows.
      for (let attempt = 0; ; attempt += 1) {
        s.write('\r')
        try { await waitUntil(s.showing(/Focus|Review requested/), 'Focus after one key', 2500); break } catch (error) { if (attempt >= 5) throw error }
      }
    }
    await s.ready()
    assert.match(s.text(), /acme\/platform/, `${label}: Focus shows the repository`)
    // First-run transition T2 (#201, docs/mockups/review-journey.md section 2): the screen the first run
    // lands on names the queue in its footer, at 80 columns too (o browser is dropped before it).
    await s.waitFor(/g q queue/, `${label}: the Focus footer names the review queue (T2)`)
    if (firstRun) assert.match(s.text(), /Enter open │ o browser │ g q queue/, `${label}: T2 hint follows o browser on the first-run landing screen`)

    // 1. Focus -> queue. Every row says why it is there; the strip repeats it for the cursor row.
    await s.openQueue()
    await s.waitFor(/scope: (repo|account)/, `${label}: the scope line`)
    // The header's scope text gives way to the freshness cell with a gap at every width (#201 polish).
    await s.waitFor(/Review queue .*updat/, `${label}: the queue header's freshness cell`)
    const queueHeader = s.text().split('\n').find(line => line.includes('Review queue')) || ''
    assert.match(queueHeader, /\S {2,}\S+ updat/, `${label}: a gap between the header's scope text and its freshness cell`)
    // Repository precedence decides the scope (#177 amendment, #643): a repository picked in the first-run flow
    // does not narrow the queue, so a first launch is account-wide; a return launch inside the clone takes its
    // repository from the directory and starts on it, with the account one key (s) away.
    if (firstRun) {
      assert.match(s.text(), /scope: account/, `${label}: a first launch (repository picked in the first-run flow) is account-wide`)
    } else {
      await s.waitFor(/scope: repo/, `${label}: a return launch inside the clone starts on its repository`)
      assert.match(s.text(), /scope: repo acme\/platform\b/, `${label}: the queue starts on exactly the launch repository`)
      await s.waitFor(/platform#412/, `${label}: the launch repository's rows`)
      assert.doesNotMatch(s.text(), /ledger#88/, `${label}: no other repository's PR is shown in the repo scope`)
      await s.sendUntil('s', /scope: account/, `${label}: s cycles the scope on to account`)
    }
    await s.waitFor(/platform#412/, `${label}: queue rows`)
    await s.waitFor(/ledger#88/, `${label}: second queue row`)
    const estimate = ascii ? /estimate 3 lines \. 1 file \. ~1 min \. 1 lockfile/ : /estimate 3 lines · 1 file · ~1 min · 1 lockfile/
    assert.match(s.text(), estimate, `${label}: review estimate excludes the lockfile`)
    const row = text => s.text().split('\n').find(l => l.includes(text)) || ''
    assert.match(row('platform#412'), cols < 100 ? /review requested/ : /review requested of you/, `${label}: the row names the attention reason`)
    assert.match(row('ledger#88'), cols < 100 ? /via/ : /via team @acme\/core/, `${label}: a team request is worded as unverified (the full wording is in the strip)`)
    await s.waitFor(/why\s+review requested of you/, `${label}: the why strip`)
    assert.match(s.text(), /scope: account.*read-only/, `${label}: the scope line says account-wide and read-only, also at 80 columns`)
    assert.doesNotMatch(s.text(), /focus\s+·|⟳ \d+s ago|⟳ just now/, `${label}: the bottom status line does not show the pane the queue was opened from`)
    await s.waitFor(/updated/, `${label}: the queue says how fresh it is`)

    // The queue opens on Start here (#177 phase 2): ranked, with the rank keys of the cursor row named.
    await s.waitFor(START_GROUP, `${label}: the queue opens on Start here`)
    await s.waitFor(/rank\s+\d+ of \d+: Needs you > review/, `${label}: the strip names the rank keys`)
    assert.match(s.text(), /NEEDS YOU \d+/, `${label}: Start here lists its sections`)

    // 2. Footer / help actions are live. ] and [ switch group, r refreshes, + loads the next page, o opens the browser.
    s.write(']')
    await s.waitFor(REVIEW_GROUP, `${label}: ] moves to the next group`)
    s.write('[')
    await s.waitFor(START_GROUP, `${label}: [ moves back`)
    const loads = queueReads(s).length
    s.write('r')
    await waitUntil(() => (queueReads(s).length > loads ? true : 'r did not refetch'), `${label}: r refetches the queue`)
    // A load key sent while the refresh is still in flight is ignored by design; + is safe to re-send.
    await s.sendUntil('+', /platform#77/, `${label}: + loads the next page`)
    s.write('o')
    await waitUntil(() => (existsSync(s.opened) && /pull\/\d+/.test(readFileSync(s.opened, 'utf8')) ? true : 'o did not call the (stub) browser opener'), `${label}: o opens the PR URL`)
    s.write('?')
    await s.waitFor(/Keyboard Reference/, `${label}: ? opens help`)
    // The queue's own keys come first, so even 80x24 lists them.
    for (const shown of [/Queue view/, /Enter\s+Open the selected/, /Next status/, /Cycle the queue/, /Load the next page/]) await s.waitFor(shown, `${label}: help lists ${shown}`)
    assert.doesNotMatch(s.text(), /Approve|Merge/, `${label}: the queue help advertises no write`)
    s.write('\x1b')
    await s.gone(/Keyboard Reference/, `${label}: help closes`)

    // 3. Cursor to the second row, open its evidence, come back to the same row.
    s.write('j')
    await s.waitFor(cursorOn('ledger#88'), `${label}: cursor on the second row`)
    await waitUntil(() => (/ledger#88.*(via|team)/.test(row('ledger#88')) ? true : row('ledger#88')), `${label}: the row is fully drawn`)
    const pickedRow = row('ledger#88')
    s.write('\r')
    await s.waitFor(/acme\/ledger#88/, `${label}: the evidence view of the picked PR`)
    await s.waitFor(/read-only/, `${label}: evidence view says read-only`)
    await s.waitFor(/back to queue/, `${label}: evidence footer names where Esc goes`)

    // 4. Partial evidence: freshness is stated, and what could not be read says unknown, not fine.
    // Sections are named like GitHub's tabs, numbered by the key that jumps to them (#127).
    await s.waitFor(/1 Conversation/, `${label}: the Conversation section`)
    await s.waitFor(/Attention/, `${label}: the attention section, first`)
    assert.match(s.text(), /review_requested\s+from review_requests: via team @acme\/core/, `${label}: the evidence gives the same attention reason as the queue row, with "via team"`)
    assert.doesNotMatch(s.text(), /no attention reason from the facts below/, `${label}: the evidence does not claim there is no attention reason`)
    assert.match(s.text(), /inspected [0-9a-f]{7}/, `${label}: the header names the inspected revision`)
    await s.scrollTo(/read\s+\d+s ago/, `${label}: the evidence says how old the read is`)
    assert.match(s.text(), /2 Commits/, `${label}: the revision rows sit under Commits`)
    await s.scrollTo(/Not read/, `${label}: the evidence lists what it could not read`)
    assert.match(s.text(), /files\s+\S{0,2}unknown \(gh: Something went wrong/, `${label}: the unreadable file list is labelled unknown, with the cause`)
    assert.doesNotMatch(s.text(), /no_test_files_changed/, `${label}: no file observation is invented when the list failed`)
    // The selected row is explained in plain words (#175).
    await s.waitFor(/why: /, `${label}: the selected row has a plain explanation`)
    // The evidence footer's own keys do what it says (#127, #175): Enter is labelled as the way into
    // management, 1-4 jump to the GitHub-named sections, r reads every fact again with the rows kept.
    await s.waitFor(/\[Enter\] manage/, `${label}: the footer labels Enter as the way into management`)
    // Every key's wait must be one the key itself can satisfy. scrollTo stops as soon as "Not read" is visible, which can
    // be with the cursor already on a Checks row: waiting for "3 Checks" is then true before `3` is handled, `2` follows
    // at once and a busy app reads "32" as one chunk that Ink drops (#872). Leave Checks first, so each wait is for a change.
    const leave = s.sectionOfSelection() === '1 Conversation' ? ['2', '2 Commits'] : ['1', '1 Conversation']
    s.write(leave[0])
    await waitUntil(() => (s.sectionOfSelection() === leave[1] ? true : `${s.sectionOfSelection() || 'no section'}\n${s.text()}`), `${label}: ${leave[0]} leaves the section the scroll stopped in`)
    for (const [key, section] of [['3', '3 Checks'], ['2', '2 Commits'], ['1', '1 Conversation']]) {
      s.write(key)
      await waitUntil(() => (s.sectionOfSelection() === section ? true : `${s.sectionOfSelection() || 'no section'}\n${s.text()}`), `${label}: ${key} jumps to ${section}`)
    }
    const evidenceReads = () => s.ghCalls().filter(a => a.some(x => x.includes('EvidenceFields'))).length
    const readsBefore = evidenceReads()
    s.write('r')
    await waitUntil(() => (evidenceReads() > readsBefore ? true : 'r did not read the evidence again'), `${label}: r reads the evidence again`)
    await s.waitFor(/1 Conversation/, `${label}: the rows stay on screen while the evidence is read again`)

    // 4b. Evidence -> read-only diff -> back: the same row is still selected (#127).
    const selectedRow = () => (s.text().split('\n').find(l => /^\s*>\s/.test(l)) || '').trim()
    const pickedEvidence = selectedRow()
    assert.ok(pickedEvidence, `${label}: a row is selected in the evidence view`)
    // Whichever PR the evidence shows (independent of the queue's default group and ranking).
    const shownPR = /Evidence\s+(\S+#\d+)/.exec(s.text())?.[1]
    assert.ok(shownPR, `${label}: the evidence header names its PR`)
    const evidenceHeader = new RegExp(`Evidence\\s+${shownPR.replace(/[.*+?^${}()|[\]\\/#-]/g, '\\$&')}`)
    s.write('d')
    await s.gone(evidenceHeader, `${label}: d opens the diff`)
    s.write('\x1b')
    await s.waitFor(evidenceHeader, `${label}: Esc leaves the diff for the evidence view`)
    await waitUntil(() => (selectedRow() === pickedEvidence ? true : `${selectedRow()}\n!= ${pickedEvidence}`), `${label}: the same evidence row is selected after the diff`)

    s.write('\x1b')
    await s.waitFor(/Review queue/, `${label}: Esc returns to the queue`)
    await s.waitFor(cursorOn('ledger#88'), `${label}: position kept`)
    await s.waitFor(START_GROUP, `${label}: group kept`)
    await waitUntil(() => (row('ledger#88') === pickedRow ? true : `${row('ledger#88')}\n!= ${pickedRow}`), `${label}: the same row is under the cursor after coming back`)
    assert.equal(queueReads(s).length, loads + 2, `${label}: coming back reuses the loaded rows (only r and + read the queue)`)

    // 4c. Find (/) over the loaded rows (#177): the box takes the typed text (no letter reaches the app),
    // Enter keeps the filter, Esc clears it. No gh call.
    await s.keys('/')
    await s.waitFor(/loaded match \S Enter keeps/, `${label}: / opens the find box`)
    await s.keys('ledger')
    await s.waitFor(/\/ ledger/, `${label}: the typed text is in the box`)
    s.write('\r')
    await s.waitFor(/find "ledger": \d+ of \d+ loaded match/, `${label}: Enter keeps the filter and says how many loaded rows match`)
    await s.waitFor(cursorOn('ledger#'), `${label}: the cursor is on a found row`)
    assert.doesNotMatch(s.text(), /platform#412/, `${label}: rows that do not match are hidden`)
    s.write('\x1b')
    await s.gone(/find "ledger"/, `${label}: Esc clears the filter`)
    await s.waitFor(/platform#412/, `${label}: every row is back`)
    assert.match(s.text(), /Review queue/, `${label}: clearing the filter does not leave the queue`)
    assert.equal(queueReads(s).length, loads + 2, `${label}: finding makes no gh call`)

    // 5. q leaves the queue for the pane it came from.
    s.write('q')
    await s.gone(/Review queue/, `${label}: the queue is closed`)
    await s.waitFor(/Focus|Review requested/, `${label}: q returns to the pane`)

    // 6. The PR list with the focused row's auto-popover open (its branch and checks drawn under the row). The frame
    // checks below then cover it too: nothing wider than 80 columns at 80x24, ASCII only under LANG=C at 120x30.
    await s.keys('gp')
    await s.waitFor(/feature\/pty (?:→|>) main/, `${label}: the PR list with the focused row's popover open`)

    // eslint-disable-next-line no-control-regex
    if (ascii) assert.doesNotMatch(s.text(), /[^\x00-\x7f]/, `${label}: LANG=C renders ASCII only`)
    // eslint-disable-next-line no-control-regex
    assert.doesNotMatch(s.stream, /\x1b\[(?:3[0-7]|9[0-7]|4[0-7]|38|48)[;0-9]*m/, `${label}: NO_COLOR emits no colour codes`)
    if (rows <= 24) {
      assert.equal(s.screen.wraps, 0, `${label}: nothing wider than ${cols} columns was written`)
      assert.ok(s.text().split('\n').every(l => [...l].length <= cols), `${label}: every row fits ${cols} columns`)
    }
    assert.deepEqual(s.ghCalls().filter(mutating), [], `${label}: the journey made no GitHub write`)
    await s.quit()
  } finally {
    await s.close()
  }
}

// A user who rebinds approve and merge to extra keys (Y, W) in [actions.*]: the review context must refuse the
// action, not just its default key (#295 reconciliation, "any configured alias").
const ALIAS_CONFIG = '[actions."pr.approve"]\nkeys = ["a", "Y"]\n\n[actions."pr.merge"]\nkeys = ["m", "W"]\n'

async function runBoundary() {
  const s = start({ config: ALIAS_CONFIG })
  try {
    await s.ready()
    // Positive controls: in the PR detail the default key and the configured alias do open a write dialog, so
    // DIALOG can see one and the alias is live.
    await s.keys('gp')
    await s.waitFor(/PTY harness fixture PR|Pull Requests/, 'the PR list')
    await s.sendUntil('\r', /Fixture body/, 'control: the PR detail')
    for (const key of ['a', 'Y', 'W']) {
      await s.sendUntil(key, DIALOG, `control: ${key} opens a write dialog in the PR detail`)
      s.write('\x1b')
      await s.gone(DIALOG, `control: the dialog opened by ${key} closes`)
    }

    await s.openQueue()
    await s.waitFor(/platform#412/, 'queue rows')
    // approve, merge, request changes, close, merged filter, auto-merge, comment, labels, edit, and the
    // configured approve / merge aliases: none may act.
    const KEYS = 'amxXMAcleYW'
    await s.keys(KEYS)
    // r (a refetch) seen in the gh log: the keys above were all read, so ] below arrives on its own.
    await s.settle('r', () => queueReads(s).length, 'the queue read the keys before r')
    // Probe: ] is handled by the queue only when no dialog took the keyboard, and its effect proves the keys above were consumed first.
    s.write(']')
    await s.waitFor(REVIEW_GROUP, 'the queue handled ] after the write keys (no dialog took the keyboard)')
    assert.doesNotMatch(s.text(), DIALOG, 'no confirm dialog is on screen in the queue')
    s.write('[')
    await s.waitFor(START_GROUP, 'back to the first group')

    // Evidence view: the same keys, then j (the cursor moves) proves they were consumed, and d opens the diff.
    s.write('\r')
    await s.waitFor(/acme\/platform#412/, 'the evidence view')
    await s.waitFor(/1 Conversation/, 'evidence rows')
    await s.keys(KEYS)
    await s.settle('j', s.selection, 'the evidence view read the keys before j')
    s.write('d')
    await s.gone(/Evidence\s+acme\/platform#412/, 'd opens the read-only diff')
    // Inside that diff the write, comment and AI keys do nothing (#127). Esc then reaching the evidence view
    // proves no dialog or composer took the keyboard (it would have consumed the Esc).
    // The diff cursor row carries ▶ (its text, not its line: a status message can push the rows down). The file
    // explorer is open by default on a wide terminal and sits to its left, so the marker follows the tree's │.
    // The unfocused tree's cursor is the hollow ▷, so ▶ is only ever the patch cursor.
    const diffCursor = () => { const l = s.text().split('\n').find(r => r.includes('▶')) || ''; return l.slice(l.indexOf('▶')).trim() }
    await s.waitFor(/q \/ Esc back/, 'the read-only diff footer')
    // The evidence it was opened from sits beside the patch: inspected head, freshness, unknowns (#127).
    await s.waitFor(/evidence\s+\S/, 'the evidence strip in the read-only diff')
    await s.waitFor(/▶/, 'the diff rows with the cursor')
    await s.waitFor(/CI 101/, 'both pages of check annotations')
    await s.keys(']e')
    await s.waitFor(/CI ! src\/retry[.]js:1 .*retry lint/, 'jump to the annotated head line')
    // The annotation gutter `!` sits right after the explorer's │ when the tree is open.
    assert.match(s.text(), /^(?:[^\n]*│)?!.*retry[(][)]/m)
    await s.keys('[e')
    await s.waitFor(/CI ! src\/retry[.]js:199/, 'previous wraps to a file note')
    await s.keys('gg')
    await s.waitFor(/▶/, 'back at the first row')
    await s.keys('amxcAvYW')
    // j moving the diff cursor shows the app read the keys above before it, so the Esc arrives alone.
    await s.settle('j', diffCursor, 'the diff read the keys before j')
    assert.doesNotMatch(s.text(), DIALOG, 'no confirm or review dialog in the read-only diff')
    s.write('\x1b')
    await s.waitFor(/Evidence\s+acme\/platform#412/, 'Esc leaves the diff for the evidence view')
    assert.doesNotMatch(s.text(), DIALOG, 'no confirm dialog is on screen in the evidence view')
    s.write('\x1b')
    await s.waitFor(/Review queue/, 'Esc returns to the queue')

    assert.deepEqual(s.ghCalls().filter(mutating), [], 'no gh write from any key')
    const reviewStream = s.stream.slice(s.stream.lastIndexOf('Review queue'))
    assert.doesNotMatch(reviewStream, /Approve PR|Merge PR|Close PR|Request changes/, 'no write dialog was ever drawn in the review context')

    // The one way out of the review context is labelled (#201 reconciliation): Enter `manage` in the evidence
    // view opens the management PR detail, where the write keys are offered again behind their confirm
    // dialog. Esc leaves management for the queue row the review started from.
    await s.waitFor(cursorOn('platform#412'), 'transition: the cursor is on the reviewed row')
    s.write('\r')
    await s.waitFor(/Evidence\s+acme\/platform#412/, 'transition: the evidence view')
    await s.waitFor(/\[Enter\] manage/, 'transition: the footer names Enter as the way into management')
    s.write('\r')
    await s.gone(/Evidence\s+acme\/platform#412/, 'transition: Enter leaves the evidence view')
    await s.waitFor(/Fixture body/, 'transition: the management PR detail')
    await s.waitFor(/a approve/, 'transition: the management detail offers its write keys')
    await s.sendUntil('a', DIALOG, 'transition: a opens the approve confirm dialog in management')
    s.write('\x1b')
    await s.gone(DIALOG, 'transition: the dialog closes without a write')
    s.write('\x1b')
    await s.waitFor(/Review queue/, 'transition: Esc from the management detail returns to the queue')
    await s.waitFor(cursorOn('platform#412'), 'transition: on the same row')
    assert.deepEqual(s.ghCalls().filter(mutating), [], 'no gh write: the confirm dialog was cancelled')
    await s.quit()
  } finally {
    await s.close()
  }
}

async function runQueueState({ name, env, expected, also = [], forbidden, failed = false, origin, cols }) {
  const s = start({ env, origin, cols })
  try {
    await s.ready()
    await s.openQueue()
    await s.waitFor(expected, `${name}: ${expected}`)
    for (const re of also) await s.waitFor(re, `${name}: ${re}`)
    if (forbidden) assert.doesNotMatch(s.text(), forbidden, `${name}: ${forbidden}`)
    // A read that failed is not still loading: the header says it was not read (#295).
    if (failed) assert.match(s.text(), /Review queue\s+not read/, `${name}: the header says the queue was not read, not "loading"`)
    assert.deepEqual(s.ghCalls().filter(mutating), [], `${name}: no GitHub write`)
    // The queue is still a working view: q goes back.
    s.write('q')
    await s.gone(/Review queue/, `${name}: q leaves the queue`)
    await s.quit()
  } finally {
    await s.close()
  }
}

// BEL, OSC 52, OSC 8, the planted cursor move, a bare ESC Z and the 8-bit C1 introducers. The inert words of the
// payload may stay visible: sanitize() turns the ESC byte into a picture, so the sequence can no longer act.
// eslint-disable-next-line no-control-regex
const RAW_CONTROL = /\x07|\x1b\](?:52|8);|\x1b\[999;999H|\x1bZ|\x9b|\x9d/
async function runHostile() {
  const s = start({ env: { LAZYHUB_ALPHA_HOSTILE: '1', LAZYHUB_GH_FAILED_CHECK: '1' } })
  try {
    await s.ready()
    await s.openQueue()
    await s.waitFor(/platform#412\s+Retry in/, 'the hostile queue rows render: the escapes are stripped, the words stay')
    await s.waitFor(/why\s+review requested/, 'the why strip')
    s.write('\r')
    await s.waitFor(/acme\/platform#412/, 'the hostile evidence view')
    await s.scrollTo(/src\/retry\.js/, 'the hostile file path')
    await s.scrollTo(/Written by the author/, 'the author-written section')
    s.write('\r') // full PR detail: branch name, labels, body
    await s.waitFor(/Body 412/, 'the hostile PR detail')
    await s.sendUntil('c', /\[Ctrl\+R\] re-run/, 'checks mode')
    await s.sendUntil('\r', /AssertionError|Failure excerpt/, 'the hostile failing-check log')
    // A last positive probe orders the scan behind every frame above: f switches the viewer to the full log.
    s.write('f')
    await s.gone(/Failure excerpt/, 'f switches the log viewer to the full log')
    assert.doesNotMatch(s.stream, RAW_CONTROL, 'no BEL, OSC 52, OSC 8, planted CSI or C1 control reached the terminal')
    assert.ok(s.stream.includes('LINK'), 'the hostile text was rendered (its visible words are on screen)')
    assert.ok(!existsSync(s.opened), 'nothing opened a browser or touched the clipboard')
    assert.deepEqual(s.ghCalls().filter(mutating), [], 'no GitHub write')
    await s.quit()
  } finally {
    await s.close()
  }
}

async function runOutside() {
  const s = start({ outside: true })
  try {
    await s.ready()
    await s.openQueue()
    // Launched outside a checkout, the saved repository does not narrow the queue (#177 amendment, #643).
    await s.waitFor(/scope: account/, 'outside: the queue is account-wide')
    await s.waitFor(/ledger#88/, 'outside: rows from every repository')
    assert.doesNotMatch(s.text(), /scope: repo/, 'outside: no repository scope without a launch repository')
    assert.match(s.text(), /platform#412/, 'outside: the saved repository is still in the account-wide rows')
    assert.deepEqual(s.ghCalls().filter(mutating), [], 'outside: no GitHub write')
    s.write('q')
    await s.gone(/Review queue/, 'outside: q leaves the queue')
    await s.quit()
  } finally {
    await s.close()
  }
}

async function runStartQueue() {
  const s = start({ config: '[app]\ndefault_pane = "queue"\n' })
  try {
    await s.ready(/Review queue/)
    assert.doesNotMatch(s.text(), /Review requested/, 'start queue: plain lazyhub opens the queue, not Focus')
    await s.waitFor(/platform#412/, 'start queue: the queue rows')
    await s.waitFor(cursorOn('platform#412'), 'start queue: the cursor on the first row')
    // #412 asks for octocat's review by name: the sig line cites the blocking signal (#177).
    await s.waitFor(/sig\s.*blocking @alice/, 'start queue: the blocking signal on the sig line')
    // #412's CI is green: f says why-red has nothing to explain and stays in the queue.
    s.write('f')
    await s.waitFor(/CI is not red on acme\/platform#412/, 'start queue: f on a green row explains why nothing opens')
    s.write('j')
    await s.waitFor(cursorOn('platform#409'), 'start queue: cursor on the red row')
    const row = () => s.text().split('\n').find(l => l.includes('platform#409')) || ''
    const views = [
      ['K', /Collisions for #409/, 'collisions'],
      ['S', /story for #409|story #409|Could not load the changed files|no changed files/, 'story'],
      ['f', /Why is CI red\? #409/, 'why-red'],
    ]
    for (const [k, shown, name] of views) {
      s.write(k)
      await s.waitFor(shown, `start queue: ${k} opens the ${name} of the cursor row`)
      await s.gone(/Review queue/, `start queue: the ${name} view replaces the queue`)
      s.write('\x1b')
      await s.waitFor(/Review queue/, `start queue: Esc from the ${name} returns to the queue`)
      await s.waitFor(cursorOn('platform#409'), `start queue: the row is kept after the ${name}`)
      await waitUntil(() => (/checks failing/.test(row()) ? true : row()), `start queue: the row is fully drawn after the ${name}`)
    }
    // q from a queue opened at startup goes to Focus.
    s.write('q')
    await s.gone(/Review queue/, 'start queue: q leaves the queue')
    await s.waitFor(/Focus|Review requested/, 'start queue: q lands on Focus')
    assert.deepEqual(s.ghCalls().filter(mutating), [], 'start queue: no GitHub write')
    await s.quit()
  } finally {
    await s.close()
  }
}

const started = Date.now()
const timed = async (name, run) => {
  const at = Date.now()
  await run()
  process.stdout.write(`  alpha ${name}: ${((Date.now() - at) / 1000).toFixed(1)}s\n`)
}
await timed('first launch 100x30', () => runJourney({ cols: 100, rows: 30, label: 'first launch 100x30', firstRun: true }))
await timed('read-only boundary', runBoundary)
await timed('narrow 80x24', () => runJourney({ cols: 80, rows: 24, label: 'narrow 80x24' }))
await timed('ascii 120x30', () => runJourney({ cols: 120, rows: 30, label: 'ascii 120x30', ascii: true }))
await timed('outside a checkout', runOutside)
await timed('empty queue', () => runQueueState({ name: 'empty queue', env: { LAZYHUB_ALPHA_QUEUE: 'empty' }, expected: /Nothing needs your attention here/ }))
await timed('auth failure', () => runQueueState({ name: 'auth failure', env: { LAZYHUB_ALPHA_QUEUE: 'auth' }, expected: /not signed in/i, also: [/Fix: gh auth login/], forbidden: /platform#412/, failed: true, cols: 140 }))
await timed('rate limit', () => runQueueState({ name: 'rate limit', env: { LAZYHUB_ALPHA_QUEUE: 'rate' }, expected: /rate limit/i, forbidden: /platform#412/, failed: true }))
await timed('SSO not authorized', () => runQueueState({ name: 'SSO not authorized', env: { LAZYHUB_ALPHA_QUEUE: 'sso' }, expected: /has not authorized your gh token \(SAML SSO\)/, also: [/Fix: gh auth refresh -h github\.com/], forbidden: /platform#412/, failed: true, cols: 140 }))
// GitHub Enterprise Server: the clone's remote and GH_HOST name the Enterprise host, and gh has no login for it.
await timed('GHES not signed in', () => runQueueState({
  name: 'GHES not signed in', env: { LAZYHUB_ALPHA_QUEUE: 'ghes', GH_HOST: 'ghe.acme.io' }, origin: 'https://ghe.acme.io/acme/platform.git',
  expected: /not signed in/i, also: [/Fix: gh auth login --hostname ghe\.acme\.io/], forbidden: /platform#412/, failed: true, cols: 140,
}))
await timed('display safety', runHostile)
await timed('start on the queue', runStartQueue)
process.stdout.write(`PTY Alpha journey passed in ${Math.round((Date.now() - started) / 1000)}s\n`)
