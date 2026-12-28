// What `action.yml` runs: installs the CLI of the action's own version, uploads or finds the build, and runs the flows.
//
// It adds nothing the CLI does not do. Its own part is what a workflow would otherwise repeat: a pinned install, globs,
// and the run's result as step outputs, which are set when the flows fail too.
//
// Node built-ins only: it runs from a checkout of this repository that has no node_modules.
import { spawn } from 'child_process'
import dns from 'dns/promises'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const EXIT_ERROR = 2
const SIGNALS = { SIGINT: 130, SIGTERM: 143 }
/** What the action sets itself, and what to do instead. Given twice, an option reaches the CLI as a list. */
const useInput = (name) => `Use the ${name} input instead of --${name} in options.`
const OWN_OPTIONS = {
  ...Object.fromEntries(['relay', 'token', 'build', 'device', 'dashboard-url'].map((name) => [`--${name}`, useInput(name)])),
  '--result': '--result cannot be used in options: read the action\'s outputs.',
  '--summary': '--summary cannot be used in options: the action writes the job summary.',
}

/** A problem to report in one line, with no stack trace. `code` is the step's exit code. */
class ActionError extends Error {
  constructor(message, code = EXIT_ERROR) {
    super(message)
    this.code = code
  }
}

const lines = (text) => text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '')

/** The inputs, trimmed. GitHub does not enforce `required`, and an unset secret or variable arrives as an empty string. */
export function readInputs(env) {
  const get = (name) => (env[`TAPFLOW_ACTION_${name}`] ?? '').trim()
  const inputs = {
    relay: get('RELAY'), appFile: get('APP_FILE'), build: get('BUILD'), label: get('LABEL'), status: get('STATUS'),
    platform: get('PLATFORM'), app: get('APP'), flows: lines(get('FLOWS')), device: get('DEVICE'), dashboardUrl: get('DASHBOARD_URL'), options: parseOptions(get('OPTIONS')),
  }
  const unset = 'is empty. If it comes from a secret, check that the secret is set; a pull request from a fork gets none.'
  if (!inputs.relay) throw new ActionError(`relay ${unset}`)
  if (!(env.TAPFLOW_TOKEN ?? '').trim()) throw new ActionError(`token ${unset}`)
  if (inputs.appFile && inputs.build) throw new ActionError('Give app-file or build, not both.')
  // Without a build the flows would run on whatever app the device has, and could pass on an old one.
  if (!inputs.appFile && !inputs.build) throw new ActionError('Give the build to test: app-file, or build with an ID or latest. Both are empty.')
  if (inputs.build && inputs.build !== 'latest' && !/^\d+$/.test(inputs.build)) {
    throw new ActionError(`build must be latest or a build ID (got ${JSON.stringify(inputs.build)}).`)
  }
  // Refused rather than ignored, as the CLI does: a filter that does nothing reads as one that matched.
  const unused = inputs.build === 'latest' ? [] : inputs.appFile ? ['platform', 'app'] : ['platform', 'app', 'label', 'status']
  for (const name of unused) {
    if (inputs[name]) throw new ActionError(`${name} has no use with ${inputs.appFile ? 'app-file' : 'a build ID'}.`)
  }
  // The CLI refuses it too, but only once the build is uploaded.
  if (inputs.dashboardUrl) {
    const url = URL.canParse(inputs.dashboardUrl) ? new URL(inputs.dashboardUrl) : null
    if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
      throw new ActionError('dashboard-url must be the address the dashboard opens at, such as https://tapflow.example.com, without a user name or password.')
    }
  }
  if (inputs.flows.length === 0) throw new ActionError('flows is empty.')
  return inputs
}

/** One option a line, its value being the rest of the line, so a value with spaces needs no quotes. Quotes around it are taken off. */
export function parseOptions(text) {
  return lines(text).filter((l) => !l.startsWith('#')).flatMap((line) => {
    const m = /^(--[a-z][a-z-]*)(?:(?:=|\s+)(.*))?$/.exec(line)
    if (!m) throw new ActionError(`options takes one option a line, such as --junit report.xml (got ${JSON.stringify(line)}).`)
    const [, name, value] = m
    if (Object.hasOwn(OWN_OPTIONS, name)) {
      throw new ActionError(OWN_OPTIONS[name])
    }
    if (value === undefined || value === '') return [name]
    if (/^(["'])(?:(?!\1).)*\1$/.test(value)) return [name, value.slice(1, -1)]
    // Two on a line, or a folded YAML block: the second would become part of the first one's value, and do nothing.
    if (/(?:^|\s)--[a-z]/.test(value)) throw new ActionError(`options takes one option a line (got ${JSON.stringify(line)}). Quote a value that holds " --".`)
    return [name, value]
  })
}

/** The files a list of paths and globs names, in order, each once. A line that names none is an error, not a shorter run. */
export function expand(patterns, what) {
  const found = patterns.flatMap((pattern) => {
    // A path that exists is that path, whatever characters are in it.
    if (fs.existsSync(pattern)) return [pattern]
    const matches = fs.globSync(pattern).sort()
    if (matches.length === 0) throw new ActionError(`No ${what} matches ${pattern}.`)
    return matches
  })
  // By where they are: `a.yaml` and `./a.yaml` are one flow.
  return [...new Map(found.map((f) => [path.resolve(f), f])).values()]
}

/**
 * What of the relay's address to keep out of the log beside the secret. GitHub masks the secret as it was typed,
 * `wss://host`, and a connection error names the host alone, or the IP address it resolved to. A local or one-word name
 * gives nothing away, and masking it would blank that word everywhere. Nor anything `dashboard-url` holds, which is there
 * to be shown: masking it would break the link.
 */
export async function hostsToMask(relay, dashboardUrl = '', lookup = dns.lookup) {
  let host
  // An address that is no URL is the CLI's to refuse.
  try { host = new URL(relay).hostname.replace(/^\[|\]$/g, '') } catch { return [] }
  // One that does not resolve has no address to show.
  const found = await lookup(host, { all: true }).catch(() => [])
  return [...new Set([host, ...found.map((a) => a.address)])].filter((h) => /[.:]/.test(h) && !/^(?:127(?:\.\d{1,3}){3}|::1)$/.test(h) && !dashboardUrl.toLowerCase().includes(h))
}

let child = null
let cancelled = null

/** Runs a program to its end and gives its exit code, and what it printed when `capture` is set. */
function run(command, args, { capture = false, ...options } = {}) {
  return new Promise((resolve, reject) => {
    if (cancelled) return reject(new ActionError('Cancelled.', SIGNALS[cancelled]))
    let stdout = ''
    child = spawn(command, args, { stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'], ...options })
    child.stdout?.setEncoding('utf8').on('data', (d) => { stdout += d })
    child.on('error', (e) => { child = null; reject(new ActionError(`Could not start ${command}: ${e.message}`)) })
    child.on('close', (code, signal) => { child = null; resolve({ code: code ?? SIGNALS[signal] ?? EXIT_ERROR, stdout }) })
  })
}

/** Installs the CLI into the job's temporary folder and gives the path of its entry file. The runner's own tapflow is not touched. */
async function installCli(version, tempDir) {
  const dir = path.join(tempDir, `tapflow-cli-${version}`)
  const bin = path.join(dir, 'node_modules', 'tapflow', 'bin', 'tapflow.js')
  const done = path.join(dir, '.installed')
  // A second use in the same job.
  if (fs.existsSync(done)) return bin
  fs.mkdirSync(dir, { recursive: true })
  // Or npm installs into the nearest folder above that has one.
  fs.writeFileSync(path.join(dir, 'package.json'), '{"private":true}\n')
  console.log(`::group::Install tapflow ${version}`)
  // No tapflow package needs an install script, so no dependency gets to run one next to the token either.
  const { code } = await run('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', `tapflow@${version}`], {
    cwd: dir,
    // npm is a .cmd file there, which only a shell starts. Every argument is ours.
    shell: process.platform === 'win32',
    env: { ...process.env, TAPFLOW_TOKEN: '' },
  })
  console.log('::endgroup::')
  if (code !== 0) throw new ActionError(`npm could not install tapflow@${version}.`, code === 130 || code === 143 ? code : EXIT_ERROR)
  fs.writeFileSync(done, '')
  return bin
}

function setOutput(name, value) {
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${String(value).replace(/[\r\n]/g, '')}\n`)
}

/** The run's result file, or null when it wrote none: a refused command line leaves none. */
function readResult(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

async function main() {
  // The version this action was tagged with, so a workflow that pins the action pins the CLI too.
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'packages/cli/package.json'), 'utf8'))
  const inputs = readInputs(process.env)
  for (const host of await hostsToMask(inputs.relay, inputs.dashboardUrl)) console.log(`::add-mask::${host}`)
  const flows = expand(inputs.flows, 'flow file')
  const appFiles = inputs.appFile ? expand([inputs.appFile], 'build file') : []
  if (appFiles.length > 1) throw new ActionError(`app-file matches ${appFiles.length} files: ${appFiles.join(', ')}.`)

  const tempDir = process.env.RUNNER_TEMP
  if (!tempDir) throw new ActionError('RUNNER_TEMP is not set: this script runs as a GitHub Actions step.')
  const bin = await installCli(version, tempDir)
  const cli = (args, options) => run(process.execPath, [bin, ...args], options)
  const given = (flag, value) => (value ? [flag, value] : [])

  let build = inputs.build
  if (build === '' || build === 'latest') {
    const { code, stdout } = await cli([
      'build', ...(inputs.appFile ? ['upload', ...appFiles] : ['latest']), '--relay', inputs.relay,
      ...given('--label', inputs.label), ...given('--status', inputs.status), ...given('--platform', inputs.platform), ...given('--app', inputs.app),
    ], { capture: true })
    if (code !== 0) throw new ActionError(inputs.appFile ? 'The build was not uploaded. The reason is above.' : 'No build was chosen. The reason is above.', code)
    build = stdout.trim()
  }
  setOutput('build-id', build)
  console.log(`build ${build}`)

  const resultDir = fs.mkdtempSync(path.join(tempDir, 'tapflow-result-'))
  const resultFile = path.join(resultDir, 'result.json')
  // Files first: an option that takes no value would swallow the one after it.
  const { code } = await cli([
    'flow', 'run', ...flows, '--relay', inputs.relay, '--build', build, '--result', resultFile, ...given('--device', inputs.device),
    ...given('--dashboard-url', inputs.dashboardUrl), ...given('--summary', process.env.GITHUB_STEP_SUMMARY), ...inputs.options,
  ])
  const result = readResult(resultFile)
  fs.rmSync(resultDir, { recursive: true, force: true })
  if (result) {
    setOutput('run-id', result.runId ?? '')
    setOutput('run-url', result.runUrl ?? '')
    for (const [key, name] of [['total', 'total'], ['passed', 'passed'], ['flaky', 'flaky'], ['failed', 'failed'], ['skipped', 'skipped'], ['notRun', 'not-run']]) {
      setOutput(name, result.flows[key])
    }
  }
  // `--help` among the options, for one: the CLI prints it, runs nothing and exits 0.
  if (code === 0 && !result) throw new ActionError('The run ended without a result, so no flow was checked.')
  return code
}

// Its tests import it, and nothing runs then. Said by `action.yml` rather than worked out from the paths: a mistake there
// would do nothing and exit 0.
if (process.argv.includes('--as-action')) {
  for (const signal of Object.keys(SIGNALS)) {
    process.on(signal, () => {
      cancelled = signal
      // On Windows the CLI has the console's Ctrl+C already, and `kill` would end it before it released the device.
      if (process.platform !== 'win32') child?.kill(signal)
    })
  }
  let code
  try {
    code = await main()
  } catch (e) {
    if (!(e instanceof ActionError)) console.error(e)
    const message = e.message.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
    console.log(`::error title=tapflow::${message}`)
    code = e instanceof ActionError ? e.code : EXIT_ERROR
  }
  setOutput('exit-code', code)
  process.exitCode = code
}
