import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { EventEmitter } from 'events'
import { PassThrough } from 'stream'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { SpawnOptions } from 'child_process'
import { cmdFlowImport, type FlowImportOptions } from '../../commands/flow-import.js'
import { splitCommandLine, sourceHash, relayDeviceState, MIN_MCP_SERVER, type AgentDeps, type ChildLike, type DeviceState } from '../../commands/flow-import-agent.js'

const NODE = '/fake/node'
const CLI = '/fake/tapflow.js'
const TIMEOUT_MS = 20 * 60_000

class FakeChild extends EventEmitter {
  stdin: PassThrough | null = new PassThrough()
  stdout = new PassThrough()
  stderr = new PassThrough()
  constructor(readonly pid: number) { super() }
}

interface Spawned { command: string; args: readonly string[]; options: SpawnOptions; child: FakeChild }
/** What the fake agent does once it has its request: write files, then exit (or hang until it is killed). */
type AgentScript = (request: string, child: FakeChild) => 'hang' | void
type GateScript = (file: string, args: readonly string[], child: FakeChild) => { code: number; stderr?: string; stdout?: string } | 'hang'

let dir: string
let logs: string[]
let spawned: Spawned[]
let kills: { pid: number; signal: NodeJS.Signals }[]
let timers: { fn: () => void; ms: number }[]
let interrupt: (() => void) | undefined
let agentScripts: AgentScript[]
let gate: GateScript
let deviceStates: DeviceState[]
let stateAsked: { relay: string | undefined; token: string | undefined }[]
let deps: Partial<AgentDeps>

function write(rel: string, text: string): void {
  const file = path.join(dir, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}
const read = (rel: string): string => fs.readFileSync(path.join(dir, rel), 'utf-8')
const exists = (rel: string): boolean => fs.existsSync(path.join(dir, rel))
const output = (): string => logs.join('\n')
const agents = (): Spawned[] => spawned.filter((s) => s.command !== NODE)
const gates = (): Spawned[] => spawned.filter((s) => s.command === NODE)

const GAPPED = 'appId: com.a\n---\n- launchApp\n- takeScreenshot: x\n'
const FLOW = 'name: login\nappId: com.a\nsteps:\n  - launchApp\n'
const SECRET_FLOW = 'name: login\nappId: com.a\nsteps:\n  - launchApp\n  - inputText: { secret: APP_PASSWORD }\n'
const RESULT = (converted: string[], extra: object = {}) =>
  JSON.stringify({ converted: converted.map((f) => ({ test: f, flow: f })), notCarriedOver: [], blocked: [], ...extra })

/** An agent that saves `flows` into its unit's staging directory and writes its result. */
const saves = (unit: string, flows: Record<string, string>, result: string = RESULT(Object.keys(flows))) => (): void => {
  for (const [name, text] of Object.entries(flows)) write(`.tapflow/import/${unit}.staging/${name}`, text)
  write(`.tapflow/import/${unit}.agent.json`, result)
}

const AGENT: FlowImportOptions = { agent: 'my-agent -p', device: 'iPhone 16', build: 7, yes: true }
const run = (inputs: string[], opts: FlowImportOptions) => cmdFlowImport(inputs, opts, dir, deps)

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-import-agent-'))
  logs = []
  spawned = []
  kills = []
  timers = []
  interrupt = undefined
  agentScripts = []
  gate = () => ({ code: 0 })
  deviceStates = []
  stateAsked = []
  vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { logs.push(a.join(' ')) })
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { logs.push(a.join(' ')) })
  let pid = 1000
  let clock = 0
  deps = {
    spawn: (command, args, options) => {
      const child = new FakeChild(++pid)
      spawned.push({ command, args, options, child })
      if (command === NODE) {
        const r = gate(args[3]!, args, child)
        // A replay that keeps going until it is signalled.
        if (r === 'hang') return child as ChildLike
        setImmediate(() => {
          if (r.stdout) child.stdout.write(r.stdout)
          if (r.stderr) child.stderr.write(r.stderr)
          child.emit('close', r.code, null)
        })
        return child as ChildLike
      }
      const script = agentScripts.shift() ?? (() => {})
      const stdio = options.stdio as unknown[]
      if (stdio[0] === 'ignore') child.stdin = null
      const go = (request: string) => {
        if (script(request, child) === 'hang') {
          // The time limit runs out as soon as the agent is waiting.
          setImmediate(() => timers.find((t) => t.ms === TIMEOUT_MS)?.fn())
          return
        }
        setImmediate(() => child.emit('exit', 0, null))
      }
      if (child.stdin === null) {
        const file = args.find((a) => a.endsWith('.request.md'))!
        setImmediate(() => go(fs.readFileSync(path.join(dir, file), 'utf-8')))
      } else {
        let text = ''
        child.stdin.on('data', (d: Buffer) => { text += d.toString() })
        child.stdin.on('finish', () => go(text))
      }
      return child as ChildLike
    },
    kill: (target, signal) => {
      kills.push({ pid: target, signal })
      // A negative pid is an agent's group, a positive one a gate.
      const s = spawned.find((x) => x.child.pid === Math.abs(target))
      if (s && s.child.listenerCount('exit') > 0) setImmediate(() => s.child.emit('exit', null, signal))
      if (s && s.child.listenerCount('close') > 0) setImmediate(() => s.child.emit('close', null, signal))
    },
    now: () => (clock += 1000),
    sleep: async () => {},
    setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t },
    clearTimer: (h) => { timers = timers.filter((t) => t !== h) },
    deviceState: async (_device, relay, token) => { stateAsked.push({ relay, token }); return deviceStates.shift() ?? 'free' },
    confirm: async () => true,
    interactive: () => true,
    onInterrupt: (h) => { interrupt = h; return () => { interrupt = undefined } },
    platform: 'darwin',
    env: {},
    execPath: NODE,
    cliBin: CLI,
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('splitCommandLine', () => {
  it('splits on spaces and keeps quoted and escaped text whole, expanding nothing', () => {
    expect(splitCommandLine(`claude -p --allowedTools "mcp__tapflow__*"`)).toEqual(['claude', '-p', '--allowedTools', 'mcp__tapflow__*'])
    expect(splitCommandLine(`a 'b c' "d \\"e\\" $X" f\\ g ''`)).toEqual(['a', 'b c', 'd "e" $X', 'f g', ''])
    expect(splitCommandLine(`codex exec "it's"`)).toEqual(['codex', 'exec', "it's"])
    expect(() => splitCommandLine(`a 'b`)).toThrow(/unclosed/)
    expect(() => splitCommandLine('a \\')).toThrow(/backslash/)
  })
})

describe('flow import --agent: usage', () => {
  it('prints no request and starts nothing without --agent, exactly as before; with it, the agent gets one', async () => {
    write('m/login.yaml', GAPPED)
    expect(await run(['m'], { from: 'maestro' })).toBe(1)
    expect(spawned).toEqual([])
    expect(output()).not.toMatch(/get_testing_guide/)
    expect(exists('.tapflow/import/login.request.md')).toBe(false)

    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(1)
    expect(read('.tapflow/import/login.request.md')).toMatch(/get_testing_guide/)
    // A shut-down device fails the capture's reset with only "No booted device" (v0.36 migration trial, 12-20).
    expect(read('.tapflow/import/login.request.md')).toMatch(/reset fails because the device is shut down, call boot_device and open it again/)
  })

  it('refuses a code-based source without --agent, and accepts it with one', async () => {
    write('specs/login.e2e.js', 'it("signs in", () => {})\n')
    expect(await run(['specs'], { from: 'appium' })).toBe(2)
    expect(output()).toMatch(/--from appium has nothing to convert without an agent/)
    expect(spawned).toEqual([])

    agentScripts.push(saves('login.e2e', { 'login.e2e.yaml': FLOW }))
    expect(await run(['specs'], { from: 'appium', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(1)
  })

  it('refuses --agent without --device or --build, on Windows, and agent-only options without --agent; with all given it runs', async () => {
    write('specs/a.kt', 'class A\n')
    expect(await run(['specs'], { from: 'espresso', agent: 'x', device: 'Pixel' })).toBe(2)
    expect(await run(['specs'], { from: 'espresso', agent: 'x', build: 3 })).toBe(2)
    expect(output()).toMatch(/--agent needs --device <name> and --build <id>/)
    expect(await run(['specs'], { from: 'espresso', ...AGENT, agent: "x 'unclosed" })).toBe(2)
    expect(await run(['specs'], { from: 'espresso', ...AGENT, agentTimeout: 0 })).toBe(2)
    expect(await run(['specs'], { from: 'espresso', ...AGENT, limit: 1.5 })).toBe(2)
    write('m/a.yaml', GAPPED)
    expect(await run(['m'], { from: 'maestro', device: 'Pixel', limit: 2 })).toBe(2)
    expect(output()).toMatch(/--device, --limit apply to `flow import` only with --agent/)
    deps.platform = 'win32'
    expect(await run(['specs'], { from: 'espresso', ...AGENT })).toBe(2)
    expect(output()).toMatch(/macOS and Linux only/)
    expect(spawned).toEqual([])
    expect(exists('.tapflow')).toBe(false)

    deps.platform = 'linux'
    agentScripts.push(saves('a', { 'a.yaml': FLOW }))
    expect(await run(['specs'], { from: 'espresso', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(1)
  })

  it('refuses an --agent-timeout a timer cannot hold, a repeated --relay or --token, and --env for a code-based source', async () => {
    write('specs/a.kt', 'class A\n')
    expect(await run(['specs'], { from: 'espresso', ...AGENT, agentTimeout: 35792 })).toBe(2)
    expect(output()).toMatch(/--agent-timeout takes at most 35791 minutes/)
    expect(await run(['specs'], { from: 'espresso', ...AGENT, relay: ['ws://a', 'ws://b'] })).toBe(2)
    expect(await run(['specs'], { from: 'espresso', ...AGENT, token: ['t1', 't2'] })).toBe(2)
    expect(output()).toMatch(/flow import takes --relay once/)
    expect(output()).toMatch(/flow import takes --token once/)
    expect(await run(['specs'], { from: 'espresso', ...AGENT, env: 'A=1' })).toBe(2)
    expect(output()).toMatch(/--env applies to --from maestro only/)
    expect(spawned).toEqual([])

    agentScripts.push(saves('a', { 'a.yaml': FLOW }))
    expect(await run(['specs'], { from: 'espresso', ...AGENT, agentTimeout: 35791 })).toBe(0)
    expect(timers.length + kills.length).toBeGreaterThan(0)
  })

  it('refuses a directory with no test files of the format', async () => {
    write('specs/readme.md', '# no tests\n')
    expect(await run(['specs'], { from: 'xcuitest', ...AGENT })).toBe(2)
    expect(output()).toMatch(/no xcuitest test files found/)
  })
})

describe('flow import --agent: before running', () => {
  beforeEach(() => {
    for (const n of ['a', 'b', 'c']) write(`m/${n}.yaml`, GAPPED)
  })

  it('prints the units, the estimate and both warnings, then runs nothing when the answer is no', async () => {
    deps.confirm = async () => false
    expect(await run(['m'], { from: 'maestro', ...AGENT, yes: false })).toBe(1)
    const text = output()
    expect(text).toMatch(/3 units for my-agent -p/)
    expect(text).toMatch(/About 5 min each on iOS, one at a time: about 15 min/)
    expect(text).toMatch(/keychain and permission grants/)
    expect(text).toMatch(/test accounts only/)
    expect(text).toMatch(/Nothing was run/)
    expect(agents()).toEqual([])
  })

  it('exits 2 with no TTY and no --yes, and runs with --yes', async () => {
    deps.interactive = () => false
    expect(await run(['m'], { from: 'maestro', ...AGENT, yes: false })).toBe(2)
    expect(output()).toMatch(/pass --yes/)
    expect(agents()).toEqual([])

    for (const n of ['a', 'b', 'c']) agentScripts.push(saves(n, { [`${n}.yaml`]: FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT, overwrite: true })).toBe(0)
    expect(agents()).toHaveLength(3)
  })

  it('runs at most --limit units and lists the rest as not run', async () => {
    write('m/d.yaml', GAPPED)
    write('m/e.yaml', GAPPED)
    for (const n of ['a', 'b']) agentScripts.push(saves(n, { [`${n}.yaml`]: FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT, limit: 2 })).toBe(1)
    expect(agents()).toHaveLength(2)
    expect(output()).toMatch(/2 of 5 units converted, 3 not run/)
    for (const n of ['c', 'd', 'e']) expect(output()).toMatch(new RegExp(`– ${n} not run`))
  })
})

describe('flow import --agent: the relay', () => {
  it('gives --relay to every gate and to the device wait, and the token only in the gate\'s environment', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT, relay: 'wss://relay.example', token: 'tf_secret' })).toBe(0)
    const [g] = gates()
    expect(g!.args).toEqual([CLI, 'flow', 'run', path.join(dir, '.tapflow/import/login.staging/login.yaml'), '--device', 'iPhone 16', '--build', '7',
      '--no-record', '--relay', 'wss://relay.example'])
    expect(g!.args.join(' ')).not.toContain('tf_secret')
    expect(g!.options.env).toMatchObject({ TAPFLOW_TOKEN: 'tf_secret' })
    expect(stateAsked).toContainEqual({ relay: 'wss://relay.example', token: 'tf_secret' })
  })

  it('refuses --relay and --token without --agent, as the other agent flags', async () => {
    write('m/login.yaml', GAPPED)
    expect(await run(['m'], { from: 'maestro', relay: 'wss://relay.example' })).toBe(2)
    expect(output()).toMatch(/--relay applies to `flow import` only with --agent/)
  })
})

describe('flow import --agent: a unit', () => {
  it('gates a flow with a reset, installed flow run, and moves it into --out with its header when it passes', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)

    expect(gates()).toHaveLength(1)
    const [g] = gates()
    expect(g!.args).toEqual([CLI, 'flow', 'run', path.join(dir, '.tapflow/import/login.staging/login.yaml'), '--device', 'iPhone 16', '--build', '7', '--no-record'])
    expect(read('.tapflow/flows/login.yaml')).toBe(`# Finished from m/login.yaml by tapflow flow import --agent\n${FLOW}`)
    expect(exists('.tapflow/import/login.staging/login.yaml')).toBe(false)
    expect(output()).toMatch(/login: converted 1 \/ not carried over 0 \/ blocked 0/)
    expect(JSON.parse(read('.tapflow/import/login.agent.json'))).toMatchObject({ tapflow: { done: true, flows: ['.tapflow/flows/login.yaml'] } })
    // The agent exited on its own, and what it left in its group goes with it.
    expect(kills).toEqual([{ pid: -agents()[0]!.child.pid, signal: 'SIGKILL' }])
    // The header makes it this command's output: not read as a Maestro flow, and not called stale on the next import.
    expect(await run(['.tapflow/flows/login.yaml'], { from: 'maestro', out: 'again' })).toBe(2)
    expect(output()).toMatch(/a flow tapflow flow import wrote, not a Maestro flow/)
  })

  it('keeps a flow that fails its replay under .tapflow/import as failed, with the failing step, and never in --out', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    gate = () => ({ code: 1, stderr: '  tapOn "Sign in": no element matched\n' })
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(exists('.tapflow/flows/login.yaml')).toBe(false)
    expect(read('.tapflow/import/login.staging/login.failed.yaml')).toBe(FLOW)
    expect(output()).toMatch(/gate failed 1/)
    expect(output()).toMatch(/tapOn "Sign in": no element matched/)
  })

  it('reports an environment failure of the gate as gate-not-run and keeps the file staged', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    gate = () => ({ code: 2, stderr: '✗ cannot connect to relay at ws://localhost:4000\n' })
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(read('.tapflow/import/login.staging/login.yaml')).toBe(FLOW)
    expect(exists('.tapflow/flows/login.yaml')).toBe(false)
    expect(output()).toMatch(/gate-not-run 1/)
  })

  it('waits for the device to be free before the gate, and does not gate on a device that stays busy', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    deviceStates = ['busy', 'busy', 'free']
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(gates()).toHaveLength(1)
    expect(deviceStates).toEqual([])

    spawned = []
    deviceStates = Array.from({ length: 500 }, () => 'busy' as const)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT, overwrite: true })).toBe(1)
    expect(gates()).toEqual([])
    expect(output()).toMatch(/still in use .* after the agent ended/)
    expect(exists('.tapflow/import/login.staging/login.yaml')).toBe(true)
  })

  it('says "no flow written" when the agent claims a test it saved no flow for', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', {}, RESULT(['login.yaml'])))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(output()).toMatch(/converted 0 .* no flow written/)
    expect(gates()).toEqual([])
  })

  it('reports "agent gave no result" for a missing or invalid result file, and still gates the flows it wrote', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }, '{"converted": "yes"}'))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(output()).toMatch(/agent gave no result/)
    expect(gates()).toHaveLength(1)
    expect(exists('.tapflow/flows/login.yaml')).toBe(true)
  })

  it('reports what the agent did not carry over or found blocked, and that keeps the unit incomplete', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }, RESULT(['login.yaml'], {
      notCarriedOver: [{ test: 'shows a toast', reason: 'no check for a toast' }],
      blocked: [{ test: 'asks for photos', reason: 'permission dialog' }],
    })))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(output()).toMatch(/converted 1 \/ not carried over 1 \/ blocked 1/)
    expect(output()).toMatch(/shows a toast .*no check for a toast/)
  })

  // 12-19 device check: a converted spec lost its alert-gone check, and only the agent's log said so.
  it('lists the checks a converted test does not carry over, and still counts the unit converted', async () => {
    write('m/login.yaml', GAPPED)
    const result = JSON.stringify({
      converted: [{ test: 'login', flow: 'login.yaml', dropped: [{ check: 'NativeAlert.waitForIsShown(false)', reason: 'a capture records no gone check' }] }],
      notCarriedOver: [], blocked: [],
    })
    agentScripts.push(saves('login', { 'login.yaml': FLOW }, result))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(output()).toMatch(/converted 1 \/ not carried over 0 \/ dropped checks 1 \/ blocked 0/)
    expect(output()).toMatch(/dropped\S* login: NativeAlert\.waitForIsShown\(false\) .*a capture records no gone check/)
    expect(output()).toMatch(/1 source check not carried over into converted flows/)
    expect(read('.tapflow/import/login.request.md')).toMatch(/Under "dropped", list each assertion or step/)
  })

  it('keeps the rest of the result when its dropped list is malformed, and says the list is unreadable', async () => {
    write('m/login.yaml', GAPPED)
    const result = JSON.stringify({ converted: [{ test: 'login', flow: 'login.yaml', dropped: [{ check: 'x' }] }], notCarriedOver: [], blocked: [] })
    agentScripts.push(saves('login', { 'login.yaml': FLOW }, result))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(output()).not.toMatch(/agent gave no result/)
    expect(output()).toMatch(/dropped\S* login: unreadable/)
  })

  it('counts dropped checks only for flows that were replayed and kept', async () => {
    write('m/login.yaml', GAPPED)
    const result = JSON.stringify({ converted: [{ test: 'login', flow: 'login.yaml', dropped: [{ check: 'x', reason: 'y' }] }], notCarriedOver: [], blocked: [] })
    agentScripts.push(saves('login', { 'login.yaml': FLOW }, result))
    gate = () => ({ code: 1, stderr: '  tapOn "x": no element matched\n' })
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(output()).not.toMatch(/dropped checks|not carried over into converted flows/)
  })

  it('writes what the agent reported on one terminal line, with no escapes', async () => {
    write('m/login.yaml', GAPPED)
    const result = JSON.stringify({ converted: [{ test: 'login', flow: 'login.yaml',
      dropped: [{ check: 'await expect(\n  alert\n).not.toBeVisible()', reason: 'no gone\u001b[2J check' }] }], notCarriedOver: [], blocked: [] })
    agentScripts.push(saves('login', { 'login.yaml': FLOW }, result))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(output()).toMatch(/await expect\( alert \)\.not\.toBeVisible\(\)/)
    expect(output()).not.toContain('\u001b[2J')
  })

  it('kills the agent\'s process group at the time limit, reports timed-out, and runs the next unit', async () => {
    write('m/a.yaml', GAPPED)
    write('m/b.yaml', GAPPED)
    agentScripts.push(() => 'hang', saves('b', { 'b.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    const [first] = agents()
    expect(first!.options.detached).toBe(true)
    const second = agents()[1]!
    expect(kills).toEqual([
      { pid: -first!.child.pid, signal: 'SIGTERM' }, { pid: -first!.child.pid, signal: 'SIGKILL' }, { pid: -second.child.pid, signal: 'SIGKILL' },
    ])
    expect(output()).toMatch(/a: converted 0 .* timed-out/)
    expect(output()).toMatch(/✓\S* b: converted 1/)
    expect(agents()).toHaveLength(2)
  })

  it('forwards Ctrl-C to the agent\'s group and runs no further unit', async () => {
    write('m/a.yaml', GAPPED)
    write('m/b.yaml', GAPPED)
    agentScripts.push(() => { setImmediate(() => interrupt?.()); return 'hang' })
    // The time limit is far off here: only the interrupt stops the agent.
    const setTimer = deps.setTimer!
    deps.setTimer = (fn, ms) => setTimer(ms === TIMEOUT_MS ? () => {} : fn, ms)
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(130)
    expect(kills).toEqual([{ pid: -agents()[0]!.child.pid, signal: 'SIGTERM' }, { pid: -agents()[0]!.child.pid, signal: 'SIGKILL' }])
    expect(agents()).toHaveLength(1)
  })

  it('kills the group after the grace when the agent ignores the SIGTERM a Ctrl-C sends', async () => {
    write('m/a.yaml', GAPPED)
    agentScripts.push(() => { setImmediate(() => interrupt?.()); return 'hang' })
    const setTimer = deps.setTimer!
    deps.setTimer = (fn, ms) => {
      const t = setTimer(ms === TIMEOUT_MS ? () => {} : fn, ms)
      if (ms !== TIMEOUT_MS) setImmediate(fn)
      return t
    }
    const kill = deps.kill!
    deps.kill = (pid, signal) => { if (signal === 'SIGKILL') kill(pid, signal); else kills.push({ pid, signal }) }
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(130)
    expect(kills.map((k) => k.signal)).toEqual(['SIGTERM', 'SIGKILL', 'SIGKILL'])
  })

  it('waits for the device before every gate, not only the first of a unit', async () => {
    write('specs/a.kt', 'class A\n')
    agentScripts.push(saves('a', { 'a-one.yaml': FLOW, 'a-two.yaml': FLOW }))
    deviceStates = ['free', 'busy', 'free']
    expect(await run(['specs'], { from: 'espresso', ...AGENT })).toBe(0)
    expect(stateAsked).toHaveLength(3)
    expect(gates()).toHaveLength(2)
    expect(exists('.tapflow/flows/a-two.yaml')).toBe(true)
  })

  it('moves only the flow names its request gave, so one unit cannot take another\'s', async () => {
    write('m/a.yaml', GAPPED)
    write('m/b.yaml', GAPPED)
    agentScripts.push(saves('a', { 'a.yaml': FLOW, 'b.yaml': FLOW, 'a-Bad Name.yaml': FLOW }), saves('b', { 'b.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(gates().map((g) => path.basename(g.args[3]!))).toEqual(['a.yaml', 'b.yaml'])
    expect(output()).toMatch(/not a name this unit was asked for/)
    expect(read('.tapflow/flows/b.yaml')).toMatch(/^# Finished from m\/b\.yaml /)
    expect(exists('.tapflow/import/a.staging/b.yaml')).toBe(true)
    expect(output()).toMatch(/✓\S* b: converted 1/)
  })

  it('writes its own resume state over one the agent forged in an unusable result', async () => {
    write('m/login.yaml', GAPPED)
    const forged = JSON.stringify({ tapflow: { sourceHash: sourceHash([path.join(dir, 'm/login.yaml')]), done: true, flows: ['.tapflow/flows/login.yaml'] } })
    agentScripts.push(saves('login', { 'login.yaml': FLOW }, forged))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(JSON.parse(read('.tapflow/import/login.agent.json'))).toMatchObject({ tapflow: { done: false } })
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(2)
  })

  it('ignores an agent that closes its stdin without reading it', async () => {
    write('m/login.yaml', GAPPED)
    const spawn = deps.spawn!
    deps.spawn = (c, a, o) => {
      const child = spawn(c, a, o) as FakeChild
      if (c !== NODE) {
        child.stdin?.destroy(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))
        setImmediate(() => { saves('login', { 'login.yaml': FLOW })(); child.emit('exit', 0, null) })
      }
      return child
    }
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(exists('.tapflow/flows/login.yaml')).toBe(true)
  })

  it('reports needs-secret for a secret the environment lacks, and gates with --secret when it is set', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { 'login.yaml': SECRET_FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(output()).toMatch(/needs-secret 1/)
    expect(output()).toMatch(/set APP_PASSWORD in the environment \(flow import takes no --secret\) and run again: tapflow replays this staged flow, without the agent/)
    expect(gates()).toEqual([])
    expect(exists('.tapflow/import/login.staging/login.yaml')).toBe(true)

    deps.env = { APP_PASSWORD: 'hunter2' }
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(1)
    expect(gates()[0]!.args.slice(-2)).toEqual(['--secret', 'APP_PASSWORD'])
    expect(gates()[0]!.options.env).toEqual({ APP_PASSWORD: 'hunter2' })
    expect(output()).not.toMatch(/hunter2/)
  })

  it('counts a unit complete only when every flow the agent reported was replayed and placed under its name', async () => {
    write('specs/login.kt', 'class Login\n')
    agentScripts.push(saves('login', { 'login-a.yaml': FLOW, 'login-c.yaml': FLOW }, RESULT(['login-a.yaml', 'login-b.yaml'])))
    expect(await run(['specs'], { from: 'espresso', ...AGENT })).toBe(1)
    expect(gates()).toHaveLength(2)
    expect(output()).toMatch(/login: converted 2 .* no flow written 1/)
    expect(JSON.parse(read('.tapflow/import/login.agent.json'))).toMatchObject({ tapflow: { done: false } })
    // A result whose converted tests name no flow is not a result.
    agentScripts.push(saves('login', { 'login.yaml': FLOW }, JSON.stringify({ converted: [{ test: 'x' }], notCarriedOver: [], blocked: [] })))
    expect(await run(['specs'], { from: 'espresso', ...AGENT })).toBe(1)
    expect(output()).toMatch(/agent gave no result/)
  })

  it('stops a replay that is running when interrupted, and spawns no further gate', async () => {
    write('specs/a.kt', 'class A\n')
    agentScripts.push(saves('a', { 'a-one.yaml': FLOW, 'a-two.yaml': FLOW }))
    gate = () => { setImmediate(() => interrupt?.()); return 'hang' }
    const kill = deps.kill!
    // `flow run` ignores the SIGTERM here, so only the SIGKILL after the grace ends it.
    deps.kill = (pid, signal) => { if (signal === 'SIGKILL') kill(pid, signal); else kills.push({ pid, signal }) }
    const setTimer = deps.setTimer!
    deps.setTimer = (fn, ms) => { const t = setTimer(fn, ms); if (ms !== TIMEOUT_MS) setImmediate(fn); return t }
    expect(await run(['specs'], { from: 'espresso', ...AGENT })).toBe(130)
    expect(gates()).toHaveLength(1)
    const gatePid = gates()[0]!.child.pid
    expect(kills).toContainEqual({ pid: gatePid, signal: 'SIGTERM' })
    expect(kills).toContainEqual({ pid: gatePid, signal: 'SIGKILL' })
    expect(output()).toMatch(/a-two\.yaml \S*interrupted/)
  })

  it('spawns no gate when an interrupt arrives while the device wait reads the device as free', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    deps.deviceState = async () => { interrupt?.(); return 'free' }
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(130)
    expect(gates()).toEqual([])
    expect(agents()).toHaveLength(1)
  })

  it('never replaces a finished flow edited since it was placed, until --overwrite', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    // Edited by hand with the header kept, which is how a person would edit it.
    const edited = `${read('.tapflow/flows/login.yaml')}  - launchApp  # mine\n`
    write('.tapflow/flows/login.yaml', edited)
    write('m/login.yaml', `${GAPPED}- launchApp\n`)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(read('.tapflow/flows/login.yaml')).toBe(edited)
    expect(output()).toMatch(/edited since an earlier --agent run placed it/)

    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT, overwrite: true })).toBe(0)
    expect(read('.tapflow/flows/login.yaml')).toBe(`# Finished from m/login.yaml by tapflow flow import --agent\n${FLOW}`)
  })

  it('never replaces a flow in --out it did not write, and leaves the gated file staged', async () => {
    write('m/login.yaml', GAPPED)
    write('.tapflow/flows/login.yaml', 'name: mine\nsteps:\n  - launchApp\n')
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT, overwrite: true })).toBe(1)
    expect(read('.tapflow/flows/login.yaml')).toBe('name: mine\nsteps:\n  - launchApp\n')
    expect(read('.tapflow/import/login.staging/login.yaml')).toBe(FLOW)
    expect(output()).toMatch(/not written by an import of this source/)
  })
})

describe('flow import --agent: resume', () => {
  it('skips a unit converted by an earlier run from the same source, reruns it on --overwrite or when the source changed', async () => {
    write('m/login.yaml', GAPPED)
    write('m/ok.yaml', 'appId: com.a\n---\n- launchApp\n')
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(1)

    // Its own report and the complete flow it wrote are no collision the second time.
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(1)
    expect(output()).toMatch(/login \S*— converted by an earlier run/)

    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT, overwrite: true })).toBe(0)
    expect(agents()).toHaveLength(2)

    expect(output()).not.toMatch(/stale/)

    // A changed source runs again, and the flow it passes replaces the one an earlier --agent run finished. Until then
    // that flow is stale, which the conversion says.
    logs = []
    write('m/login.yaml', `${GAPPED}- back\n`)
    agentScripts.push(saves('login', { 'login.yaml': `${FLOW}  - launchApp\n` }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(3)
    expect(output()).toMatch(/stale.*\.tapflow\/flows\/login\.yaml/)
    expect(read('.tapflow/flows/login.yaml')).toBe(`# Finished from m/login.yaml by tapflow flow import --agent\n${FLOW}  - launchApp\n`)
    logs = []
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(output()).not.toMatch(/stale/)
  })

  it('runs an unfinished unit again without --overwrite, its earlier report being its own', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    gate = () => ({ code: 1, stderr: 'failed\n' })
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    gate = () => ({ code: 0 })
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(2)
    // An earlier run's failed file does not come back as this run's.
    expect(exists('.tapflow/import/login.staging/login.failed.yaml')).toBe(false)
  })

  // A newer tapflow can convert the same source differently (#1212's follow-up did), and --overwrite would run every
  // finished unit's agent again.
  it('says how to keep finished units when a converted flow no longer matches', async () => {
    write('m/ok.yaml', 'appId: com.a\n---\n- launchApp\n')
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    fs.appendFileSync(path.join(dir, '.tapflow/flows/ok.yaml'), '# older\n')
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(2)
    expect(output()).toMatch(/move the files above and run again/)
    expect(output()).not.toMatch(/The AI agent finished/)
    fs.rmSync(path.join(dir, '.tapflow/flows/ok.yaml'))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(1)
  })

  it('says which file above the agent finished, when tapflow has come to convert that flow itself', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    write('m/login.yaml', 'appId: com.a\n---\n- launchApp\n')
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(2)
    expect(output()).toMatch(/The AI agent finished \.tapflow\/flows\/login\.yaml/)
  })

  it('does not skip a unit whose flow was removed from --out', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    fs.rmSync(path.join(dir, '.tapflow/flows/login.yaml'))
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(2)
  })
})

// 3rd migration trial (2026-12-20): a rerun after needs-secret ran the agent again, which named the secret anew
// (APP_PASSWORD, then LOGIN_PASSWORD), so following the printed instruction did not end.
describe('flow import --agent: a rerun replays what only lacked a gate, without the agent', () => {
  const TWO = { 'login.yaml': FLOW, 'login-pw.yaml': SECRET_FLOW }

  it('replays only the flow left for a secret, keeps the one already placed, and finishes the unit', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', TWO))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(JSON.parse(read('.tapflow/import/login.agent.json')).tapflow).toMatchObject({ done: false, build: '7', gatePending: ['login-pw.yaml'] })

    // A file nobody asked for, dropped into staging since, is not replayed.
    write('.tapflow/import/login.staging/login-extra.yaml', FLOW)
    logs = []
    deps.env = { APP_PASSWORD: 'hunter2' }
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(1)
    expect(output()).toMatch(/replay login-pw\.yaml the agent left staged, without the agent/)
    expect(output()).toMatch(/About 1 min each replayed without the agent, one at a time: about 1 min\./)
    expect(gates().slice(1).map((g) => path.basename(g.args[3]!))).toEqual(['login-pw.yaml'])
    expect(exists('.tapflow/import/login.staging/login-extra.yaml')).toBe(true)
    const state = JSON.parse(read('.tapflow/import/login.agent.json')).tapflow
    expect(state).toMatchObject({ done: true })
    expect(state.flows.sort()).toEqual(['.tapflow/flows/login-pw.yaml', '.tapflow/flows/login.yaml'])
    expect(state.gatePending).toBeUndefined()

    // Both are in the state, so one removed from --out is noticed and the unit runs again.
    fs.rmSync(path.join(dir, '.tapflow/flows/login.yaml'))
    agentScripts.push(saves('login', TWO))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(2)
  })

  it('runs the agent again when a flow collided with one in --out the import did not write', async () => {
    write('m/login.yaml', GAPPED)
    write('.tapflow/flows/login.yaml', 'name: mine\nsteps:\n  - launchApp\n')
    agentScripts.push(saves('login', TWO))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(output()).toMatch(/not moved/)
    expect(JSON.parse(read('.tapflow/import/login.agent.json')).tapflow.gatePending).toBeUndefined()
    deps.env = { APP_PASSWORD: 'hunter2' }
    agentScripts.push(saves('login', TWO))
    await run(['m'], { from: 'maestro', ...AGENT })
    expect(agents()).toHaveLength(2)
  })

  it('tells a run with --overwrite to leave it out to get the replay', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', TWO))
    expect(await run(['m'], { from: 'maestro', ...AGENT, overwrite: true })).toBe(1)
    expect(output()).toMatch(/and run again without --overwrite: tapflow replays this staged flow, without the agent/)
  })

  it('replays a flow whose gate could not use the device', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    gate = () => ({ code: 2, stderr: '✗ cannot connect to relay\n' })
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    gate = () => ({ code: 0 })
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(1)
  })

  it.each([
    ['--overwrite', () => ({ overwrite: true })],
    ['another --build', () => ({ build: 8 })],
    ['a changed source', () => { write('m/login.yaml', `${GAPPED}- back\n`); return {} }],
    ['a removed staged flow', () => { fs.rmSync(path.join(dir, '.tapflow/import/login.staging/login-pw.yaml')); return {} }],
  ] as const)('runs the agent again after %s', async (_, change) => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', TWO))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    deps.env = { APP_PASSWORD: 'hunter2' }
    const extra = change()
    agentScripts.push(saves('login', TWO))
    await run(['m'], { from: 'maestro', ...AGENT, ...extra })
    expect(agents()).toHaveLength(2)
  })

  it('runs the agent again when a sibling flow failed, the agent timed out, or no result was written', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', TWO))
    gate = () => ({ code: 1, stderr: 'failed\n' })
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(JSON.parse(read('.tapflow/import/login.agent.json')).tapflow.gatePending).toBeUndefined()
    // Not promised a replay without the agent, which this unit will not get.
    expect(output()).toMatch(/needs-secret\S* \S*login-pw\.yaml.*and run again: the agent runs this file again, since another of its flows did not pass/)
    expect(output()).not.toMatch(/replays this staged flow/)

    gate = () => ({ code: 0 })
    agentScripts.push(() => { saves('login', TWO)(); return 'hang' })
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(agents()).toHaveLength(2)
    expect(JSON.parse(read('.tapflow/import/login.agent.json')).tapflow.gatePending).toBeUndefined()

    agentScripts.push(() => { write('.tapflow/import/login.staging/login-pw.yaml', SECRET_FLOW) })
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(agents()).toHaveLength(3)
    expect(JSON.parse(read('.tapflow/import/login.agent.json')).tapflow.gatePending).toBeUndefined()
  })

  it('still replays when a stray file sits beside the pending flow, and a replay that fails sends the next run to the agent', async () => {
    write('m/login.yaml', GAPPED)
    agentScripts.push(saves('login', { ...TWO, 'notes.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(JSON.parse(read('.tapflow/import/login.agent.json')).tapflow.gatePending).toEqual(['login-pw.yaml'])

    deps.env = { APP_PASSWORD: 'wrong' }
    gate = () => ({ code: 1, stderr: 'assertVisible "Home": not found\n' })
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(1)
    expect(agents()).toHaveLength(1)
    expect(JSON.parse(read('.tapflow/import/login.agent.json')).tapflow.gatePending).toBeUndefined()

    gate = () => ({ code: 0 })
    deps.env = { APP_PASSWORD: 'hunter2' }
    agentScripts.push(saves('login', TWO))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(2)
  })
})

describe('flow import --agent: whose unit state', () => {
  it('leaves another source\'s unit state alone when two sources share a unit, and retries its own source', async () => {
    write('specs/login.kt', 'class Login\n')
    write('other/login.kt', 'class OtherLogin\n')
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['specs/login.kt'], { from: 'espresso', ...AGENT })).toBe(0)
    const state = read('.tapflow/import/login.agent.json')
    const request = read('.tapflow/import/login.request.md')

    expect(await run(['other/login.kt'], { from: 'espresso', ...AGENT })).toBe(1)
    expect(output()).toMatch(/belongs to an import of specs\/login\.kt, not other\/login\.kt/)
    expect(agents()).toHaveLength(1)
    expect(read('.tapflow/import/login.agent.json')).toBe(state)
    expect(read('.tapflow/import/login.request.md')).toBe(request)
    expect(exists('.tapflow/import/login.staging')).toBe(true)

    // The same source, edited, is a retry of its own unit.
    write('specs/login.kt', 'class Login2\n')
    agentScripts.push(saves('login', { 'login.yaml': FLOW }))
    expect(await run(['specs/login.kt'], { from: 'espresso', ...AGENT })).toBe(0)
    expect(agents()).toHaveLength(2)
  })

  it('does not resume a unit finished into a twin --out, and refuses that twin before running anything', async () => {
    write('specs/login.kt', 'class Login\n')
    agentScripts.push(saves('e2e/login', { 'login.yaml': FLOW }))
    expect(await run(['specs'], { from: 'espresso', ...AGENT, out: 'e2e' })).toBe(0)
    expect(await run(['specs'], { from: 'espresso', ...AGENT, out: '.tapflow/flows/e2e' })).toBe(2)
    expect(output()).toMatch(/e2e\/login\.yaml was finished from specs\/login\.kt with the same unit, e2e\/login/)
    expect(exists('.tapflow/flows/e2e')).toBe(false)
    expect(agents()).toHaveLength(1)

    // With no flow placed yet, the state alone says whose output directory it was.
    fs.rmSync(path.join(dir, 'e2e'), { recursive: true })
    expect(await run(['specs'], { from: 'espresso', ...AGENT, out: '.tapflow/flows/e2e' })).toBe(1)
    expect(output()).toMatch(/belongs to an import into e2e, not \.tapflow\/flows\/e2e/)
    expect(agents()).toHaveLength(1)
  })

  it('refuses unit paths a link below the report directory carries outside, before changing anything', async () => {
    write('specs/login.kt', 'class Login\n')
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-outside-'))
    try {
      fs.mkdirSync(path.join(outside, 'login.staging'))
      fs.writeFileSync(path.join(outside, 'login.staging', 'keep.txt'), 'x')
      fs.mkdirSync(path.join(dir, '.tapflow/import'), { recursive: true })
      fs.symlinkSync(outside, path.join(dir, '.tapflow/import/e2e'))
      expect(await run(['specs'], { from: 'espresso', ...AGENT, out: 'e2e' })).toBe(2)
      expect(output()).toMatch(/leads outside the working directory/)
      expect(fs.readdirSync(outside)).toEqual(['login.staging'])
      expect(fs.readdirSync(path.join(outside, 'login.staging'))).toEqual(['keep.txt'])
      expect(spawned).toEqual([])
    } finally {
      fs.rmSync(outside, { recursive: true, force: true })
    }
  })
})

describe('flow import --agent: the request', () => {
  it('reaches the agent the same on stdin and through {request}', async () => {
    write('specs/login.e2e.js', 'it("signs in", () => {})\n')
    let onStdin = ''
    agentScripts.push((req) => { onStdin = req; saves('login.e2e', { 'login.e2e.yaml': FLOW })() })
    expect(await run(['specs'], { from: 'appium', ...AGENT })).toBe(0)
    expect(agents()[0]!.args).toEqual(['-p'])

    let byPath = ''
    agentScripts.push((req) => { byPath = req; saves('login.e2e', { 'login.e2e.yaml': FLOW })() })
    expect(await run(['specs'], { from: 'appium', ...AGENT, agent: 'my-agent --prompt-file {request}', overwrite: true })).toBe(0)
    expect(agents()[1]!.args).toEqual(['--prompt-file', '.tapflow/import/login.e2e.request.md'])
    expect(agents()[1]!.options.stdio).toEqual(['ignore', expect.any(Number), expect.any(Number)])
    expect(byPath).toBe(onStdin)
    expect(onStdin).not.toBe('')
  })

  it('names paths, the device, build and tools, never the source\'s contents', async () => {
    write('specs/auth/login.e2e.js', 'const PASSWORD_IN_SOURCE = "s3cret"\n')
    write('specs/home.e2e.ts', 'it("x")\n')
    agentScripts.push(saves('e2e/auth/login.e2e', { 'login.e2e.yaml': FLOW }), saves('e2e/home.e2e', { 'home.e2e.yaml': FLOW }))
    expect(await run(['specs'], { from: 'appium', ...AGENT, out: 'e2e' })).toBe(0)
    const request = read('.tapflow/import/e2e/auth/login.e2e.request.md')
    expect(request).toContain('specs/auth/login.e2e.js')
    expect(request).toContain('.tapflow/import/e2e/auth/login.e2e.staging/')
    expect(request).toContain('.tapflow/import/e2e/auth/login.e2e.agent.json')
    expect(request).toContain('get_testing_guide with topic "migration"')
    expect(request).toContain('capture: true, reset: true, buildId: 7')
    expect(request).toContain('"iPhone 16"')
    expect(request).toContain('disconnect_device')
    expect(request).toContain(MIN_MCP_SERVER)
    expect(request).not.toContain('s3cret')
    expect(request).not.toContain('PASSWORD_IN_SOURCE')
    // Each flow lands at its test file's place under --out.
    expect(read('e2e/auth/login.e2e.yaml')).toMatch(/^# Finished from specs\/auth\/login\.e2e\.js by tapflow flow import --agent\n/)
    expect(exists('e2e/home.e2e.yaml')).toBe(true)
  })
})

describe('flow import --agent: no model traffic', () => {
  it('starts only the agent command and tapflow itself, and fetches nothing', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}'))
    write('m/a.yaml', GAPPED)
    write('specs/b.swift', 'func testB() {}\n')
    agentScripts.push(saves('a', { 'a.yaml': FLOW }))
    expect(await run(['m'], { from: 'maestro', ...AGENT })).toBe(0)
    agentScripts.push(saves('b', { 'b.yaml': FLOW }))
    expect(await run(['specs'], { from: 'xcuitest', ...AGENT })).toBe(0)

    expect(spawned.map((s) => [s.command, s.args[0]])).toEqual([['my-agent', '-p'], [NODE, CLI], ['my-agent', '-p'], [NODE, CLI]])
    expect(fetchSpy).not.toHaveBeenCalled()
    // The spy sees a call when there is one, so the line above is not true by construction.
    await fetch('http://planted.invalid/')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})

describe('relayDeviceState', () => {
  it('gives up on a relay that takes the connection and never answers the upgrade, naming the relay and the device', async () => {
    const net = await import('net')
    const sockets: import('net').Socket[] = []
    const server = net.createServer((sock) => { sockets.push(sock) })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    try {
      const relay = `ws://127.0.0.1:${(server.address() as { port: number }).port}`
      const state = await relayDeviceState('iPhone 16', relay, 't', 100)
      expect(state).toEqual({ error: expect.stringContaining(`the relay at ${relay} whether "iPhone 16" is free`) })
      expect(sockets).toHaveLength(1)
    } finally {
      for (const sock of sockets) sock.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('asks only the relay it is given, with the token given, and reads the device\'s busy flag', async () => {
    const { WebSocketServer } = await import('ws')
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    await new Promise<void>((resolve) => server.once('listening', () => resolve()))
    const seen: { url: string; auth: string | undefined }[] = []
    let busy = false
    server.on('connection', (ws, req) => {
      seen.push({ url: req.url ?? '', auth: req.headers.authorization })
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as { type: string }
        if (msg.type === 'agents:list') ws.send(JSON.stringify({ type: 'agents:listed', sessions: [{ devices: [{ name: 'iPhone 16', busy }] }] }))
      })
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    try {
      const relay = `ws://127.0.0.1:${(server.address() as { port: number }).port}`
      expect(await relayDeviceState('iPhone 16', relay, 'tf_pat_test')).toBe('free')
      busy = true
      expect(await relayDeviceState('iPhone 16', relay, 'tf_pat_test')).toBe('busy')
      expect(await relayDeviceState('Pixel', relay, 'tf_pat_test')).toEqual({ error: expect.stringMatching(/not found/) })
      expect(seen).toHaveLength(3)
      expect(seen.every((c) => c.url.startsWith('/?client=') && c.auth === 'Bearer tf_pat_test')).toBe(true)
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
