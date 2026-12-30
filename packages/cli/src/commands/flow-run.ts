import fs from 'fs'
import path from 'path'
import {
  parseFlow,
  runFlow,
  toJUnitXml,
  toJUnitXmlSuites,
  RelayClient,
  RelayDriver,
  VideoTap,
  resolveToken,
  tokenRefusal,
  runningInCI,
  withoutRelayAddress,
  isEligible,
  lookupBuild,
  refusedFlow,
  missingSecret,
  missingSecretMessage,
  unavailableButton,
  unavailableButtonMessage,
  parseTagList,
  retryAdmission,
  admissionRefusalOf,
  leasedSessionOf,
  parseServiceTier,
  describeConnectError,
  describeLoad,
  outcomeOf,
  startsCleared,
  type AdmissionReason,
  type BootOutcome,
  type ServiceTier,
  type EligibilityTarget,
  type SkippedFlow,
  type Flow,
  type FlowResult,
  type AttemptedFlow,
  type EngineOptions,
  type DeviceInfo,
  type JUnitSuite,
  type Lease,
} from '@tapflowio/flow-runner'
import { runAttempts } from '../lib/attempts.js'
import { ciContext } from '../lib/ci.js'
import { RESETTABLE_APP_ID } from '@tapflowio/agent-core/utils'
import { RunRecorder, type FlowReport } from '../lib/runRecorder.js'
import { runSummary } from '../lib/runSummary.js'
import { VideoLane } from '../lib/videoLane.js'

export interface FlowRunOptions {
  relay?: string
  token?: string
  session?: string
  device?: string
  build?: number
  install?: boolean
  junit?: string
  /** Where to write `RunResult`, for a CI step that acts on the run rather than reads it. */
  result?: string
  /** A Markdown file the results are added to, for a CI job's summary page. */
  summary?: string
  /** The dashboard's address, for the link to the run's page. Given, the link is printed in CI too: naming the address
   *  here is the choice to show it. */
  dashboardUrl?: string
  artifacts?: string
  timeout?: number
  /** How long to wait for a Mac that is busy booting another device, in seconds. */
  admissionTimeout?: number
  /** The services the device boots with (`stock`, `lean`, `slim`), and the features kept on under it. */
  serviceTier?: string
  keep?: string
  /** `--no-record` sets it false. */
  record?: boolean
  /** `--no-reset` sets it false. */
  reset?: boolean
  /** Comma-separated, as typed. */
  includeTags?: string
  excludeTags?: string
  /** Share the flows across this many devices the relay chooses (`device:lease`). */
  parallel?: number
  /** How many times a flow that failed on the app is run again, and whether a pass on a retry fails the run. */
  retries?: number
  failOnFlaky?: boolean
  /** The platform of a `--parallel` run without `--build`; with one, the relay reads the build's. */
  platform?: string
  /** Environment variables an `inputText: { secret }` step may type. Only these: the rest of the environment holds
   *  the relay token and CI's other secrets, and a flow is a file anyone with the repo can change. */
  secret?: string[]
}

// Exit codes are part of the CI contract: 0 = all flows passed,
// 1 = at least one flow failed, 2 = environment/config error,
// 130 / 143 = cancelled by SIGINT / SIGTERM (128 + the signal, what a shell reports for a process the signal killed).
const EXIT_FLOW_FAILED = 1
const EXIT_ENV_ERROR = 2
const EXIT_ON_SIGNAL: Record<'SIGINT' | 'SIGTERM', number> = { SIGINT: 130, SIGTERM: 143 }
/** How long the end of a run waits for its record to reach the relay. */
const RECORD_DRAIN_MS = 10_000
/** Shorter on a cancel: CI kills soon after. GitHub Actions sends SIGINT, then SIGTERM 7.5 s later, then SIGKILL. */
const RECORD_DRAIN_ON_SIGNAL_MS = 5_000
const MAX_TIMEOUT_SECONDS = 2_147_483_647 / 1000
/**
 * How long a run waits on a Mac that is busy before giving up with exit 2. One boot holds a Mac for 30–90 s, and a
 * person's boot goes ahead of a run's, so ten minutes covers a queue of several without letting a stuck Mac hold a
 * CI job for its whole budget.
 */
const DEFAULT_ADMISSION_TIMEOUT_SECONDS = 600
/** A ceiling on `--parallel`, so a typo cannot ask a relay for a hundred devices. */
const MAX_PARALLEL = 16
/** A ceiling on `--retries`: a flow that needs more is failing, and each one holds the device for a whole replay. */
const MAX_RETRIES = 3

/** What the run is waiting for, as the log line says it. */
const ADMISSION_WAITS: Record<AdmissionReason, string> = {
  'host-booting': 'another device is booting on this Mac',
  'host-memory-critical': 'this Mac is critically short of memory',
  'host-at-capacity': 'every automation device this Mac allows is in use',
  'agent-resources-exhausted': 'the Mac is over its CPU or memory limit',
  'all-held': 'every device of this platform is in use',
  'unrecognised-refusal': 'the relay is holding boots on this Mac',
}

/**
 * `--result`'s file. Part of the CI contract, as the exit codes are: the GitHub Action reads it. Written however the run
 * ended, so `flows` always adds up: `passed + failed + skipped + notRun` is `total`, and `flaky` flows are in `passed`.
 */
export interface RunResult {
  exitCode: number
  /** The run's record on the relay, or null when there is none. */
  runId: string | null
  /** The run's page, as the end of the run prints it. Null when there is no record, and without
   *  `--dashboard-url` in CI and in a run that ended before it had a device. */
  runUrl: string | null
  flows: { total: number; passed: number; flaky: number; failed: number; skipped: number; notRun: number }
}

class FlowRunEnvironmentError extends Error {}

/** `--secret`, once or repeated, as the parser hands it back; a value is kept as typed, since it is a name. */
export function secretArg(value: TagsArg | undefined): string[] | undefined {
  if (value === undefined) return undefined
  return (Array.isArray(value) ? value : [value]).map(String)
}

/** The values `--secret` names, read once before the run. A name the environment does not hold is the run's mistake
 *  to report now, not a flow's to fail on later. */
function readSecrets(names: string[] | undefined): Record<string, string> | undefined {
  if (!names?.length) return undefined
  const out: Record<string, string> = {}
  for (const name of names) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) envFail(`--secret takes the name of an environment variable, like PASSWORD (got ${JSON.stringify(name)})`)
    const value = Object.hasOwn(process.env, name) ? process.env[name] : undefined
    // Empty is what CI expands a missing secret to (`\${{ secrets.X }}`), and typing nothing would fail later as the app's fault.
    if (value === undefined || value === '') envFail(`--secret ${name}: ${name} is not set in the environment, or is empty`)
    out[name] = value
  }
  return out
}

/** What the argument parser hands back for `--include-tags` / `--exclude-tags`. */
export type TagsArg = string | number | boolean | (string | number | boolean)[]

/**
 * The parser turns a value that reads as a number into one, `''` included (`0`), gives `true` for a flag with no
 * value, and an array for a repeated flag. An empty or missing value is no filter — `--include-tags "$TAGS"` with
 * `$TAGS` unset must not filter on a tag called `0` and skip every flow. The cost is that a tag named `0` cannot be
 * given on the command line.
 */
export function tagsArg(value: TagsArg | undefined): string | undefined {
  if (value === undefined) return undefined
  const one = (v: string | number | boolean) => (v === 0 || v === true ? '' : String(v))
  return Array.isArray(value) ? value.map(one).join(',') : one(value)
}

function httpBaseOf(relayUrl: string): string {
  return relayUrl.replace(/^wss?/, (p) => (p === 'wss' ? 'https' : 'http'))
}

function writeJUnit(file: string, xml: string): void {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true })
  fs.writeFileSync(file, xml)
}

/**
 * Before the run: a path that cannot be written is said now, and an earlier run's file is not left to be read as this
 * one's. **Only a result file is replaced.** `--result $OUT .tapflow/flows/*.yaml` with `$OUT` unset makes the first
 * flow the path: deleting it would run the others and pass.
 */
function clearResult(file: string): void {
  if (file.trim() === '') envFail('--result is empty: it takes the path to write to')
  try {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true })
    if (!fs.existsSync(file)) return
    // A device or a pipe is no file to replace: /dev/null reads as empty, and reading a pipe waits for a writer.
    if (fs.statSync(file).isFile() && isResult(fs.readFileSync(file, 'utf-8'))) {
      fs.rmSync(file)
      return
    }
  } catch (e) {
    envFail(`--result: cannot write ${file}: ${(e as Error).message}`)
  }
  envFail(`--result: ${file} is there already and is not a result file, so it is left as it is`)
}

/**
 * Before the run, as `clearResult`: a path that cannot be written is said now. Added to rather than replaced, since
 * `$GITHUB_STEP_SUMMARY` can hold what the step wrote before. So a flow file is refused by its name: `--summary $OUT
 * .tapflow/flows/*.yaml` with `$OUT` unset would add to the first flow and run the others.
 */
function openSummary(file: string): void {
  if (file.trim() === '') envFail('--summary is empty: it takes the path to write to')
  if (/\.ya?ml$/i.test(file)) envFail(`--summary: ${file} is a YAML file, so it is left as it is: give the path of a Markdown file`)
  try {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true })
    fs.appendFileSync(file, '')
  } catch (e) {
    envFail(`--summary: cannot write ${file}: ${(e as Error).message}`)
  }
}

/** The origin `--dashboard-url` names. */
function dashboardOrigin(value: string): string {
  let url: URL | undefined
  try { url = new URL(value) } catch { /* said below */ }
  if (!url || !/^https?:$/.test(url.protocol)) envFail(`--dashboard-url takes the address the dashboard opens at, such as https://tapflow.example.com`)
  // The link is printed, and a password in it would be too. Neither message repeats the value, for the same reason.
  if (url.username || url.password) envFail('--dashboard-url must not hold a user name or password')
  return url.origin
}

/** What `--result` wrote, or an empty file made to be written to (`mktemp`). */
function isResult(text: string): boolean {
  if (text.trim() === '') return true
  try {
    const v = JSON.parse(text) as Partial<RunResult> | null
    return typeof v?.exitCode === 'number' && typeof v.flows?.total === 'number'
  } catch {
    return false
  }
}

/** What goes to a CI log or a report in one leaves the relay's address out: either can be public. */
const forCI = (text: string, relayUrl: string | undefined): string => (runningInCI() ? withoutRelayAddress(text, relayUrl ?? 'ws://localhost:4000') : text)

function resultForCI(r: FlowResult, relayUrl: string | undefined): FlowResult {
  if (!runningInCI()) return r
  return {
    ...r,
    ...(r.failureMessage !== undefined ? { failureMessage: forCI(r.failureMessage, relayUrl) } : {}),
    ...(r.networkNotRestored !== undefined ? { networkNotRestored: forCI(r.networkNotRestored, relayUrl) } : {}),
    steps: r.steps.map((s) => ({
      ...s,
      ...(s.message !== undefined ? { message: forCI(s.message, relayUrl) } : {}),
      ...(s.reachNote !== undefined ? { reachNote: forCI(s.reachNote, relayUrl) } : {}),
    })),
  }
}

function envFail(message: string): never {
  throw new FlowRunEnvironmentError(message)
}

async function resolveSession(client: RelayClient, opts: FlowRunOptions): Promise<{ sessionId: string; device: DeviceInfo }> {
  const sessions = await client.listDevices()
  const devices = sessions.flatMap((s) => s.devices)
  if (devices.length === 0) envFail('no devices registered on the relay — is an agent running?')

  let candidates = devices
  if (opts.session) {
    candidates = devices.filter((d) => d.sessionId === opts.session)
    if (candidates.length === 0) envFail(`session ${opts.session} not found`)
    if (candidates.length > 1) envFail(`session ${opts.session} matches multiple devices — narrow with --device <name>`)
  } else if (opts.device) {
    candidates = devices.filter((d) => d.name === opts.device)
    if (candidates.length === 0) {
      envFail(`device "${opts.device}" not found (available: ${devices.map((d) => d.name).join(', ')})`)
    }
    // The same device name can exist on two agents (two Macs) — never pick one silently.
    if (candidates.length > 1) envFail(`multiple devices named "${opts.device}" — narrow with --session <id> (the MCP server's list_devices shows each device's session id)`)
  } else {
    const booted = devices.filter((d) => d.status === 'booted')
    if (booted.length === 1) {
      candidates = booted
    } else {
      envFail(
        booted.length === 0
          ? 'no booted device — pass --device <name> to boot one, or boot it in the dashboard'
          : `multiple booted devices — pick one with --device <name> or --session <id> (booted: ${booted.map((d) => d.name).join(', ')})`,
      )
    }
  }

  const device = candidates[0]
  if (device.busy) envFail(`device "${device.name}" is busy (another session is active)`)
  return { sessionId: device.sessionId, device }
}

/** The relay's limits on a run reset's app ids (protocol's boot schema). */
const MAX_RESET_APPS = 32
const MAX_RESET_APP_ID = 255

/**
 * What to reset before the run. The build it installs is uninstalled first, which takes its data, App Group containers,
 * notification settings and privacy grants with it; an app it runs but does not install has its files cleared. A build
 * the relay would not describe (no `builds:write`) is not known by its id, so its flows' `appId` are cleared instead.
 */
function runResetFor(opts: FlowRunOptions, target: EligibilityTarget, flows: Flow[]): { uninstall: string[]; clear: string[] } {
  const bundleId = target.build?.bundleId ?? undefined
  const installs = opts.build !== undefined && opts.install !== false
  const uninstall = installs && bundleId ? [bundleId] : []
  const used = [...(bundleId && !installs ? [bundleId] : []), ...flows.flatMap((f) => (f.appId ? [f.appId] : []))]
  const clear = [...new Set(used)].filter((id) => !uninstall.includes(id))
  // Checked here against the rules the relay and agent apply, so a request they would drop whole is named instead of
  // turning into "the agent predates run resets".
  const bad = clear.filter((id) => !RESETTABLE_APP_ID.test(id) || id.length > MAX_RESET_APP_ID)
  if (bad.length > 0) console.error(`not reset, not an app id: ${bad.map((id) => JSON.stringify(id)).join(', ')}`)
  const ok = clear.filter((id) => !bad.includes(id))
  if (ok.length > MAX_RESET_APPS) console.error(`not reset: ${ok.length - MAX_RESET_APPS} apps past the first ${MAX_RESET_APPS} the flows name`)
  return { uninstall, clear: ok.slice(0, MAX_RESET_APPS) }
}

/** What a failed flow left: its message, the lines to try instead (B2), and its screenshot written to the artifacts. */
function printFailure(result: FlowResult, flow: Flow, flowIndex: number, opts: FlowRunOptions, prefix = ''): void {
  console.error(`${prefix}  ${result.failureMessage}`)
  const failed = result.steps.find((st) => st.status === 'failed')
  const load = failed?.load && describeLoad(failed.load)
  if (load) console.error(`${prefix}  ${load}`)
  // Lines that tap an element on the screen it failed on (B2): a misspelled or ambiguous tapOn's likely fix.
  for (const s of failed?.suggestions ?? []) console.error(`${prefix}  try: ${s.yaml}`)
  if (result.failureScreenshot) {
    // Runtime data belongs in the gitignored .tapflow/artifacts/, and the
    // index prefix keeps same-named flows from different directories
    // from overwriting each other's evidence.
    const dir = opts.artifacts ?? path.join('.tapflow', 'artifacts')
    fs.mkdirSync(dir, { recursive: true })
    // Named by what the bytes are: a run asks the device for JPEG, and an older agent answers PNG.
    const ext = result.failureScreenshot[0] === 0xff && result.failureScreenshot[1] === 0xd8 ? 'jpg' : 'png'
    const base = path.join(dir, `${String(flowIndex + 1).padStart(2, '0')}-${flow.name.replace(/[^\w.-]+/g, '_')}-failure`)
    const shot = `${base}.${ext}`
    // The other extension's file is an earlier run's: left there, a CI step collecting the directory would carry it as
    // this failure's evidence (CodeRabbit on #1208). The same name was always overwritten; two names are not.
    fs.rmSync(`${base}.${ext === 'jpg' ? 'png' : 'jpg'}`, { force: true })
    fs.writeFileSync(shot, result.failureScreenshot)
    console.error(`${prefix}  screenshot: ${shot}`)
  }
}

/**
 * Touches the device could not judge (#1125), said under a flow whether it passed or failed: such a step touched its
 * element's centre, which is how a covered row once passed as tapped, so a green flow must not hide that it has them.
 */
function printUnchecked(result: FlowResult, prefix = ''): void {
  const unchecked = result.steps.filter((st) => st.reach === 'unchecked')
  if (unchecked.length === 0) return
  const why = [...new Set(unchecked.map((st) => st.reachNote ?? 'no reason given'))].join('; ')
  console.error(`${prefix}  ! ${unchecked.length} touch${unchecked.length === 1 ? '' : 'es'} not checked to land on ${unchecked.length === 1 ? 'its element' : 'their elements'} (${why}) — touched at the centre`)
}

/** The device a flow took offline and could not be put back: nothing more runs on it, or it would run offline. */
function printNotRestored(result: FlowResult, prefix = ''): void {
  if (result.networkNotRestored === undefined) return
  console.error(`${prefix}  ! the device's network could not be put back after this flow (${result.networkNotRestored}): it may still be offline. It goes back online when tapflow next boots it`)
}

/** What a run's boot reset, said once per device. */
function printReset(report: BootOutcome['runReset'], deviceName: string, prefix = ''): void {
  if (!report) {
    console.error(`${prefix}device not reset: the agent or the relay predates run resets — update both, or pass --no-reset`)
    return
  }
  console.log(report.done.length > 0 ? `${prefix}reset on ${deviceName}: ${report.done.join(', ')}` : `${prefix}nothing reset on ${deviceName}: no app to clear, and nothing this device resets`)
  if (report.failed.length > 0) console.error(`${prefix}reset failed: ${report.failed.join(', ')} — the run goes on, and these may hold what an earlier run left`)
}

/** A retry's line: how it ended, under the failure it answers. */
function retryLine(result: FlowResult): string {
  return result.status === 'passed' ? `✓ flaky (${(result.durationMs / 1000).toFixed(1)}s)` : `✗ ${result.failureMessage ?? 'flow failed'}`
}

/** A retry gets no reset or install: what a flow without `clearState` proved on it, it proved on what the failure left. */
function printFlaky(result: AttemptedFlow, flow: Flow, buildApp: string | undefined, prefix = ''): void {
  if (outcomeOf(result) !== 'flaky') return
  if (!startsCleared(flow, buildApp)) console.error(`${prefix}  ! this flow does not start with clearState, so the retry began from what the failed attempt left`)
}

/** What `--fail-on-flaky` says when it is what failed the run. */
function flakyGate(flaky: number): string {
  return `${flaky} flaky flow${flaky === 1 ? '' : 's'} (--fail-on-flaky)`
}

function flowReport(result: AttemptedFlow, device?: DeviceInfo): FlowReport {
  return {
    status: outcomeOf(result) === 'failed' ? 'failed' : 'passed',
    durationMs: result.durationMs,
    ...(result.failureKind ? { failureKind: result.failureKind } : {}),
    ...(result.failureMessage ? { failureMessage: result.failureMessage } : {}),
    steps: result.steps.map((st) => ({
      index: st.index, name: st.name, status: st.status, durationMs: st.durationMs,
      ...(st.message ? { message: st.message } : {}),
      ...(st.reach ? { reach: st.reach } : {}),
      ...(st.reachNote ? { reachNote: st.reachNote } : {}),
      ...(st.effect ? { effect: st.effect } : {}),
      ...(st.suggestions ? { suggestions: st.suggestions } : {}),
      ...(st.anchorFailure ? { anchorFailure: st.anchorFailure } : {}),
      ...(st.load ? { load: st.load } : {}),
    })),
    // A flow refused before a device was chosen ran on none.
    ...(device ? { device: { id: device.id, name: device.name, platform: device.platform } } : {}),
    ...(result.screenshotMissed ? { screenshotMissed: true as const } : {}),
    ...(result.retries ? {
      retries: result.retries.map((r) => ({
        status: r.status, durationMs: r.durationMs,
        ...(r.failureKind ? { failureKind: r.failureKind } : {}), ...(r.failureMessage ? { failureMessage: r.failureMessage } : {}),
      })),
    } : {}),
  }
}

/** A device a `--parallel` run holds: its own socket, under the run's client id, and its own cut of the stream. */
interface Worker {
  client: RelayClient
  tap?: VideoTap
  /** Set while it holds a device, so a cancel can let the device go. */
  sessionId?: string
  /** Records and counts the flow that failed and is being retried: a cancel must not take a failure already seen with it. */
  settle?: () => void
}

interface ParallelRun {
  relayUrl: string
  tokens: ReturnType<typeof resolveToken>
  /** The main connection's: every worker holds its device as the same client, so the relay sees one run. */
  clientId: string
  opts: FlowRunOptions
  flows: Flow[]
  eligible: number[]
  serviceTier?: ServiceTier
  runReset?: { uninstall: string[]; clear: string[] }
  /** The build under test's app, when the relay said it. */
  buildApp?: string
  secrets?: Record<string, string>
  admissionTimeoutMs: number
  recorder?: RunRecorder
  lane?: VideoLane
  workers: Worker[]
  cancelled: () => boolean
  onLease: (lease: Lease) => void
  onSettled: (idx: number, result: AttemptedFlow) => void
}

/** What the workers did: each flow that ran with its device, and why any worker stopped short. */
interface ParallelOutcome {
  /** `label`: the device's name, numbered when two leased devices share one, as the output and the JUnit suites say it. */
  ran: { idx: number; result: AttemptedFlow; device: DeviceInfo; sessionId: string; label: string }[]
  problems: string[]
}

/** Thrown into `retryAdmission` once there is nothing left to lease a device for; not a refusal, so it ends the wait. */
class NothingLeft extends Error {}

/**
 * Share the eligible flows across `--parallel` devices. Each worker leases a device (the relay chooses it and boots it
 * with the run's reset), installs the build and takes flows off one queue until it is empty — a slow flow holds up only
 * its own device. A worker that cannot boot or install, or loses its device mid-flow, leaves; its flow is not given to
 * another device, and the others go on. `--retries` runs a flow again on the worker's own device.
 * The devices a worker left are excluded from every later lease of the run, so a broken one is not handed out twice.
 */
async function runParallel(run: ParallelRun, workerCount: number): Promise<ParallelOutcome> {
  const { opts, flows, recorder, lane } = run
  const queue = [...run.eligible]
  const leftBehind = new Set<string>()
  /** How many leased devices carried each name, so two Macs' "iPhone 16" are told apart in every line. */
  const named = new Map<string, number>()
  const outcome: ParallelOutcome = { ran: [], problems: [] }
  // Resolved when the queue empties, so a worker waiting out a busy Mac stops waiting rather than sleeping its backoff.
  let emptied!: () => void
  const drained = new Promise<void>((resolve) => { emptied = resolve })
  const take = (): number | undefined => {
    const idx = run.cancelled() ? undefined : queue.shift()
    if (queue.length === 0) emptied()
    return idx
  }

  const work = async (n: number): Promise<void> => {
    const client = new RelayClient(run.relayUrl, run.tokens, { clientId: run.clientId })
    const worker: Worker = { client, ...(lane ? { tap: new VideoTap() } : {}) }
    run.workers.push(worker)
    let label = `device ${n + 1}`
    try {
      await client.connect()
    } catch (e) {
      outcome.problems.push(`${label}: cannot connect to the relay (${describeConnectError(e)})`)
      return
    }
    if (worker.tap) client.setStreamListener(worker.tap)
    let lease: Lease
    try {
      lease = (await retryAdmission(() => {
        if (queue.length === 0 || run.cancelled()) throw new NothingLeft()
        return client.lease({
          ...(opts.build !== undefined ? { buildId: opts.build } : { platform: opts.platform as 'ios' | 'android' }),
          acceptH264: worker.tap !== undefined,
          ...(run.serviceTier ? { serviceTier: run.serviceTier } : {}),
          ...(run.runReset ? { runReset: run.runReset } : {}),
          exclude: [...leftBehind],
        })
      }, {
        timeoutMs: run.admissionTimeoutMs,
        onWait: (reason, ms) => console.log(`[${label}] waiting ${Math.round(ms / 1000)}s: ${ADMISSION_WAITS[reason]}`),
        sleep: (ms) => Promise.race([new Promise<void>((r) => setTimeout(r, ms).unref()), drained]),
      })).value
    } catch (e) {
      if (e instanceof NothingLeft || run.cancelled()) return
      // A device chosen for this lease that then failed to join or boot: kept out of the run's later leases, as one that
      // failed to install is. A boot the gate held back (a busy Mac, not a broken device) never gets here marked:
      // `retryAdmission` retries it, and the refusal it throws when time runs out is a new error.
      const failedOn = leasedSessionOf(e)
      if (failedOn !== undefined) leftBehind.add(failedOn)
      // A lease that can never be served (no device of the platform) or a wait that ran out: the flows this worker would
      // have run are left to the others, and counted as not run if nobody gets to them.
      const message = forCI((e as Error).message, opts.relay)
      outcome.problems.push(`${label}: ${message}`)
      console.error(`✗ [${label}] ${message}`)
      return
    }
    worker.sessionId = lease.sessionId
    const seen = (named.get(lease.deviceName) ?? 0) + 1
    named.set(lease.deviceName, seen)
    label = seen > 1 ? `${lease.deviceName} #${seen}` : lease.deviceName
    const device: DeviceInfo = { id: lease.deviceId, name: lease.deviceName, platform: lease.platform, sessionId: lease.sessionId, status: 'booted', busy: true }
    const ref = { sessionId: lease.sessionId, id: lease.deviceId, name: lease.deviceName }
    const prefix = `[${label}] `
    run.onLease(lease)
    console.log(`${prefix}${lease.source === 'pool' && lease.boot.cold !== true ? 'using a device an earlier run left up' : 'booted'}`)
    recorder?.reportDevice(ref, lease.boot)
    if (run.runReset) printReset(lease.boot.runReset, lease.deviceName, prefix)
    try {
      // Booted after the other devices emptied the queue: an install here would only hold the run's end.
      if (queue.length === 0 || run.cancelled()) return
      if (opts.build !== undefined && opts.install !== false) {
        console.log(`${prefix}installing build ${opts.build}...`)
        await client.installApp(lease.sessionId, opts.build)
      }
      const driver = new RelayDriver(client, lease.sessionId, opts.build, (t) => worker.tap?.touch(t))
      const engineOpts = {
        ...(opts.timeout !== undefined ? { defaultTimeoutMs: Math.round(opts.timeout * 1000) } : {}),
        ...(recorder ? { captureLastScreen: true } : {}),
        ...(run.secrets ? { secrets: run.secrets } : {}),
        platform: lease.platform,
        onStep: ({ label: step, ...mark }: Parameters<NonNullable<EngineOptions['onStep']>>[0]) => {
          if (mark.phase === 'start' && step) client.activity(lease.sessionId, `step ${mark.index + 1}: ${step}`)
          worker.tap?.step(mark)
        },
      }
      for (let idx = take(); idx !== undefined; idx = take()) {
        const flow = flows[idx]
        console.log(`${prefix}▶ ${flow.name}`)
        recorder?.reportFlowStart(idx, ref)
        const sink = lane?.video(idx)
        if (sink) worker.tap?.begin(sink, lease.platform)
        const last = await runAttempts({
          // A retry's last screen is not kept.
          run: (n) => runFlow(flow, driver, n === 0 ? engineOpts : { ...engineOpts, captureLastScreen: false }).then((r) => resultForCI(r, opts.relay)),
          retries: opts.retries ?? 0,
          cancelled: run.cancelled,
          onFirst: (first) => {
            // The video is the first attempt's, as the record is.
            if (sink) {
              sink.failed = first.status === 'failed'
              worker.tap?.end()
            }
            worker.settle = () => {
              run.onSettled(idx, first)
              recorder?.reportFlow(idx, flowReport(first, device), first.failureScreenshot ?? first.lastScreenshot)
            }
            console.log(`${prefix}${first.status === 'passed' ? '✓' : '✗'} ${flow.name} (${(first.durationMs / 1000).toFixed(1)}s)`)
            if (first.status === 'failed') printFailure(first, flow, idx, opts, prefix)
          },
          onRetryStart: (n) => console.log(`${prefix}  retry ${n} of ${opts.retries}`),
          onRetryEnd: (again) => console.log(`${prefix}  ${retryLine(again)}`),
          onSettled: (result) => {
            outcome.ran.push({ idx, result, device, sessionId: lease.sessionId, label })
            worker.settle?.()
            worker.settle = undefined
            printFlaky(result, flow, run.buildApp, prefix)
          },
        })
        if (!last) return
        printUnchecked(last, prefix)
        printNotRestored(last, prefix)
        // Passed or failed: the flows after it would start offline.
        if (last.networkNotRestored !== undefined) {
          leftBehind.add(lease.sessionId)
          return
        }
        // The device, not the app: whatever went wrong may still be wrong for the next flow, so this worker stops.
        // Unless nothing reached the device — a flow pressing a button this device lacks says nothing about the device,
        // and leaving over it would cost the run a healthy one per such flow. A pinch refused as unsupported does leave:
        // that is Android's adb fallback, which an emulator reaches only when its pointer channel is down — the device.
        // And not over a step the device cannot do (`deviceLacks`, a posture on a device that does not fold): the
        // device is fine for every other flow.
        if (last.status === 'failed' && last.failureKind === 'environment' && !last.failedBeforeRun && !last.deviceLacks) {
          leftBehind.add(lease.sessionId)
          console.error(`${prefix}leaving this device: the flow failed for a reason outside the app`)
          return
        }
      }
    } catch (e) {
      leftBehind.add(lease.sessionId)
      const message = forCI((e as Error).message, opts.relay)
      outcome.problems.push(`${label}: ${message}`)
      console.error(`✗ ${prefix}${message}`)
    } finally {
      if (!run.cancelled() && worker.sessionId !== undefined) {
        try { client.leaveSession(worker.sessionId) } catch { /* the socket is gone, and the relay let the device go with it */ }
        worker.sessionId = undefined
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, (_, n) => work(n)))
  return outcome
}

/** A suite per device, under the label its output lines carry, in the order of the first flow each ran. */
function suitesOf(ran: ParallelOutcome['ran']): JUnitSuite[] {
  const bySession = new Map<string, JUnitSuite>()
  for (const r of [...ran].sort((a, b) => a.idx - b.idx)) {
    let suite = bySession.get(r.sessionId)
    if (!suite) {
      suite = { name: `tapflow-flows (${r.label})`, results: [] }
      bySession.set(r.sessionId, suite)
    }
    suite.results.push(r.result)
  }
  return [...bySession.values()]
}

export async function cmdFlowRun(files: string[], opts: FlowRunOptions): Promise<void> {
  let client: RelayClient | undefined
  let recorder: RunRecorder | undefined
  /** Each flow's video (A4): cut from the stream this runner holds, sent beside the record. Only while recording. */
  let video: { tap: VideoTap; lane: VideoLane } | undefined
  let exitCode = 0
  let joinedSessionId: string | undefined
  let sawProductFailure = false
  /** A flaky flow under `--fail-on-flaky`: exits 1 as a product failure does, whatever else went wrong. */
  let gated = false
  let errorMessage: string | undefined
  /** The dashboard this run's links point at — the watch link's origin, so the two agree. */
  let dashboardBase: string | undefined
  /** A `--parallel` run's devices, and the one lane their videos share. */
  const workers: Worker[] = []
  let parallelLane: VideoLane | undefined
  /** From `--dashboard-url`. */
  let shownDashboard: string | undefined
  const flows: Flow[] = []
  /** Every flow with an outcome, by its place in `files`, and the ones skipped, for `--result` and `--summary`: a run can
   *  end anywhere after either. */
  const settled = new Map<number, AttemptedFlow>()
  const skipReasons = new Map<number, string>()
  const skipped: SkippedFlow[] = []
  /** The path once it is known to be ours to write. */
  let resultFile: string | undefined
  let summaryFile: string | undefined
  /** The run's page. In CI only at the address `--dashboard-url` names: the watch link's origin is the relay's address
   *  rewritten, and a log may be public. */
  const runPage = (): string | null => {
    const base = shownDashboard ?? (runningInCI() ? undefined : dashboardBase)
    return base && recorder?.runId ? new URL(`/automation/runs/${encodeURIComponent(recorder.runId)}`, base).toString() : null
  }
  const writeResult = (code: number) => {
    if (resultFile === undefined) return
    const outcomes = [...settled.values()].map(outcomeOf)
    const failed = outcomes.filter((o) => o === 'failed').length
    const result: RunResult = {
      exitCode: code,
      runId: recorder?.runId ?? null,
      runUrl: runPage(),
      flows: {
        total: files.length,
        passed: outcomes.length - failed,
        flaky: outcomes.filter((o) => o === 'flaky').length,
        failed,
        skipped: skipped.length,
        notRun: files.length - outcomes.length - skipped.length,
      },
    }
    fs.writeFileSync(resultFile, `${JSON.stringify(result, null, 2)}\n`)
  }
  /** Once, at the very end: the file is added to. A summary is for people to read, so failing to write it fails no run. */
  const writeSummary = (error?: string) => {
    if (summaryFile === undefined) return
    try {
      // Apart from what is there: a heading right after text or an HTML block is not read as one.
      const gap = fs.statSync(summaryFile).size > 0 ? '\n\n' : ''
      fs.appendFileSync(summaryFile, gap + runSummary({
        flows: files.map((file, i) => ({
          name: flows[i]?.name ?? file,
          ...(settled.has(i) ? { result: settled.get(i) } : {}),
          ...(skipReasons.has(i) ? { skipped: skipReasons.get(i) } : {}),
        })),
        runId: recorder?.runId ?? null, runUrl: runPage(), relayUrl: opts.relay ?? '', ...(error !== undefined ? { error } : {}),
      }))
    } catch (e) {
      console.error(`--summary was not written: ${(e as Error).message}`)
    }
  }
  /** The one device of a run without `--parallel`, for what a cancel must record. */
  const mainRun: Pick<Worker, 'settle'> = {}

  // A cancelled run still leaves the session and says so in its record, then exits as the signal would have.
  // A second signal does not wait for any of that.
  let cancelling = false
  const onSignal = (signal: 'SIGINT' | 'SIGTERM') => {
    const code = EXIT_ON_SIGNAL[signal]
    if (cancelling) process.exit(code)
    cancelling = true
    console.error(`\n✗ cancelled (${signal})`)
    // Leave first: it stops the device being driven while the record drains, and the relay ends a run on its
    // runner's socket closing, not on a leave — so the record can still finish before `disconnect`.
    try {
      if (client && joinedSessionId !== undefined) client.leaveSession(joinedSessionId)
    } catch { /* leaving is best effort on the way out */ }
    for (const w of [mainRun, ...workers]) w.settle?.()
    for (const w of workers) {
      try {
        if (w.sessionId !== undefined) w.client.leaveSession(w.sessionId)
      } catch { /* as above */ }
    }
    recorder?.finish({ status: 'aborted', exitCode: code, errorMessage: `cancelled (${signal})` })
    // The flow's video so far, ended as cut short. It drains after `finish`, inside the same budget.
    video?.tap.end('cancelled')
    for (const w of workers) w.tap?.end('cancelled')
    const writeCancelled = () => {
      try { writeResult(code) } catch (e) { console.error(`✗ --result: ${(e as Error).message}`) }
    }
    // Now, since a second signal exits without waiting, and again below, when a late record's id is known.
    writeCancelled()
    void drainAll(RECORD_DRAIN_ON_SIGNAL_MS).finally(() => {
      client?.disconnect()
      for (const w of workers) w.client.disconnect()
      writeCancelled()
      writeSummary(`cancelled (${signal})`)
      process.exit(code)
    })
  }
  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)

  /** The record first — `finish` is the runner's own account of the run — then video in what is left of `capMs`. */
  const drainAll = async (capMs: number) => {
    const started = Date.now()
    const record = await recorder?.drain(capMs)
    await (video?.lane ?? parallelLane)?.drain(capMs - (Date.now() - started))
    return record
  }

  try {
    if (opts.result !== undefined) {
      clearResult(opts.result)
      resultFile = opts.result
    }
    if (opts.summary !== undefined) {
      // The summary is added to whatever the other wrote, and neither JSON nor XML reads after that.
      for (const [flag, other] of [['--result', opts.result], ['--junit', opts.junit]] as const) {
        if (other && path.resolve(other) === path.resolve(opts.summary)) envFail(`--summary and ${flag} name the same file: give each its own`)
      }
      openSummary(opts.summary)
      summaryFile = opts.summary
    }
    if (opts.dashboardUrl !== undefined) shownDashboard = dashboardOrigin(opts.dashboardUrl)
    if (files.length === 0) envFail('no flow files given — usage: tapflow flow run .tapflow/flows/*.yaml')
    // NaN would disable every deadline check in the engine (Date.now() >= NaN is
    // always false) and hang the run — reject bad numeric flags up front.
    if (opts.build !== undefined && !Number.isInteger(opts.build)) envFail('--build must be an integer build id (see list_builds / the dashboard)')
    if (opts.timeout !== undefined && !(Number.isFinite(opts.timeout) && opts.timeout > 0 && opts.timeout <= MAX_TIMEOUT_SECONDS)) {
      envFail(`--timeout must be a positive number of seconds no greater than ${MAX_TIMEOUT_SECONDS}`)
    }
    let serviceTier: ServiceTier | undefined
    if (opts.serviceTier !== undefined) {
      try { serviceTier = parseServiceTier(opts.serviceTier, opts.keep) } catch (e) { envFail(`--service-tier: ${(e as Error).message}`) }
    } else if (opts.keep !== undefined) {
      envFail('--keep needs --service-tier: it names the features to keep on under that tier')
    }
    const parallel = opts.parallel
    if (parallel !== undefined) {
      if (!(Number.isInteger(parallel) && parallel >= 1 && parallel <= MAX_PARALLEL)) envFail(`--parallel must be a whole number of devices from 1 to ${MAX_PARALLEL}`)
      // The relay chooses a --parallel run's devices; naming one would leave the others to chance.
      if (opts.device !== undefined || opts.session !== undefined) envFail('--parallel chooses its devices; leave out --device and --session')
      if (opts.build !== undefined && opts.platform !== undefined) envFail('--platform is for a run without --build; with one, the relay reads the build\'s platform')
      if (opts.build === undefined && opts.platform !== 'ios' && opts.platform !== 'android') {
        envFail(opts.platform === undefined
          ? '--parallel without --build needs --platform ios or --platform android'
          : `--platform must be ios or android, not ${JSON.stringify(opts.platform)}`)
      }
    } else if (opts.platform !== undefined) {
      envFail('--platform is for --parallel; without it, pick the device with --device or --session')
    }
    const retries = opts.retries ?? 0
    if (!(Number.isInteger(retries) && retries >= 0 && retries <= MAX_RETRIES)) envFail(`--retries must be a whole number of retries from 0 to ${MAX_RETRIES}`)
    if (opts.failOnFlaky !== undefined) {
      if (typeof opts.failOnFlaky !== 'boolean') envFail('--fail-on-flaky takes no value')
      // Not refused at `--retries 0`: a CI template passes the count as a variable.
      if (opts.retries === undefined) envFail('--fail-on-flaky needs --retries: without it no flow is run again')
    }
    const secrets = readSecrets(opts.secret)
    const admissionTimeout = opts.admissionTimeout ?? DEFAULT_ADMISSION_TIMEOUT_SECONDS
    if (!(Number.isFinite(admissionTimeout) && admissionTimeout >= 0 && admissionTimeout <= MAX_TIMEOUT_SECONDS)) {
      envFail(`--admission-timeout must be a number of seconds from 0 to ${MAX_TIMEOUT_SECONDS}`)
    }

    // Parse everything up front: a schema error is a config problem (exit 2),
    // not a test failure, and it should surface before touching any device.
    for (const file of files) {
      let text: string
      try {
        text = fs.readFileSync(file, 'utf-8')
      } catch (e) {
        envFail(`cannot read ${file}: ${(e as Error).message}`)
      }
      try {
        flows.push(parseFlow(text, file))
      } catch (e) {
        envFail((e as Error).message)
      }
    }

    const relayUrl = opts.relay ?? 'ws://localhost:4000'
    // --token, then TAPFLOW_TOKEN, then the credentials file for this relay. One source for the connection, the
    // record and the video, so a run cannot connect with one token and record with another.
    let tokens: ReturnType<typeof resolveToken>
    try {
      tokens = resolveToken({ relayUrl, ...(opts.token !== undefined ? { explicit: opts.token } : {}), warn: (line) => console.error(line) })
    } catch (e) {
      envFail(`--relay is not a relay URL (${JSON.stringify(relayUrl)}): ${(e as Error).message} — use e.g. ws://localhost:4000`)
    }
    client = new RelayClient(relayUrl, tokens)
    try {
      await client.connect()
    } catch (e) {
      envFail(`cannot connect to relay at ${relayUrl}: ${describeConnectError(e)}`)
    }
    // An older relay drops a lease without a word, which would read as a wait that never ends.
    if (parallel !== undefined && !(await client.canLease())) envFail('this relay cannot choose devices for --parallel — update it, or run without --parallel')

    // Created now, before a device is chosen, so a run that fails to find, boot or install one is recorded too —
    // the failures the runs page exists to tell apart from a regression.
    if (opts.record === false) {
      // Asked for: nothing to say.
    } else if (!tokens.token) {
      // REST has no loopback exemption, so without a token there is nothing to record with.
      console.error(`run not recorded: ${tokenRefusal(tokens)}, or pass --token`)
    } else {
      recorder = new RunRecorder(httpBaseOf(relayUrl), tokens, {
        fetch: globalThis.fetch,
        warn: (line) => console.error(line),
      })
      recorder.create({
        client: client.clientId,
        ...(opts.build !== undefined ? { buildId: opts.build } : {}),
        flows: flows.map((f, i) => ({ name: f.name, file: files[i] })),
        ci: ciContext(),
        ...(serviceTier ? { serviceTier } : {}),
        resetRequested: opts.reset !== false,
      })
      const lane = new VideoLane(httpBaseOf(relayUrl), tokens, recorder.created, { fetch: globalThis.fetch, warn: (line) => console.error(line) })
      // A --parallel run's devices each cut their own stream into the one lane; this connection holds none.
      if (parallel !== undefined) parallelLane = lane
      else {
        video = { tap: new VideoTap(), lane }
        client.setStreamListener(video.tap)
      }
    }

    // Which flows run is decided before a device is chosen, so a run where none would is refused without touching one.
    const target: EligibilityTarget = { includeTags: parseTagList(opts.includeTags), excludeTags: parseTagList(opts.excludeTags) }
    let buildPlatform: string | undefined
    if (opts.build !== undefined) {
      const build = await lookupBuild(httpBaseOf(relayUrl), tokens, opts.build)
      if (build.kind === 'not-found') envFail(`build ${opts.build} not found on the relay (see list_builds / the dashboard)`)
      if (build.kind === 'found') {
        target.build = { id: opts.build, bundleId: build.bundleId }
        if (build.platform !== null) buildPlatform = build.platform
      }
      else if (flows.some((f) => f.appId !== undefined)) console.error(`app check skipped (${build.reason}): flows run whatever their appId`)
    }
    const eligible: number[] = []
    const skipCounts = new Map<string, number>()
    for (const [flowIndex, flow] of flows.entries()) {
      const verdict = isEligible(flow, target)
      if (verdict.ok) {
        eligible.push(flowIndex)
        continue
      }
      console.log(`– ${flow.name} (skipped: ${verdict.message})`)
      skipped.push({ name: flow.name, ...(flow.file ? { file: flow.file } : {}), message: verdict.message })
      skipReasons.set(flowIndex, verdict.message)
      skipCounts.set(verdict.reason, (skipCounts.get(verdict.reason) ?? 0) + 1)
      recorder?.reportSkipped(flowIndex, { reason: verdict.reason, message: verdict.message })
    }
    // A secret the run was not given is the run's mistake, like a variable missing from CI: said before any device is
    // booted, reset or installed for it, rather than as one flow's failure after all of that.
    for (const idx of eligible) {
      const missing = missingSecret(flows[idx], secrets)
      if (missing) envFail(`${flows[idx].name}: ${missingSecretMessage(missing.name)}`)
    }
    // A flow pressing a button the platform has none of fails here, before a device is chosen: the compile error to
    // the engine's runtime check, which still runs for what only the device knows (iOS buttons other than home) and
    // for a run that learns its platform only from the device. Failed rather than skipped (a person's decision): a
    // flow that cannot run where it was sent is not one the run chose to leave out.
    const platform = buildPlatform ?? (parallel !== undefined ? opts.platform : undefined)
    const refused: { idx: number; result: FlowResult }[] = []
    if (platform !== undefined) {
      for (const idx of [...eligible]) {
        const missing = unavailableButton(flows[idx], platform)
        if (missing === null || missing === 'needs-chrome') continue
        eligible.splice(eligible.indexOf(idx), 1)
        const result = refusedFlow(flows[idx], missing.index, unavailableButtonMessage(missing, platform), { beforeRun: true })
        refused.push({ idx, result })
        settled.set(idx, result)
        console.log(`✗ ${flows[idx].name}`)
        printFailure(result, flows[idx], idx, opts)
        recorder?.reportFlow(idx, flowReport(result))
      }
    }

    // Nothing ran, so nothing was tested: a green exit here would pass a CI job that checked no flow at all.
    if (eligible.length === 0) {
      // The report is how CI shows why nothing ran, so it is written on this exit too.
      if (opts.junit) writeJUnit(opts.junit, toJUnitXml(refused.map((r) => r.result), skipped))
      const reasons = [...skipCounts].map(([reason, n]) => `${reason} ${n}`).join(', ')
      envFail(`no flow ran: ${[
        ...(skipped.length > 0 ? [`${skipped.length} skipped (${reasons})`] : []),
        ...(refused.length > 0 ? [`${refused.length} cannot run on ${platform}`] : []),
      ].join(', ')}`)
    }

    const runReset = opts.reset === false ? undefined : runResetFor(opts, target, eligible.map((i) => flows[i]))

    if (parallel !== undefined) {
      const { ran, problems } = await runParallel({
        relayUrl, tokens, clientId: client.clientId, opts, flows, eligible,
        ...(serviceTier ? { serviceTier } : {}), ...(runReset ? { runReset } : {}), ...(target.build?.bundleId ? { buildApp: target.build.bundleId } : {}), ...(secrets ? { secrets } : {}),
        admissionTimeoutMs: admissionTimeout * 1000, ...(recorder ? { recorder } : {}), ...(parallelLane ? { lane: parallelLane } : {}),
        workers, cancelled: () => cancelling,
        onLease: (lease) => {
          if (dashboardBase === undefined) dashboardBase = lease.watchUrl
          if (!runningInCI()) console.log(`watch ${lease.deviceName}: ${lease.watchUrl}`)
        },
        onSettled: (idx, result) => { settled.set(idx, result) },
      }, Math.min(parallel, eligible.length))
      if (cancelling) return
      const ranIdx = new Set(ran.map((r) => r.idx))
      const notRun = eligible.filter((i) => !ranIdx.has(i))
      const devices = new Set(ran.map((r) => r.sessionId)).size
      // Before the report is written: a throw there exits by these.
      const results = [...refused.map((r) => r.result), ...ran.map((r) => r.result)]
      const failed = results.filter((r) => outcomeOf(r) === 'failed')
      const flaky = results.filter((r) => outcomeOf(r) === 'flaky').length
      sawProductFailure = failed.some((r) => (r.failureKind ?? 'product') !== 'environment')
      gated = flaky > 0 && opts.failOnFlaky === true
      if (opts.junit) {
        const left: SkippedFlow[] = notRun.map((i) => ({ name: flows[i].name, ...(flows[i].file ? { file: flows[i].file } : {}), message: 'not run: no device was left to run it' }))
        const suites = suitesOf(ran)
        if (refused.length > 0) suites.push({ name: `tapflow-flows (cannot run on ${platform})`, results: refused.map((r) => r.result) })
        writeJUnit(opts.junit, toJUnitXmlSuites(suites, skipped, left))
        console.log(`JUnit report: ${opts.junit}`)
      }
      console.log(
        `\n${results.length - failed.length}/${eligible.length + refused.length} flows passed on ${devices} device${devices === 1 ? '' : 's'}` +
        `${flaky > 0 ? `, ${flaky} flaky` : ''}${skipped.length > 0 ? `, ${skipped.length} skipped` : ''}${notRun.length > 0 ? `, ${notRun.length} not run` : ''}`,
      )
      // A flow nobody ran was tested by nobody: that is the environment's failure, as a run that found no device is,
      // unless a product failure says more. A device that dropped out after the others ran everything changes nothing.
      if (sawProductFailure) exitCode = EXIT_FLOW_FAILED
      else if (failed.length > 0 || notRun.length > 0) exitCode = EXIT_ENV_ERROR
      if (notRun.length > 0) {
        errorMessage = `${notRun.length} flow${notRun.length === 1 ? '' : 's'} not run${problems.length > 0 ? `: ${problems.join('; ')}` : ''}`
        console.error(`✗ ${errorMessage}`)
      }
      if (flaky > 0 && opts.failOnFlaky && !sawProductFailure) {
        // 1 over 2, as a product failure is: a job that runs again on 2 must not run past the gate.
        exitCode = EXIT_FLOW_FAILED
        errorMessage = [flakyGate(flaky), ...(errorMessage ? [errorMessage] : [])].join('; ')
        console.error(`✗ ${flakyGate(flaky)}`)
      }
      return
    }

    const { sessionId, device } = await resolveSession(client, opts)
    console.log(`preparing ${device.name}...`)
    let booted: BootOutcome = {}
    // Join and boot as one attempt, retried while the Mac is busy. The session is let go before each wait, so a
    // person who wants this device is not told it is in use by a run that is only queueing (flow-runner's
    // `retryAdmission`).
    const joining = client
    await retryAdmission(async () => {
      const { watchUrl } = await joining.joinSession(sessionId)
      joinedSessionId = sessionId
      if (dashboardBase === undefined) {
        dashboardBase = watchUrl
        // Whoever started the run can watch it live from here, the boot included. **Not in CI**: the link is the
        // relay's address rewritten (`wss://host` → `https://host/…`), so a secret holding the relay URL does not
        // mask it, and a public repository's log would show the host the docs keep in a secret.
        if (!runningInCI()) console.log(`watch this run: ${watchUrl}`)
      }
      try {
        // Always send device:boot — it is idempotent on a booted device and it is
        // what initializes the agent's touch/stream state for this session (the
        // dashboard does the same on join).
        // H.264 when there is a video to keep: JPEG is several times the size and is not kept.
        booted = await joining.bootDevice(sessionId, device.id, { acceptH264: video !== undefined, ...(serviceTier ? { serviceTier } : {}), ...(runReset ? { runReset } : {}) })
      } catch (e) {
        if (admissionRefusalOf(e) !== null) {
          joining.leaveSession(sessionId)
          joinedSessionId = undefined
        }
        throw e
      }
    }, {
      timeoutMs: admissionTimeout * 1000,
      onWait: (reason, ms) => console.log(`waiting ${Math.round(ms / 1000)}s: ${ADMISSION_WAITS[reason]}`),
    })
    recorder?.reportDevice({ sessionId, id: device.id, name: device.name }, booted)
    if (runReset) printReset(booted.runReset, device.name)
    if (opts.build !== undefined && opts.install !== false) {
      console.log(`installing build ${opts.build}...`)
      await client.installApp(sessionId, opts.build)
    }

    const driver = new RelayDriver(client, sessionId, opts.build, (t) => video?.tap.touch(t))
    const relay = client
    const engineOpts = {
      ...(opts.timeout !== undefined ? { defaultTimeoutMs: Math.round(opts.timeout * 1000) } : {}),
      // A passed flow's last screen is evidence for the record; with nothing recording, it would be a screenshot per
      // flow taken for nobody.
      ...(recorder ? { captureLastScreen: true } : {}),
      ...(secrets ? { secrets } : {}),
      platform: device.platform,
      onStep: ({ label, ...mark }: Parameters<NonNullable<EngineOptions['onStep']>>[0]) => {
        // Whoever watches the run sees each step as it starts (A2), named without anything it types.
        if (mark.phase === 'start' && label) relay.activity(sessionId, `step ${mark.index + 1}: ${label}`)
        video?.tap.step(mark)
      },
    }
    const results: AttemptedFlow[] = refused.map((r) => r.result)
    let notRun: number[] = []

    for (const flowIndex of eligible) {
      const flow = flows[flowIndex]
      process.stdout.write(`▶ ${flow.name} `)
      recorder?.reportFlowStart(flowIndex, { sessionId, id: device.id, name: device.name })
      const sink = video?.lane.video(flowIndex)
      if (sink) video?.tap.begin(sink, device.platform)
      const last = await runAttempts({
        run: (n) => runFlow(flow, driver, n === 0 ? engineOpts : { ...engineOpts, captureLastScreen: false }).then((r) => resultForCI(r, opts.relay)),
        retries,
        // Cancelled meanwhile: the signal path left the session, which fails the step in flight. That failure is
        // the cancel, not the product, so it is neither printed nor recorded.
        cancelled: () => cancelling,
        onFirst: (first) => {
          if (sink) {
            // Before the end: the end is what tells the lane the failure's moment is in its last chunk.
            sink.failed = first.status === 'failed'
            video?.tap.end()
          }
          // The screen the flow ended on, failed or passed.
          mainRun.settle = () => {
            settled.set(flowIndex, first)
            recorder?.reportFlow(flowIndex, flowReport(first, device), first.failureScreenshot ?? first.lastScreenshot)
          }
          console.log(first.status === 'passed' ? `✓ (${(first.durationMs / 1000).toFixed(1)}s)` : '✗')
          if (first.status === 'failed') printFailure(first, flow, flowIndex, opts)
        },
        onRetryStart: (n) => process.stdout.write(`  retry ${n} of ${retries} `),
        onRetryEnd: (again) => console.log(retryLine(again)),
        onSettled: (result) => {
          results.push(result)
          mainRun.settle?.()
          mainRun.settle = undefined
          if (outcomeOf(result) === 'failed' && result.failureKind !== 'environment') sawProductFailure = true
          if (outcomeOf(result) === 'flaky' && opts.failOnFlaky) gated = true
          printFlaky(result, flow, target.build?.bundleId ?? undefined)
        },
      })
      if (!last) return
      printUnchecked(last)
      printNotRestored(last)
      if (last.networkNotRestored !== undefined) {
        notRun = eligible.slice(eligible.indexOf(flowIndex) + 1)
        break
      }
    }

    if (opts.junit) {
      const left: SkippedFlow[] = notRun.map((i) => ({ name: flows[i].name, ...(flows[i].file ? { file: flows[i].file } : {}), message: 'not run: an earlier flow left the device offline' }))
      writeJUnit(opts.junit, left.length > 0 ? toJUnitXmlSuites([{ name: 'tapflow-flows', results }], skipped, left) : toJUnitXml(results, skipped))
      console.log(`JUnit report: ${opts.junit}`)
    }

    const failed = results.filter((r) => outcomeOf(r) === 'failed')
    const flaky = results.filter((r) => outcomeOf(r) === 'flaky').length
    console.log(`\n${results.length - failed.length}/${results.length + notRun.length} flows passed${flaky > 0 ? `, ${flaky} flaky` : ''}${skipped.length > 0 ? `, ${skipped.length} skipped` : ''}${notRun.length > 0 ? `, ${notRun.length} not run` : ''}`)
    // All failed flows environmental → exit 2 (infrastructure, not a regression). Any
    // product failure keeps exit 1, so a real regression is never masked by a blip.
    if (failed.length > 0) {
      exitCode = failed.every((r) => (r.failureKind ?? 'product') === 'environment')
        ? EXIT_ENV_ERROR
        : EXIT_FLOW_FAILED
    }
    // As a `--parallel` run counts them: a flow nobody ran was tested by nobody.
    if (notRun.length > 0) {
      if (exitCode === 0) exitCode = EXIT_ENV_ERROR
      errorMessage = `${notRun.length} flow${notRun.length === 1 ? '' : 's'} not run: an earlier flow left the device offline`
      console.error(`✗ ${errorMessage}`)
    }
    if (flaky > 0 && opts.failOnFlaky && !sawProductFailure) {
      // 1 over 2, as a product failure is: a job that runs again on 2 must not run past the gate.
      exitCode = EXIT_FLOW_FAILED
      errorMessage = [flakyGate(flaky), ...(errorMessage ? [errorMessage] : [])].join('; ')
      console.error(`✗ ${flakyGate(flaky)}`)
    }

  } catch (e) {
    // Same as above, for a step that rejects rather than reports the leave.
    if (cancelling) return
    errorMessage = forCI((e as Error).message, opts.relay)
    console.error(`✗ ${errorMessage}`)
    if (exitCode === 0) exitCode = sawProductFailure || gated ? EXIT_FLOW_FAILED : EXIT_ENV_ERROR
  } finally {
    if (client && joinedSessionId !== undefined) {
      try {
        client.leaveSession(joinedSessionId)
      } catch (e) {
        console.error(`✗ could not leave session cleanly: ${forCI((e as Error).message, opts.relay)}`)
        if (exitCode === 0) exitCode = sawProductFailure ? EXIT_FLOW_FAILED : EXIT_ENV_ERROR
      }
    }
    // After the exit code is settled, and it never sets one. Before `disconnect`: the relay closes a run whose
    // runner's socket goes, and a record finished first is the runner's own account rather than the relay's guess.
    if (recorder && !cancelling) {
      recorder.finish({
        status: exitCode === 0 ? 'passed' : 'failed',
        exitCode,
        ...(exitCode === EXIT_ENV_ERROR ? { failureKind: 'environment' } : exitCode === EXIT_FLOW_FAILED ? { failureKind: 'product' } : {}),
        ...(errorMessage ? { errorMessage } : {}),
      })
      video?.tap.end()
      const { runId, complete } = (await drainAll(RECORD_DRAIN_MS))!
      // Incomplete has already been warned about; the id is still worth having to find what did arrive.
      if (runId) {
        console.log(`recorded as run ${runId}${complete ? '' : ' (incomplete)'}${runPage() ? `: ${runPage()}` : ''}`)
      }
    }
    client?.setStreamListener(null)
    if (!cancelling) {
      client?.disconnect()
      for (const w of workers) {
        w.client.setStreamListener(null)
        w.client.disconnect()
      }
    }
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    // Here rather than after the block: a --parallel run returns from inside it.
    if (!cancelling) {
      try {
        writeResult(exitCode)
      } catch (e) {
        // As a JUnit report that cannot be written: a green job must not follow a file its next step will not find.
        console.error(`✗ --result: ${(e as Error).message}`)
        if (exitCode === 0) exitCode = EXIT_ENV_ERROR
      }
      writeSummary(errorMessage)
      process.exitCode = exitCode
    }
  }
}
