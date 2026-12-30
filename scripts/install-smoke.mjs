// Installs packed tarballs with npm in a folder of its own, as a user does, and starts what came out of it.
//
//   node scripts/install-smoke.mjs <folder of .tgz files>
//
// For systems other than a Mac: the maintainers install on Macs, so a package that refuses another system is seen only
// here (`install` in ci.yml).
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const from = resolve(process.argv[2] ?? '')
const tarballs = readdirSync(from).filter((f) => f.endsWith('.tgz')).map((f) => join(from, f))
// Fewer, and npm would take the missing ones from the registry: the last release's, not these.
const PUBLISHED = 9
if (tarballs.length !== PUBLISHED) fail(`expected ${PUBLISHED} tarballs in ${from}, found ${tarballs.length}`)

function fail(why) {
  console.error(`✗ ${why}`)
  process.exit(1)
}

const dir = mkdtempSync(join(tmpdir(), 'tapflow-install-'))
// Or npm installs into the nearest folder above that has one.
writeFileSync(join(dir, 'package.json'), '{"private":true}\n')
const windows = process.platform === 'win32'
// npm is a .cmd file on Windows, which only a shell starts. No install scripts: none of our packages needs one.
const quoted = windows ? tarballs.map((f) => `"${f}"`) : tarballs
const npm = spawnSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', ...quoted], { cwd: dir, stdio: 'inherit', shell: windows })
if (npm.status !== 0) fail(`npm install exited with ${npm.status}`)

// The command npm made, which is what a person types.
const shim = join(dir, 'node_modules', '.bin', windows ? 'tapflow.cmd' : 'tapflow')
const version = spawnSync(windows ? `"${shim}"` : shim, ['--version'], { cwd: dir, encoding: 'utf8', shell: windows, timeout: 60_000 })
if (version.status !== 0 || !version.stdout.startsWith('tapflow/')) fail(`tapflow --version exited with ${version.status}\n${version.stdout}${version.stderr}`)
console.log(`✓ ${version.stdout.trim()}`)

const bin = join(dir, 'node_modules', 'tapflow', 'bin', 'tapflow.js')
const env = { ...process.env, TAPFLOW_HOME: dir, TAPFLOW_TOKEN: 'none' }
const freePort = () => new Promise((done) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(() => done(port))
  })
})

// `flow run` is what a CI job runs. With no relay there it has to say so and exit 2, not fail to load.
const flow = join(dir, 'flow.yaml')
writeFileSync(flow, 'name: Smoke\nsteps:\n  - launchApp\n')
const run = spawnSync(process.execPath, [bin, 'flow', 'run', flow, '--relay', `ws://127.0.0.1:${await freePort()}`], { cwd: dir, env, encoding: 'utf8', timeout: 60_000 })
if (run.status !== 2 || !run.stderr.includes('cannot connect to relay')) fail(`flow run exited with ${run.status}\n${run.stdout}${run.stderr}`)
console.log('✓ flow run loads')

const port = await freePort()
const relay = spawn(process.execPath, [bin, 'relay', 'start', '--port', String(port)], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] })
let said = ''
relay.stdout.on('data', (d) => { said += d })
relay.stderr.on('data', (d) => { said += d })
// An API answer, so the database opened too. 401: the token above is nobody's.
let status
for (const end = Date.now() + 30_000; Date.now() < end && relay.exitCode === null && status === undefined;) {
  status = await fetch(`http://127.0.0.1:${port}/api/v1/builds`, { headers: { authorization: 'Bearer none' }, signal: AbortSignal.timeout(5_000) }).then((r) => r.status, () => undefined)
  if (status === undefined) await new Promise((r) => setTimeout(r, 250))
}
relay.kill()
if (status !== 401) fail(`the relay answered ${status ?? 'nothing'}\n${said}`)
console.log('✓ relay start serves')
