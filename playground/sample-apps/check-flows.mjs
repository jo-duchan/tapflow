#!/usr/bin/env node
// Replay the sample apps' flows through a running relay and compare each exit code with the one it has to give.
// Flows under flows/must-fail/ have to exit 1: a suite of passing flows cannot tell a working check from one that
// never looks. Exit code 2 (environment) is never what a flow expects, so a broken Mac does not read as a caught bug.
//
//   TAPFLOW_TOKEN=… node playground/sample-apps/check-flows.mjs --platform ios --device <name> [--relay ws://…] [--out <dir>]
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
    out: { type: 'string', default: '.tapflow/check-flows' },
  },
})
const token = process.env.TAPFLOW_TOKEN
const APPS = { ios: ['sample-uikit.app.zip', 'sample-swiftui.app.zip'], android: ['sample-compose.apk'] }
if (!token || !opts.device || !APPS[opts.platform]) {
  console.error('needs TAPFLOW_TOKEN, --platform ios|android and --device <name>')
  process.exit(2)
}

const PASS = ['gestures.yaml', 'orientation.yaml', 'form.yaml', ...(opts.platform === 'android' ? ['android-back.yaml'] : [])]
const MUST_FAIL = ['must-fail/missing-element.yaml', 'must-fail/untouched-button.yaml']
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
async function check(name, expected, args) {
  const { code, seconds, log } = await run(name, args)
  results.push({ name, expected, code, seconds: Number(seconds) })
  console.log(`${code === expected ? 'ok  ' : 'FAIL'} ${name}  exit ${code}, expected ${expected}  ${seconds}s`)
  if (code !== expected) console.log(log.trimEnd().split('\n').slice(-25).map((l) => `     ${l}`).join('\n'))
}

for (const app of APPS[opts.platform]) {
  const build = String(await upload(app))
  const stem = app.split('.')[0]
  for (const [files, expected] of [[PASS, 0], [MUST_FAIL, 1]]) {
    for (const file of files) {
      const name = `${stem}-${path.basename(file, '.yaml')}`
      await check(name, expected, [path.join(here, 'flows', file), '--build', build, '--device', opts.device])
    }
  }
}
await check(`${opts.platform}-no-such-device`, 2, [path.join(here, 'flows/form.yaml'), '--device', 'no-such-device'])

writeFileSync(path.join(opts.out, 'results.json'), `${JSON.stringify(results, null, 2)}\n`)
const wrong = results.filter((r) => r.code !== r.expected)
console.log(`\n${results.length - wrong.length}/${results.length} as expected`)
process.exit(wrong.length ? 1 : 0)
