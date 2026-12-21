// Reach parity for #1505 PR C: where the app observer says a touch meant for each element lands, against the XCUITest
// runner's `/reach`, on the same screen. The app's answer replaces the runner's only where they agree, so a difference
// this prints blocks the change that caused it; a target the app hands back (`runner`) is not compared, and is counted.
// Run on each Xcode the agent supports and on the screens the plan for #1505 names; the method is in
// packages/ios-agent/AGENTS.md, "The UI tree from inside the app".
//
//   pnpm --filter @tapflowio/ios-agent build
//   node scripts/ios-reach-parity.mjs --udid <udid> --bundle <id> [--launch] [--rounds 3] [--pause-ms 2000] [--max 60]
//
// The targets are every element of the observer's tree on the screen (up to `--max`), as a client would send them.
// Each round reads observer tree, observer reach, runner reach, observer tree, and compares only when the two trees
// agree. `--launch` is as in ios-tree-parity.mjs: the app relaunched with the observer injected and app accessibility
// on, put back at the end. Use a measurement-only simulator.

import { execFile as execFileCb } from 'node:child_process'
import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFile = promisify(execFileCb)
const ROOT = join(import.meta.dirname, '..')
const DIST = join(ROOT, 'packages/ios-agent/dist')
const DYLIB = join(ROOT, 'packages/ios-agent/bin/libtapflow-nethook.dylib')
/** Two points this close are one: the runner's is printed from XCTest's, the app's computed the same way. */
const SAME_POINT_PT = 0.6

function parseArgs(argv) {
  const opts = { rounds: 3, pauseMs: 2000, launch: false, max: 60 }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    const v = () => argv[++i]
    if (k === '--udid') opts.udid = v()
    else if (k === '--bundle') opts.bundle = v()
    else if (k === '--launch') opts.launch = true
    else if (k === '--rounds') opts.rounds = Number(v())
    else if (k === '--pause-ms') opts.pauseMs = Number(v())
    else if (k === '--max') opts.max = Number(v())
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

/** Whether the app's answer is the runner's: the same state, and for a reachable one the same point, frame and centre. */
function agrees(app, runner, size) {
  if (app.state !== runner.state) return false
  if (app.state === 'missing') return app.candidates === runner.candidates
  if (app.state !== 'reachable') return true
  const near = Math.abs(app.point[0] - runner.point[0]) * size.w < SAME_POINT_PT && Math.abs(app.point[1] - runner.point[1]) * size.h < SAME_POINT_PT
  const frame = ['x', 'y', 'width', 'height'].every((k) => Math.abs(app.frame[k] - runner.frame[k]) < 1e-4)
  return near && frame && app.atCentre === runner.atCentre
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const { XCUITreeReader } = await import(join(DIST, 'XCUITreeReader.js'))
  const { AppObserver } = await import(join(DIST, 'AppObserver.js'))
  const { observerTreeElements } = await import(join(DIST, 'observerTree.js'))
  const { observerReachResults } = await import(join(DIST, 'observerReach.js'))

  const observer = new AppObserver({ appRunning: async () => true })
  const dir = observer.dir(opts.udid)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  const prior = opts.launch ? await readAccessibility(opts.udid) : undefined
  const runner = new XCUITreeReader()
  const tree = async () => {
    const read = await observer.tree(opts.udid, opts.bundle)
    if (read.kind !== 'answer') return { read }
    const win = Array.isArray(read.nodes) ? read.nodes.find((n) => n?.y === 2 && Array.isArray(n.f))?.f : undefined
    return { read, elements: observerTreeElements(read.nodes)?.elements, size: win ? { w: Math.min(win[2], win[3]), h: Math.max(win[2], win[3]) } : undefined }
  }
  let compared = 0, differing = 0, answered = 0
  try {
    if (opts.launch) {
      await writeAccessibility(opts.udid, true)
      await simctl('terminate', opts.udid, opts.bundle).catch(() => {})
      await execFile('xcrun', ['simctl', 'launch', opts.udid, opts.bundle], {
        env: { ...process.env, SIMCTL_CHILD_DYLD_INSERT_LIBRARIES: DYLIB, SIMCTL_CHILD_TAPFLOW_OBSERVE_BUNDLE: opts.bundle },
      })
      await sleep(3000)
    }
    for (let round = 1; round <= opts.rounds; round++) {
      const first = await tree()
      if (!first.elements || !first.size) {
        console.log(`round ${round}: skipped — observer tree: ${first.read.kind}${first.read.why ? ` (${first.read.why})` : ''}`)
      } else {
        const targets = first.elements.slice(0, opts.max).map(({ role, rawRole, label, identifier, frame }) => ({
          role, ...(rawRole ? { rawRole } : {}), label, ...(identifier ? { identifier } : {}), frame,
        }))
        const t0 = performance.now()
        const fromApp = await observer.reach(opts.udid, opts.bundle, targets)
        const appMs = performance.now() - t0
        const t1 = performance.now()
        const fromRunner = await runner.reach(opts.udid, opts.bundle, targets)
        const runnerMs = performance.now() - t1
        const second = await tree()
        if (fromApp.kind !== 'answer') {
          console.log(`round ${round}: app ${fromApp.kind}${fromApp.why ? ` (${fromApp.why})` : ''} — every target the runner's`)
        } else if (JSON.stringify(second.elements) !== JSON.stringify(first.elements)) {
          console.log(`round ${round}: skipped — the screen moved`)
        } else {
          const app = observerReachResults(fromApp.results, targets.length)
          let same = 0, handed = 0
          const diffs = []
          app.forEach((a, i) => {
            if (a === undefined) { handed++; return }
            if (agrees(a, fromRunner[i], first.size)) same++
            else diffs.push({ target: targets[i], app: a, runner: fromRunner[i] })
          })
          compared++
          answered += same + diffs.length
          if (diffs.length) differing++
          console.log(`round ${round}: ${targets.length} targets — ${same} agree, ${handed} handed to the runner, ${diffs.length} DIFFER; app ${Math.round(appMs)} ms, runner ${Math.round(runnerMs)} ms`)
          for (const d of diffs) console.log('  ', JSON.stringify(d))
        }
      }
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
  console.log(`${compared} of ${opts.rounds} rounds compared, ${answered} answers from the app compared, ${differing} rounds with differences`)
  // No answer from the app compared is no evidence: every target handed back passes otherwise.
  process.exitCode = differing > 0 ? 1 : answered === 0 ? 2 : 0
}

main().catch((e) => {
  console.error(e)
  process.exitCode = 2
})
