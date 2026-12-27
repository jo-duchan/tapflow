#!/usr/bin/env node
// Replay the sample apps' flows through a running relay and compare each exit code with the one it has to give.
// Flows under flows/must-fail/ have to exit 1: a suite of passing flows cannot tell a working check from one that
// never looks. They also have to say why: exit 1 is what a missed tap on the way gives too, and then the assertion the
// flow exists for never ran. No flow expects exit code 2 (environment), so a broken Mac does not read as a caught bug;
// only the check at the end, which names a device that does not exist, does.
//
//   TAPFLOW_TOKEN=… node playground/sample-apps/check-flows.mjs --platform ios --device <name> [--relay ws://…] [--out <dir>]
//
// --no-network leaves out the flows that take the device offline, for a Mac without tapflow's network extension.
import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const here = path.dirname(fileURLToPath(import.meta.url))
const { values: opts } = parseArgs({
  options: {
    platform: { type: 'string' },
    device: { type: 'string' },
    relay: { type: 'string', default: 'ws://localhost:4000' },
    builds: { type: 'string', default: path.join(here, '../test-builds') },
    out: { type: 'string', default: '.tapflow/artifacts/check-flows' },
    'no-network': { type: 'boolean', default: false },
  },
})
const token = process.env.TAPFLOW_TOKEN
const APPS = { ios: ['sample-uikit.app.zip', 'sample-swiftui.app.zip'], android: ['sample-compose.apk'] }
if (!token || !opts.device || !Object.hasOwn(APPS, opts.platform ?? '')) {
  console.error('needs TAPFLOW_TOKEN, --platform ios|android and --device <name>')
  process.exit(2)
}

const PASS = ['gestures.yaml', 'orientation.yaml', 'form.yaml', 'switches.yaml']
/** Each with the text its log has to hold. */
const MUST_FAIL = {
  'must-fail/missing-element.yaml': 'no element matched id="form.does-not-exist"',
  'must-fail/untouched-button.yaml': 'no element matched label="tapped:form.submit"',
  'must-fail/wrong-switch-state.yaml': 'id="form.notify" is on, and did not turn off',
  'must-fail/wrong-switch-effect.yaml': 'the touch was sent, but "tapped:form.submit" did not appear',
}
const SKIP = { 'posture.yaml': 'needs a foldable' }
if (opts.platform === 'android') PASS.push('android-back.yaml')
else SKIP['android-back.yaml'] = 'Android only'
if (opts['no-network']) SKIP['network.yaml'] = SKIP['must-fail/offline-request.yaml'] = '--no-network'
else {
  PASS.push('network.yaml')
  MUST_FAIL['must-fail/offline-request.yaml'] = 'no element matched label="tapped:net.ok"'
}

const known = new Set([...PASS, ...Object.keys(MUST_FAIL), ...Object.keys(SKIP)])
const unlisted = readdirSync(path.join(here, 'flows'), { recursive: true }).filter((f) => /\.ya?ml$/.test(f) && !known.has(f))
if (unlisted.length) {
  console.error(`not listed in check-flows.mjs, so nothing would run them: ${unlisted.join(', ')}`)
  process.exit(2)
}
for (const [file, why] of Object.entries(SKIP)) console.log(`skip ${file}: ${why}`)

const cli = path.join(here, '../../packages/cli/bin/tapflow.js')
mkdirSync(opts.out, { recursive: true })

async function upload(file) {
  const body = new FormData()
  body.append('file', new Blob([readFileSync(path.join(opts.builds, file))]), file)
  const res = await fetch(`${opts.relay.replace(/^ws/, 'http')}/api/v1/builds`, {
    method: 'POST', headers: { authorization: `Bearer ${token}` }, body,
  })
  if (!res.ok) throw new Error(`upload of ${file}: ${res.status} ${await res.text()}`)
  return (await res.json()).id
}

/** One flow in one CLI run, so each has an exit code of its own. */
function run(name, args) {
  return new Promise((resolve) => {
    const started = Date.now()
    let log = ''
    const child = spawn(process.execPath, [cli, 'flow', 'run', ...args, '--relay', opts.relay, '--artifacts', path.join(opts.out, name)], { env: process.env })
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { log += d })
    child.on('close', (code) => {
      writeFileSync(path.join(opts.out, `${name}.log`), log)
      resolve({ code, seconds: ((Date.now() - started) / 1000).toFixed(1), log })
    })
  })
}

const results = []
async function check(name, expected, args, reason = '') {
  const { code, seconds, log } = await run(name, args)
  const ok = code === expected && log.includes(reason)
  results.push({ name, expected, code, ok, seconds: Number(seconds) })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}  exit ${code}, expected ${expected}  ${seconds}s`)
  if (code === expected && !ok) console.log(`     the right exit code for another reason: its log does not say ${reason}`)
  if (!ok) console.log(log.trimEnd().split('\n').slice(-25).map((l) => `     ${l}`).join('\n'))
}

for (const app of APPS[opts.platform]) {
  const build = String(await upload(app))
  const stem = app.split('.')[0]
  const replay = (file, expected, reason) => check(`${stem}-${path.basename(file, '.yaml')}`, expected,
    [path.join(here, 'flows', file), '--build', build, '--device', opts.device], reason)
  for (const file of PASS) await replay(file, 0)
  for (const [file, reason] of Object.entries(MUST_FAIL)) await replay(file, 1, reason)
}
await check(`${opts.platform}-no-such-device`, 2, [path.join(here, 'flows/form.yaml'), '--device', 'no-such-device'], 'device "no-such-device" not found')

writeFileSync(path.join(opts.out, 'results.json'), `${JSON.stringify(results, null, 2)}\n`)
const wrong = results.filter((r) => !r.ok)
console.log(`\n${results.length - wrong.length}/${results.length} as expected`)
process.exit(wrong.length ? 1 : 0)
