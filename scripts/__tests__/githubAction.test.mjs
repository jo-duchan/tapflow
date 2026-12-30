// `action.yml` as a runner would run it: its own `env` mapping and `run` text under bash, with an `npm` and a `tapflow`
// that record what they were asked. What only a real runner shows is that its expressions evaluate as they are read here.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawn } from 'child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { createRequire } from 'module'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import { hostsToMask, parseOptions } from '../github-action.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const { parse } = createRequire(join(ROOT, 'packages/flow-runner/package.json'))('yaml')
const action = parse(readFileSync(join(ROOT, 'action.yml'), 'utf8'))
const step = action.runs.steps[0]
const VERSION = JSON.parse(readFileSync(join(ROOT, 'packages/cli/package.json'), 'utf8')).version

// The stand-in CLI. `FAKE_*` say how it answers; it logs its argv, and whether it saw the token.
const FAKE_CLI = `
const fs = require('fs')
const args = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args, token: process.env.TAPFLOW_TOKEN, secret: process.env.MY_SECRET }) + '\\n')
if (args[0] === 'build') {
  console.error('uploading...')
  if (process.env.FAKE_BUILD_EXIT) process.exit(Number(process.env.FAKE_BUILD_EXIT))
  console.log('42')
} else {
  const file = args[args.indexOf('--result') + 1]
  if (fs.existsSync(file)) throw new Error('an earlier result was left')
  const finish = (code) => {
    if (!process.env.FAKE_NO_RESULT) fs.writeFileSync(file, JSON.stringify({ exitCode: code, runId: process.env.FAKE_NO_RUN_ID ? null : 'run-1', runUrl: args.includes('--dashboard-url') ? 'https://qa.example.com/automation/runs/run-1' : null, flows: { total: 5, passed: 3, flaky: 1, failed: 1, skipped: 1, notRun: 0 } }))
    process.exit(code)
  }
  if (process.env.FAKE_WAIT) {
    process.on('SIGINT', () => finish(130))
    fs.writeFileSync(process.env.FAKE_WAIT, '')
    setInterval(() => {}, 1000)
  } else finish(Number(process.env.FAKE_RUN_EXIT || 0))
}
`
const FAKE_NPM = `#!/bin/sh
echo "$PWD|$*|token=$TAPFLOW_TOKEN" >> "$FAKE_NPM_LOG"
[ -z "$FAKE_NPM_EXIT" ] || exit "$FAKE_NPM_EXIT"
mkdir -p node_modules/tapflow/bin && cp "$FAKE_CLI" node_modules/tapflow/bin/tapflow.js
`

describe.skipIf(process.platform === 'win32')('the GitHub Action', () => {
  let dir
  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'tf-action-')))
    for (const d of ['bin', 'temp', 'work/.tapflow/flows']) mkdirSync(join(dir, d), { recursive: true })
    writeFileSync(join(dir, 'bin/npm'), FAKE_NPM)
    chmodSync(join(dir, 'bin/npm'), 0o755)
    writeFileSync(join(dir, 'cli.cjs'), FAKE_CLI)
    writeFileSync(join(dir, 'work/app.apk'), '')
    for (const f of ['b.yaml', 'a.yaml']) writeFileSync(join(dir, 'work/.tapflow/flows', f), '')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const start = (inputs, env = {}) => {
    const values = Object.fromEntries(Object.entries(action.inputs).map(([k, v]) => [k, inputs[k] ?? v.default ?? '']))
    const mapped = Object.fromEntries(Object.entries(step.env).map(([k, v]) => {
      const name = /^\$\{\{ inputs\.([a-z-]+) \}\}$/.exec(v)?.[1]
      if (!name || !(name in values)) throw new Error(`${k} is not an input: ${v}`)
      return [k, values[name]]
    }))
    writeFileSync(join(dir, 'step.sh'), step.run)
    writeFileSync(join(dir, 'output'), '')
    const proc = spawn('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', join(dir, 'step.sh')], {
      cwd: join(dir, 'work'),
      env: {
        PATH: `${join(dir, 'bin')}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: dir, ...env, ...mapped,
        GITHUB_ACTION_PATH: ROOT, GITHUB_OUTPUT: join(dir, 'output'), RUNNER_TEMP: join(dir, 'temp'),
        FAKE_LOG: join(dir, 'log'), FAKE_NPM_LOG: join(dir, 'npm.log'), FAKE_CLI: join(dir, 'cli.cjs'),
      },
    })
    let log = ''
    for (const s of [proc.stdout, proc.stderr]) s.on('data', (d) => { log += d })
    const done = new Promise((resolve) => proc.on('close', (code) => {
      const out = Object.fromEntries(readFileSync(join(dir, 'output'), 'utf8').split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
      // As the runner does: a step's outputs, through the action's own `outputs` map.
      const outputs = Object.fromEntries(Object.entries(action.outputs).map(([k, v]) => [k, out[/steps\.run\.outputs\.([a-z-]+) /.exec(v.value)[1]] ?? '']))
      const calls = existsSync(join(dir, 'log')) ? readFileSync(join(dir, 'log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []
      resolve({ code, log, outputs, calls })
    }))
    return { proc, done }
  }
  const run = (inputs, env) => start(inputs, env).done
  const base = { relay: 'wss://relay.example.com', token: 'tflw_pat_x' }

  it('uploads the build, runs the flows on it and gives the result as outputs', async () => {
    const r = await run({ ...base, 'app-file': '*.apk', label: '$(touch pwned) "main"', device: 'iPhone 16 Pro', options: '--junit out dir/report.xml\n\n# a note\n--no-reset\n' })
    expect(r.code).toBe(0)
    expect(r.calls.map((c) => c.args.map((a) => a.replace(/^.*\/temp\//, 'TEMP/').replace(/result-\w+/, 'result')))).toEqual([
      ['build', 'upload', 'app.apk', '--relay', base.relay, '--label', '$(touch pwned) "main"'],
      ['flow', 'run', '.tapflow/flows/a.yaml', '.tapflow/flows/b.yaml', '--relay', base.relay, '--build', '42', '--result', 'TEMP/tapflow-result/result.json',
        '--device', 'iPhone 16 Pro', '--junit', 'out dir/report.xml', '--no-reset'],
    ])
    expect(r.outputs).toEqual({ 'build-id': '42', 'run-id': 'run-1', 'run-url': '', 'exit-code': '0', total: '5', passed: '3', flaky: '1', failed: '1', skipped: '1', 'not-run': '0' })
    expect(readdirSync(join(dir, 'work')).sort()).toEqual(['.tapflow', 'app.apk'])
    expect(readdirSync(join(dir, 'temp'))).toEqual([`tapflow-cli-${VERSION}`])
  })

  it('writes the job summary, and links the run at the address it was given', async () => {
    const r = await run({ ...base, build: '7', 'dashboard-url': 'https://qa.example.com' }, { GITHUB_STEP_SUMMARY: join(dir, 'summary') })
    const { args } = r.calls[0]
    expect(args.slice(args.indexOf('--dashboard-url'))).toEqual(['--dashboard-url', 'https://qa.example.com', '--summary', join(dir, 'summary')])
    expect(r.outputs['run-url']).toBe('https://qa.example.com/automation/runs/run-1')
  })

  it('installs the version it was tagged with, in the temporary folder, without the token', async () => {
    await run({ ...base, build: '7' })
    const log = readFileSync(join(dir, 'npm.log'), 'utf8').trim()
    expect(log).toBe(`${join(dir, 'temp', `tapflow-cli-${VERSION}`)}|install --no-audit --no-fund --ignore-scripts tapflow@${VERSION}|token=`)
    await run({ ...base, build: '7' })
    expect(readFileSync(join(dir, 'npm.log'), 'utf8').trim()).toBe(log)
  })

  it('gives the CLI the token in the environment, never on its command line, and the step\'s own env', async () => {
    const r = await run({ ...base, build: 'latest' }, { MY_SECRET: 's' })
    expect(r.calls).toHaveLength(2)
    for (const c of r.calls) {
      expect(c.token).toBe(base.token)
      expect(c.secret).toBe('s')
      expect(c.args.join(' ')).not.toContain(base.token)
    }
  })

  it('finds the latest build by the filters, and uses an id as it is', async () => {
    const latest = await run({ ...base, build: 'latest', platform: 'ios', app: 'com.example.app', label: 'main', status: 'In Progress' })
    expect(latest.calls[0].args).toEqual(['build', 'latest', '--relay', base.relay, '--label', 'main', '--status', 'In Progress', '--platform', 'ios', '--app', 'com.example.app'])
    rmSync(join(dir, 'log'))
    const id = await run({ ...base, build: '7' })
    expect(id.calls).toHaveLength(1)
    expect(id.calls[0].args).toContain('7')
    expect(id.outputs['build-id']).toBe('7')
  })

  it.each([['1'], ['2']])('fails with the run\'s exit code %s and still gives the outputs', async (code) => {
    const r = await run({ ...base, build: '7' }, { FAKE_RUN_EXIT: code })
    expect(r.code).toBe(Number(code))
    expect(r.outputs).toMatchObject({ 'exit-code': code, 'run-id': 'run-1', failed: '1' })
  })

  it('gives an empty run id for a run that was not recorded, and no counts when the run wrote no result', async () => {
    expect((await run({ ...base, build: '7' }, { FAKE_NO_RUN_ID: '1' })).outputs['run-id']).toBe('')
    const r = await run({ ...base, build: '7' }, { FAKE_NO_RESULT: '1', FAKE_RUN_EXIT: '2' })
    expect(r.code).toBe(2)
    expect(r.outputs).toMatchObject({ 'build-id': '7', 'exit-code': '2', total: '', 'run-id': '' })
  })

  it('fails a run that exits 0 without a result, as --help does', async () => {
    const r = await run({ ...base, build: '7' }, { FAKE_NO_RESULT: '1' })
    expect(r.code).toBe(2)
    expect(r.log).toContain('no flow was checked')
    expect(r.outputs['exit-code']).toBe('2')
  })

  it.each([
    ['wss://relay.invalid.example:8443', '::add-mask::relay.invalid.example\n'],
    ['ws://192.168.0.10:4000', '::add-mask::192.168.0.10\n'],
    ['ws://[fd00::1]:4000', '::add-mask::fd00::1\n'],
    ['ws://localhost:4000', null],
    ['ws://127.0.0.1:4000', null],
    ['not a url', null],
  ])('masks the host of %s in the log before anything can print it', async (relay, line) => {
    const r = await run({ ...base, relay, build: '7' })
    expect(r.code).toBe(0)
    if (line) expect(r.log.startsWith(line)).toBe(true)
    else expect(r.log).not.toContain('add-mask')
  })

  it('runs no flow when the upload or the install fails', async () => {
    const upload = await run({ ...base, 'app-file': 'app.apk' }, { FAKE_BUILD_EXIT: '2' })
    expect(upload.code).toBe(2)
    expect(upload.calls).toHaveLength(1)
    expect(upload.outputs).toMatchObject({ 'build-id': '', 'exit-code': '2' })
    rmSync(join(dir, 'log'))
    rmSync(join(dir, 'temp'), { recursive: true })
    mkdirSync(join(dir, 'temp'))
    const install = await run({ ...base, build: '7' }, { FAKE_NPM_EXIT: '1' })
    expect(install.code).toBe(2)
    expect(install.log).toContain('npm could not install')
    expect(install.calls).toEqual([])
  })

  it('passes a cancel on to the run, waits for it, and exits as cancelled', async () => {
    const ready = join(dir, 'ready')
    const { proc, done } = start({ ...base, build: '7' }, { FAKE_WAIT: ready })
    while (!existsSync(ready)) await new Promise((r) => setTimeout(r, 20))
    // To the step's first process alone, as the runner sends it.
    proc.kill('SIGINT')
    const r = await done
    expect(r.code).toBe(130)
    expect(r.outputs).toMatchObject({ 'exit-code': '130', 'run-id': 'run-1' })
  })

  it.each([
    ['an unset relay secret', { relay: '' }, 'relay is empty'],
    ['an unset token secret', { token: '' }, 'token is empty'],
    ['no build', { build: '' }, 'Both are empty'],
    ['two builds', { 'app-file': 'app.apk' }, 'not both'],
    ['a build that is no id', { build: 'newest' }, 'latest or a build ID'],
    ['a filter with an id', { label: 'main' }, 'label has no use with a build ID'],
    ['a filter with a file', { build: '', 'app-file': 'app.apk', platform: 'ios' }, 'platform has no use with app-file'],
    ['a flow glob that matches nothing', { flows: '.tapflow/flows/*.yaml\nflows/*.yml' }, 'No flow file matches flows/*.yml'],
    ['a build glob that matches nothing', { build: '', 'app-file': '*.zip' }, 'No build file matches *.zip'],
    ['an option it sets itself', { options: '--result out.json' }, '--result cannot be used'],
    ['the summary option', { options: '--summary out.md' }, 'the action writes the job summary'],
    ['a dashboard address that is none', { 'dashboard-url': 'wss://relay.example.com' }, 'dashboard-url must be'],
    ['a dashboard address with a password', { 'dashboard-url': 'https://u:p@qa.example.com' }, 'without a user name or password'],
    ['an option that has an input', { options: '--device=Pixel' }, 'Use the device input'],
    ['two options on a line', { options: '--junit report.xml --fail-on-flaky' }, 'one option a line'],
    ['two quoted options on a line', { options: '--junit "a.xml" --include-tags "smoke"' }, 'one option a line'],
    ['two options, the first without a value', { options: '--fail-on-flaky --retries 2' }, 'one option a line'],
    ['an option line that is none', { options: 'report.xml' }, 'one option a line'],
  ])('stops with 2 before installing anything on %s', async (_, inputs, message) => {
    const r = await run({ ...base, build: '7', ...inputs })
    expect(r.code).toBe(2)
    expect(r.log).toContain('::error title=tapflow::')
    expect(r.log).toContain(message)
    expect(r.outputs['exit-code']).toBe('2')
    expect(existsSync(join(dir, 'npm.log'))).toBe(false)
  })

  it('runs a file once however many lines name it, in the order given', async () => {
    const r = await run({ ...base, build: '7', flows: '.tapflow/flows/b.yaml\n./.tapflow/flows/b.yaml\n.tapflow/flows/*.yaml' })
    expect(r.calls[0].args.slice(2, r.calls[0].args.indexOf('--relay'))).toEqual(['.tapflow/flows/b.yaml', '.tapflow/flows/a.yaml'])
  })

  it('refuses a build glob that matches two files', async () => {
    writeFileSync(join(dir, 'work/b.apk'), '')
    const r = await run({ ...base, 'app-file': '*.apk' })
    expect(r.code).toBe(2)
    expect(r.log).toContain('matches 2 files: app.apk, b.apk')
  })

  it('says how to get Node.js when the runner has none', async () => {
    writeFileSync(join(dir, 'step.sh'), step.run)
    expect(await bare()).toEqual({ code: 2, log: expect.stringContaining('Add actions/setup-node'), output: 'exit-code=2\n' })
  })

  it('says which Node.js it needs when the runner has an older one, before the script is read', async () => {
    writeFileSync(join(dir, 'bin/node'), '#!/bin/sh\n[ "$1" = --version ] && echo v12.22.9 && exit 0\n[ "$1" = -e ] && exit 1\necho "SyntaxError"; exit 1\n')
    chmodSync(join(dir, 'bin/node'), 0o755)
    writeFileSync(join(dir, 'step.sh'), step.run)
    const r = await bare()
    expect(r).toEqual({ code: 2, log: expect.stringContaining('This runner has v12.22.9'), output: 'exit-code=2\n' })
    expect(r.log).not.toContain('SyntaxError')
  })

  /** The step under a PATH that has only the test's own programs. */
  async function bare() {
    writeFileSync(join(dir, 'output'), '')
    const out = await new Promise((resolve) => {
      let log = ''
      const p = spawn('/bin/bash', [join(dir, 'step.sh')], { env: { PATH: join(dir, 'bin'), GITHUB_OUTPUT: join(dir, 'output') } })
      p.stdout.on('data', (d) => { log += d })
      p.on('close', (code) => resolve({ code, log, output: readFileSync(join(dir, 'output'), 'utf8') }))
    })
    return out
  }
})

describe('parseOptions', () => {
  it('takes the rest of the line as the value, with quotes around it taken off', () => {
    expect(parseOptions('--include-tags smoke, login\n--keep="push"\n--artifacts \'a --b\'\n--fail-on-flaky')).toEqual(['--include-tags', 'smoke, login', '--keep', 'push', '--artifacts', 'a --b', '--fail-on-flaky'])
  })
})

describe('hostsToMask', () => {
  const lookup = (...addresses) => async () => addresses.map((address) => ({ address }))
  it('gives the name and the addresses it resolves to, which a refused connection prints', async () => {
    expect(await hostsToMask('wss://relay.example.com', '', lookup('10.0.0.5', 'fd00::5'))).toEqual(['relay.example.com', '10.0.0.5', 'fd00::5'])
    expect(await hostsToMask('wss://127.example.com', '', lookup('10.0.0.5'))).toEqual(['127.example.com', '10.0.0.5'])
    expect(await hostsToMask('ws://mac:4000', '', lookup('192.168.0.7'))).toEqual(['192.168.0.7'])
  })
  it('gives no loopback address, and only the name when it does not resolve', async () => {
    expect(await hostsToMask('ws://localhost:4000', '', lookup('::1', '127.0.0.1'))).toEqual([])
    expect(await hostsToMask('wss://relay.example.com', '', async () => { throw new Error('ENOTFOUND') })).toEqual(['relay.example.com'])
  })
})

describe('hostsToMask with a dashboard-url', () => {
  const lookup = async () => [{ address: '10.0.0.5' }]
  it('leaves out what the link has to show, and still masks the rest', async () => {
    expect(await hostsToMask('wss://relay.example.com', 'https://Relay.example.com', lookup)).toEqual(['10.0.0.5'])
    expect(await hostsToMask('ws://10.0.0.5:4000', 'http://10.0.0.5:4000', lookup)).toEqual([])
    expect(await hostsToMask('wss://relay.example.com', 'https://qa.example.com', lookup)).toEqual(['relay.example.com', '10.0.0.5'])
  })
})

describe('action.yml', () => {
  it('passes every input on as a variable, and puts none in the script', () => {
    expect(Object.values(step.env).map((v) => /inputs\.([a-z-]+)/.exec(v)[1]).sort()).toEqual(Object.keys(action.inputs).sort())
    expect(step.run).not.toContain('${{')
  })
})
