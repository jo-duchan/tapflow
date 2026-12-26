import fs from 'fs'
import path from 'path'
import { createHash } from 'crypto'
import { spawn, type SpawnOptions } from 'child_process'
import { fileURLToPath } from 'url'
import type { Readable, Writable } from 'stream'
import { confirm, isCancel } from '@clack/prompts'
import { z } from 'zod'
import { parseFlow, RelayClient, resolveToken, describeConnectError, formatError } from '@tapflowio/flow-runner'
import { BOLD, DIM, GREEN, R, RED, YELLOW } from '../lib/print.js'
import { isInteractive } from '../lib/interactive.js'
import {
  IMPORT_REPORT_DIR,
  commonDir,
  finishedHeader,
  firstLine,
  importedFrom,
  insideReally,
  within,
  type FlowImportOptions,
  type ImportOut,
} from './flow-import.js'

/** Formats with nothing to convert mechanically: each test file goes to the agent whole. */
export const CODE_FORMATS = ['appium', 'espresso', 'xcuitest'] as const

/** The files a directory contributes for each code format. A file named on its own is taken whatever it is called. */
const TEST_FILE: Record<(typeof CODE_FORMATS)[number], RegExp> = {
  appium: /\.(?:[cm]?[jt]sx?|py|java|kt|rb|cs)$/i,
  espresso: /\.(?:java|kt)$/i,
  xcuitest: /\.(?:swift|m)$/i,
}

/**
 * The MCP server release with `get_testing_guide` topic `migration` (#1488) and `connect_device` `reset` / `buildId`
 * (#1490). The request names it, since an older server the agent starts would quietly lack both.
 */
export const MIN_MCP_SERVER = '0.36.0'
const DEFAULT_AGENT_TIMEOUT_MINUTES = 20
/** Measured 2026-12-18 on iOS: about 4–5 min and 50–100 agent turns per flow. */
const MINUTES_PER_UNIT = 5
/** A unit replayed without the agent: its gates only. */
const MINUTES_PER_REPLAY = 1
/** Between a timed-out agent's SIGTERM and the SIGKILL that follows if its group is still there. */
const KILL_GRACE_MS = 5_000
/** How long the gate waits for the agent's session to let go of the device, and how often it asks. */
const DEVICE_FREE_TIMEOUT_MS = 120_000
const DEVICE_POLL_MS = 2_000
/** How long one device check waits for the relay to complete the WebSocket upgrade. */
const RELAY_HANDSHAKE_MS = 10_000
/** The longest `--agent-timeout` a timer can hold: setTimeout fires at once past 2^31-1 ms. */
const MAX_AGENT_TIMEOUT_MINUTES = Math.floor(2_147_483_647 / 60_000)
/** The relay `flow run` reaches by default, which the gate it spawns reaches too. */
const DEFAULT_RELAY = 'ws://localhost:4000'

const EXIT_INCOMPLETE = 1
const EXIT_USAGE = 2
const EXIT_INTERRUPTED = 130

export interface AgentSettings {
  command: string
  args: string[]
  device: string
  build: string
  /** The relay `flow run` reaches, and its token: given to the device wait and to every gate, as `flow run` takes them.
   *  The token goes to the gate in its environment, not its arguments, which other users of the machine can read. */
  relay: string | undefined
  token: string | undefined
  timeoutMs: number
  limit: number | undefined
  yes: boolean
}

/** One agent run: an entry flow with gaps, or one test file. */
export interface AgentUnit {
  /** The report key plus the path relative to the inputs, without its extension (`e2e/login`). */
  id: string
  /** As every report names a file: relative to the working directory, with `/`. */
  source: string
  /** The gap report, for a Maestro flow. */
  report?: string
  hash: string
  /** Where the flows it yields go once they pass. */
  outDir: string
}

/** The part of a child process this command uses, so a test can stand in for one. */
export interface ChildLike {
  readonly pid?: number | undefined
  readonly stdin: Writable | null
  readonly stdout: Readable | null
  readonly stderr: Readable | null
  once(event: 'exit' | 'close', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown
  once(event: 'error', listener: (err: Error) => void): unknown
}

export type DeviceState = 'free' | 'busy' | { error: string }

/** Everything `--agent` reaches outside this process, injectable so tests run no process, wait no time and ask no one. */
export interface AgentDeps {
  spawn: (command: string, args: readonly string[], options: SpawnOptions) => ChildLike
  kill: (pid: number, signal: NodeJS.Signals) => void
  now: () => number
  sleep: (ms: number) => Promise<void>
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
  deviceState: (device: string, relay: string | undefined, token: string | undefined) => Promise<DeviceState>
  confirm: (message: string) => Promise<boolean>
  interactive: () => boolean
  /** Ctrl-C, SIGTERM and SIGHUP; returns the function that stops listening. */
  onInterrupt: (handler: () => void) => () => void
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  /** The gate is this CLI run again, so it can only be what the person installed. */
  execPath: string
  cliBin: string
}

export function defaultAgentDeps(): AgentDeps {
  return {
    spawn: (command, args, options) => spawn(command, args, options),
    kill: (pid, signal) => process.kill(pid, signal),
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as NodeJS.Timeout),
    deviceState: relayDeviceState,
    confirm: async (message) => {
      const answer = await confirm({ message })
      return !isCancel(answer) && answer
    },
    interactive: isInteractive,
    onInterrupt: (handler) => {
      // SIGHUP too: the agent runs in its own process group, so a closed terminal would not reach it otherwise.
      const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
      for (const s of signals) process.on(s, handler)
      return () => {
        for (const s of signals) process.off(s, handler)
      }
    },
    platform: process.platform,
    env: process.env,
    execPath: process.execPath,
    cliBin: fileURLToPath(new URL('../../bin/tapflow.js', import.meta.url)),
  }
}

/** Whether the device is held, asked of the relay `flow run` reaches (`--relay`, else its default). A WebSocket to that
 *  relay, nothing else. */
export async function relayDeviceState(
  device: string, relay: string | undefined, token: string | undefined, handshakeTimeoutMs = RELAY_HANDSHAKE_MS,
): Promise<DeviceState> {
  let client: RelayClient | undefined
  const relayUrl = relay ?? DEFAULT_RELAY
  try {
    client = new RelayClient(relayUrl, token ?? resolveToken({ relayUrl, warn: () => {} }))
    try {
      await client.connect({ handshakeTimeoutMs })
    } catch (e) {
      return { error: `cannot ask the relay at ${relayUrl} whether "${device}" is free: ${describeConnectError(e)}` }
    }
    const matches = (await client.listDevices()).flatMap((s) => s.devices).filter((d) => d.name === device)
    if (matches.length === 0) return { error: `device "${device}" not found on the relay` }
    return matches.some((d) => d.busy) ? 'busy' : 'free'
  } catch (e) {
    return { error: formatError(e) }
  } finally {
    client?.disconnect()
  }
}

/**
 * A command line split the way a POSIX shell splits words, without running one: single quotes keep everything, double
 * quotes keep everything but a backslash before `"`, `\`, `$` or a backtick, and a backslash outside quotes keeps the
 * next character. Nothing is expanded.
 */
export function splitCommandLine(line: string): string[] {
  const words: string[] = []
  let word = ''
  let inWord = false
  let quote: '"' | "'" | undefined
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (quote === "'") {
      if (c === "'") quote = undefined
      else word += c
    } else if (quote === '"') {
      if (c === '"') quote = undefined
      else if (c === '\\' && i + 1 < line.length && '"\\$`'.includes(line[i + 1]!)) word += line[++i]
      else word += c
    } else if (c === "'" || c === '"') {
      quote = c
      inWord = true
    } else if (c === '\\') {
      if (i + 1 >= line.length) throw new Error('ends with a backslash')
      word += line[++i]
      inWord = true
    } else if (/\s/.test(c)) {
      if (inWord) words.push(word)
      word = ''
      inWord = false
    } else {
      word += c
      inWord = true
    }
  }
  if (quote !== undefined) throw new Error(`has an unclosed ${quote}`)
  if (inWord) words.push(word)
  return words
}

const AGENT_ONLY: [keyof FlowImportOptions, string][] = [
  ['device', '--device'], ['build', '--build'], ['relay', '--relay'], ['token', '--token'], ['agentTimeout', '--agent-timeout'],
  ['limit', '--limit'], ['yes', '--yes'],
]

/** `--agent` and the options that go with it: `undefined` without it, the settings, or the usage error to print. */
export function agentUsage(opts: FlowImportOptions, platform: NodeJS.Platform): AgentSettings | string | undefined {
  if (opts.agent === undefined) {
    const given = AGENT_ONLY.filter(([k]) => opts[k] !== undefined && opts[k] !== false).map(([, flag]) => flag)
    return given.length === 0 ? undefined : `${given.join(', ')} ${given.length === 1 ? 'applies' : 'apply'} to \`flow import\` only with --agent`
  }
  // Stopping an agent means stopping what it started too, its MCP server among them: a process group, which Windows
  // does not have in this form.
  if (platform === 'win32') return '--agent runs on macOS and Linux only; on Windows, run flow import without it and give the reports to your agent yourself'
  if (typeof opts.agent !== 'string' || opts.agent.trim() === '') return "--agent takes the command that runs your AI agent, e.g. --agent 'claude -p'"
  let words: string[]
  try {
    words = splitCommandLine(opts.agent)
  } catch (e) {
    return `--agent ${(e as Error).message}`
  }
  if (words.length === 0) return "--agent takes the command that runs your AI agent, e.g. --agent 'claude -p'"
  const device = opts.device === undefined ? '' : String(opts.device)
  const build = opts.build === undefined ? '' : String(opts.build)
  if (device === '' || build === '') return '--agent needs --device <name> and --build <id>: the device and the build every test is captured and replayed on'
  if (!/^\d+$/.test(build)) return `--build takes a build id, a number (got ${JSON.stringify(build)})`
  const minutes = opts.agentTimeout === undefined ? DEFAULT_AGENT_TIMEOUT_MINUTES : Number(opts.agentTimeout)
  if (!Number.isFinite(minutes) || minutes <= 0) return '--agent-timeout takes a number of minutes above 0'
  if (minutes > MAX_AGENT_TIMEOUT_MINUTES) return `--agent-timeout takes at most ${MAX_AGENT_TIMEOUT_MINUTES} minutes`
  const limit = opts.limit === undefined ? undefined : Number(opts.limit)
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) return '--limit takes a whole number of units, 1 or more'
  const relay = typeof opts.relay === 'string' && opts.relay !== '' ? opts.relay : undefined
  const token = typeof opts.token === 'string' && opts.token !== '' ? opts.token : undefined
  return { command: words[0]!, args: words.slice(1), device, build, relay, token, timeoutMs: minutes * 60_000, limit, yes: opts.yes === true }
}

/** What the agent's result says changed in the source, and so whether a finished unit is still finished. */
export function sourceHash(files: string[]): string {
  const hash = createHash('sha256')
  for (const file of files) {
    hash.update(`${file}\0`)
    try {
      hash.update(fs.readFileSync(file))
    } catch {
      hash.update('\0unreadable')
    }
    hash.update('\0')
  }
  return hash.digest('hex')
}

/** Each test file an input names, as one unit. A directory contributes the format's files under it. */
export function collectSpecUnits(inputs: string[], format: string, out: ImportOut, cwd: string, display: (p: string) => string): AgentUnit[] {
  const pattern = TEST_FILE[format as (typeof CODE_FORMATS)[number]]
  const files: string[] = []
  const dirs: string[] = []
  for (const input of inputs) {
    const abs = path.resolve(cwd, input)
    let stat: fs.Stats
    try {
      stat = fs.statSync(abs)
    } catch {
      throw new Error(`${input}: no such file or directory`)
    }
    if (stat.isDirectory()) {
      dirs.push(abs)
      walk(abs, pattern, files)
    } else {
      dirs.push(path.dirname(abs))
      files.push(abs)
    }
  }
  const unique = [...new Set(files)].sort()
  if (unique.length === 0) throw new Error(`no ${format} test files found in ${inputs.join(', ')}`)
  if (unique.some((f) => path.isAbsolute(path.relative(cwd, f)))) throw new Error('a test file on another drive than the working directory cannot be imported; run the import from that drive')
  const base = commonDir(dirs)
  const ids = new Map<string, string>()
  return unique.map((file) => {
    const rel = path.relative(base, file).replace(/\.[^./\\]+$/, '')
    const id = path.join(out.reportKey, rel).split(path.sep).join('/')
    // `login.js` and `login.ts` side by side would share a result file and a staging directory.
    const other = ids.get(id.toLowerCase())
    if (other !== undefined) throw new Error(`${display(other)} and ${display(file)} would share the unit ${id}; import them separately`)
    ids.set(id.toLowerCase(), file)
    return { id, source: display(file), hash: sourceHash([file]), outDir: path.join(out.outDir, path.dirname(rel)) }
  })
}

function walk(dir: string, pattern: RegExp, files: string[]): void {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, pattern, files)
    else if (e.isFile() && pattern.test(e.name)) files.push(p)
  }
}

interface UnitPaths {
  request: string
  result: string
  log: string
  gateLog: string
  staging: string
}

function unitPaths(cwd: string, id: string): UnitPaths {
  const base = path.join(path.resolve(cwd, IMPORT_REPORT_DIR), ...id.split('/'))
  return { request: `${base}.request.md`, result: `${base}.agent.json`, log: `${base}.agent.log`, gateLog: `${base}.gate.log`, staging: `${base}.staging` }
}

/**
 * What the agent is asked. Paths only, never the source's contents: the agent reads what it is allowed to, and the
 * request a person can open beside the log stays short. It points at the migration guide rather than repeating it.
 */
export function buildRequest(unit: AgentUnit, settings: AgentSettings, paths: UnitPaths, display: (p: string) => string): string {
  const base = path.basename(unit.id)
  const source = unit.report !== undefined
    ? `- The Maestro flow ${unit.source}, which \`tapflow flow import\` could not convert completely. Its report, ${unit.report}, lists each step it converted and each gap left to fill.`
    : `- The test file ${unit.source}. Every test in it is to be moved.`
  return [
    `# Move tests into tapflow flows`,
    '',
    `This uses the tapflow MCP server, version ${MIN_MCP_SERVER} or later.`,
    '',
    'Source:',
    source,
    '',
    'Steps:',
    '1. Call get_testing_guide with topic "migration", and follow it.',
    `2. Find the session of the device named "${settings.device}" with list_devices. Open each capture with connect_device { sessionId, capture: true, reset: true, buildId: ${settings.build} }, and start each test over the same way. If its reset fails because the device is shut down, call boot_device and open it again.`,
    `3. Save only the YAML capture_flow returned, and only into this directory: ${display(paths.staging)}/`,
    `   Name the file ${base}.yaml, or ${base}-<test>.yaml for each test when the source has several, with <test> written in lowercase letters, digits and dashes (e.g. ${base}-signs-in.yaml).`,
    `4. Write ${display(paths.result)} as JSON, naming every test in the source once:`,
    '   {"converted": [{"test": "...", "flow": "<file name>", "dropped": [{"check": "...", "reason": "..."}]}], "notCarriedOver": [{"test": "...", "reason": "..."}], "blocked": [{"test": "...", "reason": "..."}]}',
    '   Under "dropped", list each assertion or step of a converted test that its flow does not carry over, as the source wrote it.',
    '5. Call disconnect_device when you are done.',
    '',
    'tapflow replays each saved flow itself afterwards, after a reset and an install of the build, and keeps only the ones that pass.',
    '',
  ].join('\n')
}

const RESULT = z.object({
  /** `dropped`: what a converted test's flow does not carry over (an assertion, a step), so the summary says the flow checks
   *  less than its source did rather than reading as a full conversion (12-19 device check: an alert-gone check was lost
   *  and only the agent's log said so). */
  // Read on its own (DROPPED), so a malformed list loses only itself: `"dropped": null` or an item with no reason must not
  // turn the whole result into "agent gave no result" and cost another agent run (review of this change).
  converted: z.array(z.object({ test: z.string(), flow: z.string(), dropped: z.unknown().optional() }).loose()),
  notCarriedOver: z.array(z.object({ test: z.string(), reason: z.string() }).loose()),
  blocked: z.array(z.object({ test: z.string(), reason: z.string() }).loose()),
}).loose()
type AgentResult = z.infer<typeof RESULT>
const DROPPED = z.array(z.object({ check: z.string(), reason: z.string() }).loose())

/** What tapflow adds to the result file once it has gated the unit; resume reads it, never the agent's own claims. */
const STATE = z.object({ tapflow: z.object({
  sourceHash: z.string(), done: z.boolean(), flows: z.array(z.string()),
  /** Whose state this is: the source and output directory, as displayed. A unit id names a path, and two imports (two
   *  sources to one --out, or one source to `e2e` and `.tapflow/flows/e2e`) can share one. */
  source: z.string().optional(),
  out: z.string().optional(),
  /** sha256 of each flow file as tapflow placed it, by its path: one that still matches was not edited since. */
  placed: z.record(z.string(), z.string()).optional(),
  /** The build the agent captured against; a rerun on another build runs the agent again. */
  build: z.string().optional(),
  /** Staged flows the gate gave no verdict on (a secret the environment lacked, a device it could not use), when the
   *  agent's part was otherwise final: nothing failed, nothing collided, the agent finished and wrote its result. A rerun
   *  replays only these, without the agent, so what the person was told to set is what the next run reads (#1095's 3rd
   *  trial: a rerun ran the agent again, which named the secret anew and stopped again). */
  gatePending: z.array(z.string()).optional(),
}) })

/** Why the state at a unit's paths is another import's, or `undefined` when it is this one's (or there is none). */
function foreignState(unit: AgentUnit, ctx: AgentContext): string | undefined {
  const state = STATE.safeParse(readJson(unitPaths(ctx.cwd, unit.id).result))
  if (!state.success) return undefined
  const { source, out } = state.data.tapflow
  const here = ctx.display(unit.outDir)
  if (source !== undefined && source !== unit.source) return `its state belongs to an import of ${source}, not ${unit.source}`
  if (out !== undefined && out !== here) return `its state belongs to an import into ${out}, not ${here}`
  return undefined
}

/**
 * The staged flows a rerun replays without the agent, or `undefined` when the agent runs: only what an earlier run of this
 * import, source and build left with no verdict, each still a file in staging under a name the unit was asked for.
 */
function resumable(unit: AgentUnit, ctx: AgentContext): string[] | undefined {
  if (ctx.overwrite) return undefined
  const paths = unitPaths(ctx.cwd, unit.id)
  const raw = readJson(paths.result)
  const state = STATE.safeParse(raw)
  if (!state.success || !RESULT.safeParse(raw).success) return undefined
  const { sourceHash: hash, source, out, build, gatePending } = state.data.tapflow
  if (hash !== unit.hash || source !== unit.source || out !== ctx.display(unit.outDir) || build !== ctx.build) return undefined
  if (gatePending === undefined || gatePending.length === 0) return undefined
  const asked = unitFlowName(unit)
  const staged = (name: string) => { try { return fs.lstatSync(path.join(paths.staging, name)).isFile() } catch { return false } }
  return gatePending.every((n) => asked.test(n) && staged(n)) ? gatePending : undefined
}

/** The flows an earlier run placed that are still this source's, for a rerun that keeps them. */
function placedFlowsBefore(unit: AgentUnit, ctx: AgentContext): string[] {
  const state = STATE.safeParse(readJson(unitPaths(ctx.cwd, unit.id).result))
  return state.success ? state.data.tapflow.flows.filter((f) => importedFrom(path.resolve(ctx.cwd, f), unit.source)) : []
}

/** What earlier runs of a unit placed, read before its result file is removed for the new run. */
function placedBefore(file: string): Record<string, string> {
  const state = STATE.safeParse(readJson(file))
  return state.success ? { ...(state.data.tapflow.placed ?? {}) } : {}
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as unknown
  } catch {
    return undefined
  }
}

type FlowOutcome =
  | { kind: 'converted'; file: string; name: string; fingerprint: string }
  | { kind: 'failed'; file: string; step: string }
  | { kind: 'gate-not-run'; file: string; why: string }
  | { kind: 'needs-secret'; file: string; names: string[] }
  /** `stray`: a file under a name the unit was not asked for, which says nothing about the flows it was asked for. */
  | { kind: 'exists'; file: string; dest: string; stray?: true }

interface UnitOutcome {
  unit: AgentUnit
  timedOut: boolean
  result: AgentResult | undefined
  flows: FlowOutcome[]
  /** Flows the agent reported that were not replayed and placed under that name. */
  missing: number
  complete: boolean
  minutes: number
  /** Whether the next run replays the flows left without a verdict, without the agent (`gatePending` was saved). */
  replayNext: boolean
}

export interface AgentContext extends AgentSettings {
  cwd: string
  overwrite: boolean
  display: (p: string) => string
}

/**
 * Runs the person's agent once per unit, one unit at a time, and keeps a flow only after tapflow's own `flow run`
 * passes it. tapflow calls no model: the only processes it starts are the agent command and itself.
 */
export async function runAgentUnits(units: AgentUnit[], ctx: AgentContext, partial: Partial<AgentDeps> = {}): Promise<number> {
  const deps: AgentDeps = { ...defaultAgentDeps(), ...partial }
  const { display } = ctx
  console.log()
  if (units.length === 0) {
    console.log('--agent: nothing left for the agent to finish')
    return 0
  }

  // Every path a unit writes or deletes is checked before the first change: a link below the report directory
  // (`.tapflow/import/e2e`) would carry a delete or a write out of the working directory.
  for (const u of units) {
    const astray = Object.values(unitPaths(ctx.cwd, u.id)).find((p) => !insideReally(ctx.cwd, p))
    if (astray !== undefined) {
      console.error(`✗ ${display(astray)} leads outside the working directory, or nowhere, through a link; move the link, or pass another --out`)
      return EXIT_USAGE
    }
  }

  const skipped: AgentUnit[] = []
  const pending: AgentUnit[] = []
  const foreign: AgentUnit[] = []
  for (const u of units) {
    // Nothing of another import's unit is read, run or deleted; it is named, and left as it is.
    const whose = foreignState(u, ctx)
    if (whose !== undefined) {
      console.error(`${RED}✗${R} ${u.id}: ${whose}; import it to another --out, or move ${display(unitPaths(ctx.cwd, u.id).result)}`)
      foreign.push(u)
    } else (!ctx.overwrite && isDone(u, ctx) ? skipped : pending).push(u)
  }
  const toRun = ctx.limit === undefined ? pending : pending.slice(0, ctx.limit)
  const notRun = [...pending.slice(toRun.length), ...foreign]

  for (const u of skipped) console.log(`${GREEN}✓${R} ${u.id} ${DIM}— converted by an earlier run, source unchanged (--overwrite runs it again)${R}`)
  if (toRun.length === 0) return summarize([], skipped, notRun)

  const resumes = new Map(toRun.map((u) => [u, resumable(u, ctx)] as const))
  const replays = toRun.filter((u) => resumes.get(u) !== undefined).length
  console.log(`${BOLD}${toRun.length} ${toRun.length === 1 ? 'unit' : 'units'} for ${[ctx.command, ...ctx.args].join(' ')}${R} on ${ctx.device}, build ${ctx.build}:`)
  for (const u of toRun) {
    const pending = resumes.get(u)
    console.log(`    ${u.id} ${DIM}(${u.report ?? u.source})${pending !== undefined ? ` — replay ${pending.join(', ')} the agent left staged, without the agent (--overwrite runs it again)` : ''}${R}`)
  }
  if (notRun.length > foreign.length) console.log(`    ${DIM}and ${notRun.length - foreign.length} not run this time (--limit ${String(ctx.limit)})${R}`)
  const minutes = (toRun.length - replays) * MINUTES_PER_UNIT + replays * MINUTES_PER_REPLAY
  const each = replays === toRun.length ? `About ${MINUTES_PER_REPLAY} min each replayed without the agent`
    : `About ${MINUTES_PER_UNIT} min each on iOS${replays > 0 ? ` (${MINUTES_PER_REPLAY} min each replayed without the agent)` : ''}`
  // The time limit is the agent's: a replay without it has none of its own here.
  console.log(`${each}, one at a time: about ${minutes < 60 ? `${minutes} min` : `${Math.round(minutes / 6) / 10} h`}${replays < toRun.length ? `; each agent run stops after ${ctx.timeoutMs / 60_000} min` : ''}.`)
  console.log(`${YELLOW}!${R} On iOS each reset clears every app's keychain and permission grants on ${ctx.device}, not only this app's.`)
  console.log(`${YELLOW}!${R} What a sign-in test types reaches the agent and its model provider: use test accounts only.`)

  if (!ctx.yes) {
    if (!deps.interactive()) {
      console.error('✗ --agent asks before it starts; pass --yes to run without asking (in CI, for example)')
      return EXIT_USAGE
    }
    if (!(await deps.confirm(`Run the agent on ${toRun.length} ${toRun.length === 1 ? 'unit' : 'units'}?`))) {
      console.log('Nothing was run.')
      return EXIT_INCOMPLETE
    }
  }

  let interrupted = false
  // The agent's group, or the gate replaying a flow: whichever is running is what an interrupt stops.
  let stopRunning: (() => void) | undefined
  const stopListening = deps.onInterrupt(() => {
    interrupted = true
    stopRunning?.()
  })
  const outcomes: UnitOutcome[] = []
  try {
    for (const [i, unit] of toRun.entries()) {
      if (interrupted) break
      console.log(`\n${BOLD}[${i + 1}/${toRun.length}] ${unit.id}${R}`)
      const started = deps.now()
      const paths = unitPaths(ctx.cwd, unit.id)
      const placed = placedBefore(paths.result)
      const pending = resumes.get(unit)
      // A unit the agent finished, with only gates left, is replayed as it was staged: the agent's work is fixed, the
      // person supplied what was missing, and the gate decides, as Manual's Verify follows its Edit. Any other unit run
      // again starts clean: what an earlier run staged, and its result, describe a run that is over.
      const earlier = pending !== undefined ? placedFlowsBefore(unit, ctx) : []
      let run: { timedOut: boolean } | { error: string }
      if (pending !== undefined) {
        console.log(`${DIM}replaying ${pending.join(', ')} without the agent${R}`)
        run = { timedOut: false }
      } else {
        fs.mkdirSync(path.dirname(paths.request), { recursive: true })
        fs.rmSync(paths.staging, { recursive: true, force: true })
        fs.rmSync(paths.result, { force: true })
        fs.rmSync(paths.gateLog, { force: true })
        fs.mkdirSync(paths.staging, { recursive: true })
        const request = buildRequest(unit, ctx, paths, display)
        fs.writeFileSync(paths.request, request)
        run = await runAgent(ctx, paths, request, deps, (stop) => { stopRunning = stop })
        stopRunning = undefined
      }
      // What earlier runs placed is kept on every way out: the agent may have written that key itself in the meantime.
      const owner = { source: unit.source, out: display(unit.outDir) }
      const unfinished = () => fs.writeFileSync(paths.result, `${JSON.stringify({ tapflow: { sourceHash: unit.hash, done: false, flows: [], placed, ...owner } }, null, 2)}\n`)
      if ('error' in run) {
        unfinished()
        console.error(`✗ the agent command did not start: ${run.error}`)
        return EXIT_USAGE
      }
      if (interrupted) {
        unfinished()
        break
      }

      const raw = readJson(paths.result)
      const parsed = RESULT.safeParse(raw)
      const result = parsed.success ? parsed.data : undefined
      const flows = await gateUnit(unit, ctx, paths, deps, () => interrupted, placed, (stop) => { stopRunning = stop }, pending && new Set(pending))
      stopRunning = undefined
      const converted = flows.flatMap((f) => (f.kind === 'converted' ? [f] : []))
      for (const f of converted) placed[f.file] = f.fingerprint
      // Every flow the agent reported has to be one tapflow replayed and placed under that name: another flow passing
      // in its stead says nothing about the test it was reported for.
      const kept = new Set([...converted.map((f) => f.name), ...earlier.map((f) => path.basename(f))])
      const missing = result?.converted.filter((c) => !kept.has(path.basename(c.flow))).length ?? 0
      const complete = !run.timedOut && result !== undefined && result.converted.length > 0 && missing === 0 &&
        converted.length === flows.length && result.notCarriedOver.length === 0 && result.blocked.length === 0
      // Always tapflow's own state, over anything the agent wrote under that key: resume trusts only this.
      const blocked = run.timedOut || result === undefined || flows.some((f) => f.kind === 'failed' || (f.kind === 'exists' && f.stray !== true))
      const gatePending = blocked ? [] : flows.flatMap((f) => (f.kind === 'needs-secret' || f.kind === 'gate-not-run' ? [path.basename(f.file)] : []))
      const state = {
        sourceHash: unit.hash, done: complete, flows: [...new Set([...earlier, ...converted.map((f) => f.file)])], placed, ...owner,
        build: ctx.build, ...(gatePending.length > 0 ? { gatePending } : {}),
      }
      const agentWrote = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : {}
      fs.writeFileSync(paths.result, `${JSON.stringify({ ...agentWrote, tapflow: state }, null, 2)}\n`)
      const outcome: UnitOutcome = { unit, timedOut: run.timedOut, result, flows, missing, complete, minutes: (deps.now() - started) / 60_000, replayNext: gatePending.length > 0 }
      outcomes.push(outcome)
      printUnit(outcome, ctx)
    }
  } finally {
    stopListening()
  }
  const code = summarize(outcomes, skipped, [...notRun, ...toRun.slice(outcomes.length)])
  return interrupted ? EXIT_INTERRUPTED : code
}

/** Converted by an earlier run, from the same source, with every flow it kept still in place. */
function isDone(unit: AgentUnit, ctx: AgentContext): boolean {
  const state = STATE.safeParse(readJson(unitPaths(ctx.cwd, unit.id).result))
  if (!state.success) return false
  const { sourceHash: hash, done, flows, source, out } = state.data.tapflow
  return done && hash === unit.hash && source === unit.source && out === ctx.display(unit.outDir) && flows.length > 0 && flows.every((f) => importedFrom(path.resolve(ctx.cwd, f), unit.source))
}

function killGroup(deps: AgentDeps, pid: number, sig: NodeJS.Signals): void {
  signal(deps, -pid, sig)
}

function signal(deps: AgentDeps, pid: number, sig: NodeJS.Signals): void {
  try {
    deps.kill(pid, sig)
  } catch {
    // Already gone.
  }
}

async function runAgent(
  ctx: AgentContext, paths: UnitPaths, request: string, deps: AgentDeps, onStart: (stop: () => void) => void,
): Promise<{ timedOut: boolean } | { error: string }> {
  const requestPath = ctx.display(paths.request)
  const byPath = [ctx.command, ...ctx.args].some((w) => w.includes('{request}'))
  const args = ctx.args.map((a) => a.replaceAll('{request}', requestPath))
  const command = ctx.command.replaceAll('{request}', requestPath)
  const log = fs.openSync(paths.log, 'w')
  let child: ChildLike
  try {
    // Its own process group, so a timeout or Ctrl-C reaches what it started too (its MCP server, a shell tool).
    child = deps.spawn(command, args, { cwd: ctx.cwd, env: deps.env, detached: true, stdio: [byPath ? 'ignore' : 'pipe', log, log] })
  } catch (e) {
    fs.closeSync(log)
    return { error: (e as Error).message }
  }
  fs.closeSync(log)
  return new Promise((resolve) => {
    let timedOut = false
    let killTimer: unknown
    const pid = child.pid
    // SIGTERM first, so the agent can let go of its session; SIGKILL if its group is still there after the grace.
    const stop = (): void => {
      if (pid === undefined || killTimer !== undefined) return
      killGroup(deps, pid, 'SIGTERM')
      killTimer = deps.setTimer(() => killGroup(deps, pid, 'SIGKILL'), KILL_GRACE_MS)
    }
    if (pid !== undefined) onStart(stop)
    // No pid means the spawn failed, and 'error' follows.
    const timer = pid === undefined ? undefined : deps.setTimer(() => {
      timedOut = true
      console.log(`${YELLOW}timed out${R} after ${ctx.timeoutMs / 60_000} min; stopping the agent`)
      stop()
    }, ctx.timeoutMs)
    child.once('error', (e) => {
      if (timer !== undefined) deps.clearTimer(timer)
      resolve({ error: `${command}: ${e.message}` })
    })
    child.once('exit', () => {
      if (timer !== undefined) deps.clearTimer(timer)
      if (killTimer !== undefined) deps.clearTimer(killTimer)
      // The leader is gone, on its own or not. Whatever it left in its group (an MCP server, a shell tool) would keep
      // the device busy or write into staging after it is read, so it goes too.
      if (pid !== undefined) killGroup(deps, pid, 'SIGKILL')
      resolve({ timedOut })
    })
    if (child.stdin !== null) {
      // An agent that never reads its stdin closes it early; that is not this run's failure.
      child.stdin.on('error', () => {})
      child.stdin.end(request)
    }
  })
}

/** Every flow the agent left in the staging directory, replayed by `flow run` and moved into --out if it passes. */
async function gateUnit(
  unit: AgentUnit, ctx: AgentContext, paths: UnitPaths, deps: AgentDeps, interrupted: () => boolean,
  placed: Readonly<Record<string, string>>, onGate: (stop: () => void) => void, only?: ReadonlySet<string>,
): Promise<FlowOutcome[]> {
  let names: string[]
  try {
    // A rerun without the agent replays only what the earlier run left pending: a file that appeared in staging since
    // was written by nobody this command asked.
    names = fs.readdirSync(paths.staging).filter((n) => /\.ya?ml$/i.test(n) && !/\.failed\.ya?ml$/i.test(n) && (only === undefined || only.has(n))).sort()
  } catch {
    names = []
  }
  const outcomes: FlowOutcome[] = []
  let watchShown = false
  for (const name of names) {
    const file = path.join(paths.staging, name)
    const shown = ctx.display(file)
    // A link the agent left could point anywhere; only a file it wrote is replayed and moved.
    if (!fs.lstatSync(file).isFile()) continue
    // Only the names the request gave: another name could be another unit's flow, which this one would then hold.
    if (!unitFlowName(unit).test(name)) {
      outcomes.push({ kind: 'exists', file: shown, dest: `not a name this unit was asked for (${path.basename(unit.id)}.yaml or ${path.basename(unit.id)}-<test>.yaml)`, stray: true })
      continue
    }
    const text = fs.readFileSync(file, 'utf-8')
    let secrets: string[]
    try {
      const flow = parseFlow(text, name)
      secrets = [...new Set(flow.steps.flatMap((s) => (s.type === 'inputSecret' ? [s.name] : [])))]
    } catch (e) {
      outcomes.push({ kind: 'failed', file: markFailed(file, ctx), step: (e as Error).message })
      continue
    }
    const missing = secrets.filter((s) => (deps.env[s] ?? '') === '')
    if (missing.length > 0) {
      outcomes.push({ kind: 'needs-secret', file: shown, names: missing })
      continue
    }
    if (interrupted()) {
      outcomes.push({ kind: 'gate-not-run', file: shown, why: 'interrupted' })
      continue
    }
    // Before every gate: `flow run` refuses a busy device at once, and the gate before this one may still be letting go.
    const deviceProblem = await waitForDevice(ctx, deps, interrupted)
    if (deviceProblem !== undefined) {
      outcomes.push({ kind: 'gate-not-run', file: shown, why: deviceProblem })
      continue
    }
    // Checked again here: the wait may have ended because the device came free just as an interrupt arrived.
    if (interrupted()) {
      outcomes.push({ kind: 'gate-not-run', file: shown, why: 'interrupted' })
      continue
    }
    const gate = await runGate(file, secrets, ctx, paths, deps, onGate)
    if (!watchShown && gate.watch !== undefined) {
      watchShown = true
      console.log(`${DIM}${gate.watch}${R}`)
    }
    if (gate.code === 0) outcomes.push(place(file, name, text, unit, ctx, placed))
    else if (gate.code === 1) outcomes.push({ kind: 'failed', file: markFailed(file, ctx), step: gate.failure ?? 'the replay failed' })
    else outcomes.push({ kind: 'gate-not-run', file: shown, why: gate.failure ?? `flow run exited ${String(gate.code)}` })
  }
  return outcomes
}

/** `<base>.yaml`, or `<base>-<test>.yaml` with the test in lowercase letters, digits and dashes. */
export function unitFlowName(unit: AgentUnit): RegExp {
  const base = path.basename(unit.id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^${base}(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?\\.ya?ml$`)
}

/** Until the agent's session has let go of the device: `undefined` once it is free, else why the gate cannot run. */
async function waitForDevice(ctx: Pick<AgentSettings, 'device' | 'relay' | 'token'>, deps: AgentDeps, interrupted: () => boolean): Promise<string | undefined> {
  const { device } = ctx
  const deadline = deps.now() + DEVICE_FREE_TIMEOUT_MS
  // periodic: cli-import-device-wait
  for (;;) {
    const state = await deps.deviceState(device, ctx.relay, ctx.token)
    if (interrupted()) return 'interrupted'
    if (state === 'free') return undefined
    if (state !== 'busy') return state.error
    if (interrupted()) return 'interrupted'
    if (deps.now() >= deadline) return `device "${device}" was still in use ${DEVICE_FREE_TIMEOUT_MS / 1000} s after the agent ended; is its session still connected?`
    await deps.sleep(DEVICE_POLL_MS)
  }
}

async function runGate(
  file: string, secrets: string[], ctx: AgentContext, paths: UnitPaths, deps: AgentDeps, onStart: (stop: () => void) => void,
): Promise<{ code: number | null; failure?: string; watch?: string }> {
  // Reset and install stay at their defaults, so the flow starts as CI will start it. No record: a migration's
  // replays are not runs a team wants in its history.
  const args = [deps.cliBin, 'flow', 'run', file, '--device', ctx.device, '--build', ctx.build, '--no-record',
    ...(ctx.relay !== undefined ? ['--relay', ctx.relay] : []), ...secrets.flatMap((s) => ['--secret', s])]
  const env = ctx.token !== undefined ? { ...deps.env, TAPFLOW_TOKEN: ctx.token } : deps.env
  let child: ChildLike
  try {
    child = deps.spawn(deps.execPath, args, { cwd: ctx.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (e) {
    return { code: null, failure: (e as Error).message }
  }
  let stdout = ''
  let stderr = ''
  child.stdout?.on('data', (d: Buffer) => { stdout += d.toString() })
  child.stderr?.on('data', (d: Buffer) => { stderr += d.toString() })
  // A replay keeps driving the device until it is told to stop: SIGTERM lets `flow run` let go of its session, and
  // SIGKILL follows if it has not exited after the grace.
  let killTimer: unknown
  const pid = child.pid
  onStart(() => {
    if (pid === undefined || killTimer !== undefined) return
    signal(deps, pid, 'SIGTERM')
    killTimer = deps.setTimer(() => signal(deps, pid, 'SIGKILL'), KILL_GRACE_MS)
  })
  const code = await new Promise<number | null>((resolve) => {
    child.once('error', () => resolve(null))
    child.once('close', (c) => resolve(c))
  })
  if (killTimer !== undefined) deps.clearTimer(killTimer)
  fs.appendFileSync(paths.gateLog, `$ tapflow flow run ${ctx.display(file)}\n${stdout}${stderr}exit ${String(code)}\n\n`)
  const failure = stderr.split('\n').map((l) => l.trim()).find((l) => l !== '')
  const watch = stdout.split('\n').find((l) => l.startsWith('watch '))
  return { code, ...(failure !== undefined ? { failure } : {}), ...(watch !== undefined ? { watch } : {}) }
}

/** A flow that failed its replay stays beside the run that made it, never among the flows `flow run` reads. */
function markFailed(file: string, ctx: AgentContext): string {
  const failed = file.replace(/\.ya?ml$/i, '.failed.yaml')
  fs.renameSync(file, failed)
  return ctx.display(failed)
}

/** Into --out with tapflow's header, under the rules a plain import follows: never over a flow it did not write. */
function place(file: string, name: string, text: string, unit: AgentUnit, ctx: AgentContext, placed: Readonly<Record<string, string>>): FlowOutcome {
  const dest = path.join(unit.outDir, name)
  const shown = ctx.display(file)
  if (!within(ctx.cwd, dest) || !insideReally(ctx.cwd, dest)) return { kind: 'exists', file: shown, dest: `${ctx.display(dest)} (outside the working directory through a link)` }
  const ours = fs.existsSync(dest) && importedFrom(dest, unit.source)
  // A flow an earlier `--agent` run placed, and nobody has edited since, is replaced by the one that has just passed the
  // gate in its place; without that, a unit run again could never complete. One edited since, or converted rather than
  // finished, still needs --overwrite.
  const untouched = ours && firstLine(dest) === finishedHeader(unit.source) && placed[ctx.display(dest)] === sha256(fs.readFileSync(dest, 'utf-8'))
  if (fs.existsSync(dest) && !(ours && (ctx.overwrite || untouched))) {
    const why = !ours ? 'not written by an import of this source'
      : firstLine(dest) === finishedHeader(unit.source) ? 'edited since an earlier --agent run placed it; --overwrite replaces it'
      : 'from an earlier import; --overwrite replaces it'
    return { kind: 'exists', file: shown, dest: `${ctx.display(dest)} (${why})` }
  }
  const written = `${finishedHeader(unit.source)}\n${text}`
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  try {
    fs.writeFileSync(dest, written, { flag: ours ? 'w' : 'wx' })
  } catch (e) {
    return { kind: 'exists', file: shown, dest: `${ctx.display(dest)} (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})` }
  }
  fs.rmSync(file)
  return { kind: 'converted', file: ctx.display(dest), name, fingerprint: sha256(written) }
}

/**
 * Each check a converted test's flow does not carry over, with its test, counted only for flows that were replayed and
 * kept by this run; and the tests whose list could not be read. A unit an earlier run finished is skipped and not read
 * again, and a unit replayed without the agent counts only the flows this run kept, so a summary does not repeat an
 * earlier run's dropped checks: they are in its result file.
 */
function droppedOf(o: UnitOutcome): { items: { test: string; check: string; reason: string }[]; unreadable: string[] } {
  const kept = new Set(o.flows.flatMap((f) => (f.kind === 'converted' ? [f.name] : [])))
  const items: { test: string; check: string; reason: string }[] = []
  const unreadable: string[] = []
  for (const c of o.result?.converted ?? []) {
    if (c.dropped === undefined || !kept.has(path.basename(c.flow))) continue
    const list = DROPPED.safeParse(c.dropped)
    if (!list.success) unreadable.push(c.test)
    else items.push(...list.data.map((d) => ({ test: c.test, check: d.check, reason: d.reason })))
  }
  return { items, unreadable }
}

/** Agent-written text on one terminal line: control characters (escapes, carriage returns) and line breaks become spaces. */
const oneLine = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim()

function printUnit(o: UnitOutcome, ctx: AgentContext): void {
  const count = (k: FlowOutcome['kind']) => o.flows.filter((f) => f.kind === k).length
  const parts = [
    `converted ${count('converted')}`,
    `not carried over ${o.result?.notCarriedOver.length ?? '?'}`,
    ...(droppedOf(o).items.length > 0 ? [`dropped checks ${droppedOf(o).items.length}`] : []),
    `blocked ${o.result?.blocked.length ?? '?'}`,
    ...(o.timedOut ? ['timed-out'] : []),
    ...(count('failed') > 0 ? [`gate failed ${count('failed')}`] : []),
    ...(count('gate-not-run') > 0 ? [`gate-not-run ${count('gate-not-run')}`] : []),
    ...(count('needs-secret') > 0 ? [`needs-secret ${count('needs-secret')}`] : []),
    ...(count('exists') > 0 ? [`not moved ${count('exists')}`] : []),
    ...(o.result === undefined ? ['agent gave no result'] : []),
    ...(o.missing > 0 ? [`no flow written ${o.missing}`] : []),
  ]
  console.log(`${o.complete ? `${GREEN}✓` : `${RED}✗`}${R} ${o.unit.id}: ${parts.join(' / ')} ${DIM}(${o.minutes.toFixed(1)} min)${R}`)
  for (const f of o.flows) {
    if (f.kind === 'converted') console.log(`    ${GREEN}converted${R} ${f.file}`)
    else if (f.kind === 'failed') console.log(`    ${RED}gate failed${R} ${f.file} ${DIM}${f.step}${R}`)
    else if (f.kind === 'gate-not-run') console.log(`    ${YELLOW}gate-not-run${R} ${f.file} ${DIM}${f.why}; still staged${R}`)
    else if (f.kind === 'needs-secret') console.log(`    ${YELLOW}needs-secret${R} ${f.file} ${DIM}set ${f.names.join(', ')} in the environment (flow import takes no --secret) and run again${o.replayNext && ctx.overwrite ? ' without --overwrite' : ''}: ${o.replayNext ? 'tapflow replays this staged flow, without the agent' : 'the agent runs this file again, since another of its flows did not pass or the agent did not finish'}${R}`)
    else console.log(`    ${YELLOW}not moved${R} ${f.file} ${DIM}${f.dest}${R}`)
  }
  const dropped = droppedOf(o)
  for (const d of dropped.items) console.log(`    ${YELLOW}dropped${R} ${oneLine(d.test)}: ${oneLine(d.check)} ${DIM}${oneLine(d.reason)}${R}`)
  for (const t of dropped.unreadable) console.log(`    ${YELLOW}dropped${R} ${oneLine(t)}: unreadable ${DIM}see ${ctx.display(unitPaths(ctx.cwd, o.unit.id).result)}${R}`)
  for (const t of o.result?.notCarriedOver ?? []) console.log(`    ${YELLOW}not carried over${R} ${oneLine(t.test)} ${DIM}${oneLine(t.reason)}${R}`)
  for (const t of o.result?.blocked ?? []) console.log(`    ${YELLOW}blocked${R} ${oneLine(t.test)} ${DIM}${oneLine(t.reason)}${R}`)
  if (o.result === undefined) console.log(`    ${DIM}log: ${ctx.display(unitPaths(ctx.cwd, o.unit.id).log)}${R}`)
}

function summarize(outcomes: UnitOutcome[], skipped: AgentUnit[], notRun: AgentUnit[]): number {
  const complete = outcomes.filter((o) => o.complete).length
  const flows = outcomes.flatMap((o) => o.flows)
  const n = (k: FlowOutcome['kind']) => flows.filter((f) => f.kind === k).length
  const dropped = outcomes.reduce((sum, o) => sum + droppedOf(o).items.length, 0)
  for (const u of notRun) console.log(`${DIM}– ${u.id} not run${R}`)
  console.log()
  console.log(
    `${complete + skipped.length} of ${outcomes.length + skipped.length + notRun.length} units converted` +
    `${skipped.length > 0 ? ` (${skipped.length} by an earlier run)` : ''}${notRun.length > 0 ? `, ${notRun.length} not run` : ''}; ` +
    `flows: ${n('converted')} converted, ${n('failed')} failed the replay, ${n('gate-not-run') + n('needs-secret') + n('exists')} left staged` +
    `${dropped > 0 ? `; ${dropped} source ${dropped === 1 ? 'check' : 'checks'} not carried over into converted flows` : ''}`,
  )
  return complete === outcomes.length && notRun.length === 0 ? 0 : EXIT_INCOMPLETE
}
