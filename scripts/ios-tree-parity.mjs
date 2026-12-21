// Tree parity for #1505: the UI tree the app observer reads from inside the app against the XCUITest runner's, on the
// same screen. The observer's tree replaces the runner's only where the two agree element for element, so any
// difference this prints blocks the change that caused it. Run on each Xcode the agent supports (MacBook 26.x, Mac
// mini 27.x) and on the screens the plan names; the method is in packages/ios-agent/AGENTS.md, "The UI tree from inside
// the app".
//
//   pnpm --filter @tapflowio/ios-agent build
//   node scripts/ios-tree-parity.mjs --udid <udid> --bundle <id> [--launch] [--rounds 5] [--pause-ms 2000] [--out f.json]
//
// `--launch` relaunches the app with the observer injected (its own environment only, nothing device-wide) and app
// accessibility on, which a running app reads only at launch; the value it replaced is put back at the end. Without
// it the app must already run with both, as an agent's armed boot leaves it. Each round reads observer, runner,
// observer and compares only when the two observer reads agree, so a screen still moving is skipped, not reported.
// Use a measurement-only simulator: navigate between rounds by hand, or leave one screen up.

import { execFile as execFileCb } from 'node:child_process'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFile = promisify(execFileCb)
const ROOT = join(import.meta.dirname, '..')
const DIST = join(ROOT, 'packages/ios-agent/dist')
const DYLIB = join(ROOT, 'packages/ios-agent/bin/libtapflow-nethook.dylib')

function parseArgs(argv) {
  const opts = { rounds: 5, pauseMs: 2000, launch: false }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    const v = () => argv[++i]
    if (k === '--udid') opts.udid = v()
    else if (k === '--bundle') opts.bundle = v()
    else if (k === '--launch') opts.launch = true
    else if (k === '--rounds') opts.rounds = Number(v())
    else if (k === '--pause-ms') opts.pauseMs = Number(v())
    else if (k === '--out') opts.out = v()
    else throw new Error(`unknown argument ${k}`)
  }
  if (!opts.udid || !opts.bundle) throw new Error('--udid and --bundle are required')
  return opts
}

const simctl = (...args) => execFile('xcrun', ['simctl', ...args], { timeout: 30_000 })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function readAccessibility(udid) {
  try {
    const { stdout } = await simctl('spawn', udid, 'defaults', 'read', 'com.apple.Accessibility', 'ApplicationAccessibilityEnabled')
    return stdout.trim() === '1'
  } catch {
    return null
  }
}

async function writeAccessibility(udid, value) {
  if (value === null) await simctl('spawn', udid, 'defaults', 'delete', 'com.apple.Accessibility', 'ApplicationAccessibilityEnabled').catch(() => {})
  else await simctl('spawn', udid, 'defaults', 'write', 'com.apple.Accessibility', 'ApplicationAccessibilityEnabled', '-bool', value ? 'true' : 'false')
}

/** Element by element, in order: the observer's list must be the runner's. */
function compare(runner, observer) {
  const diffs = []
  const n = Math.max(runner.length, observer.length)
  for (let i = 0; i < n; i++) {
    const a = runner[i] ? JSON.stringify(runner[i]) : undefined
    const b = observer[i] ? JSON.stringify(observer[i]) : undefined
    if (a !== b) diffs.push({ index: i, runner: runner[i] ?? null, observer: observer[i] ?? null })
  }
  return diffs
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const { XCUITreeReader } = await import(join(DIST, 'XCUITreeReader.js'))
  const { AppObserver } = await import(join(DIST, 'AppObserver.js'))
  const { observerTreeElements, turnOfOrientation } = await import(join(DIST, 'observerTree.js'))

  const observer = new AppObserver({ appRunning: async () => true })
  const dir = observer.dir(opts.udid)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)

  const prior = opts.launch ? await readAccessibility(opts.udid) : undefined
  const runner = new XCUITreeReader()
  const observed = async () => {
    const t0 = performance.now()
    const read = await observer.tree(opts.udid, opts.bundle)
    const ms = performance.now() - t0
    if (read.kind !== 'answer') return { ms, read }
    const turn = turnOfOrientation(read.orientation)
    return { ms, read, turn, tree: observerTreeElements(read.nodes) }
  }
  const results = []
  try {
    // Inside the try: a launch that fails still has the setting it changed put back.
    if (opts.launch) {
      await writeAccessibility(opts.udid, true)
      await simctl('terminate', opts.udid, opts.bundle).catch(() => {})
      await execFile('xcrun', ['simctl', 'launch', opts.udid, opts.bundle], {
        env: { ...process.env, SIMCTL_CHILD_DYLD_INSERT_LIBRARIES: DYLIB, SIMCTL_CHILD_TAPFLOW_OBSERVE_BUNDLE: opts.bundle },
      })
      await sleep(3000)
    }
    for (let round = 1; round <= opts.rounds; round++) {
      const first = await observed()
      const t0 = performance.now()
      const fromRunner = await runner.readWithTurn(opts.udid, opts.bundle).catch((e) => ({ error: e.message }))
      const runnerMs = performance.now() - t0
      const second = await observed()
      const row = { round, observerMs: Math.round(first.ms), runnerMs: Math.round(runnerMs) }
      if (!first.tree || !second.tree) {
        const failed = first.tree ? second : first
        const why = failed.read.kind !== 'answer' ? `${failed.read.kind}${failed.read.why ? ` (${failed.read.why})` : ''}`
          : 'no window, or a web page in view'
        row.skipped = `observer ${first.tree ? 'second' : 'first'} read: ${why}`
      } else if (JSON.stringify(first.tree.elements) !== JSON.stringify(second.tree.elements)) {
        row.skipped = 'screen moved between the observer reads'
      } else if (fromRunner.error) {
        row.skipped = `runner: ${fromRunner.error}`
      } else {
        row.elements = fromRunner.elements.length
        row.diffs = compare(fromRunner.elements, first.tree.elements)
        if (fromRunner.interfaceTurn !== first.turn) row.diffs.push({ interfaceTurn: { runner: fromRunner.interfaceTurn, observer: first.turn } })
        if (Math.abs((fromRunner.aspect ?? 0) - first.tree.aspect) > 1e-9) row.diffs.push({ aspect: { runner: fromRunner.aspect, observer: first.tree.aspect } })
      }
      results.push(row)
      const verdict = row.skipped ? `skipped: ${row.skipped}` : row.diffs.length === 0 ? `identical (${row.elements} elements)` : `${row.diffs.length} DIFFERENCES`
      console.log(`round ${round}: observer ${row.observerMs} ms, runner ${row.runnerMs} ms — ${verdict}`)
      for (const d of row.diffs ?? []) console.log('  ', JSON.stringify(d))
      if (round < opts.rounds) await sleep(opts.pauseMs)
    }
  } finally {
    runner.stop()
    if (opts.launch) {
      // The runner's test session writes app accessibility off 0.35–0.4 s after it ends (packages/ios-agent/AGENTS.md),
      // and stop() does not wait for that: put the value back after it, and check it held.
      await sleep(1500)
      await writeAccessibility(opts.udid, prior)
      await sleep(1000)
      if ((await readAccessibility(opts.udid)) !== prior) await writeAccessibility(opts.udid, prior)
    }
  }
  if (opts.out) writeFileSync(opts.out, JSON.stringify(results, null, 2))
  const compared = results.filter((r) => !r.skipped)
  const differing = compared.filter((r) => r.diffs.length > 0)
  console.log(`${compared.length} of ${results.length} rounds compared, ${differing.length} with differences`)
  process.exitCode = differing.length > 0 ? 1 : compared.length === 0 ? 2 : 0
}

main().catch((e) => {
  console.error(e)
  process.exitCode = 2
})
