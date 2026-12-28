import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

const mocks = vi.hoisted(() => ({
  parseFlow: vi.fn((text: string, file?: string) => ({ name: file ?? 'flow', steps: [] })),
  runFlow: vi.fn(),
  toJUnitXml: vi.fn(() => '<xml/>'),
  connect: vi.fn(async () => {}),
  // listDevices answers AgentSessions; the device under test lives in .devices.
  listDevices: vi.fn(async () => [
    {
      devices: [{ sessionId: 's1', name: 'dev', status: 'booted', busy: false, id: 'dev1', platform: 'ios' }],
    },
  ]),
  joinSession: vi.fn(async () => ({ watchUrl: 'http://localhost:4000/automation/sessions/s1' })),
  bootDevice: vi.fn(async () => ({})),
  installApp: vi.fn(async () => {}),
  leaveSession: vi.fn(() => {}),
  disconnect: vi.fn(() => {}),
  setStreamListener: vi.fn(),
  activity: vi.fn(),
}))

vi.mock('@tapflowio/flow-runner', async (importOriginal) => ({
  // The real tap and token resolution: these tests feed it frames and tokens and check what reaches the relay.
  ...(({ VideoTap, resolveToken, tokenRefusal, runningInCI, withoutRelayAddress, fetchWithToken, fixedToken, isEligible, lookupBuild, parseTagList, retryAdmission, admissionRefusalOf, AdmissionRefusedError, parseServiceTier, describeConnectError, describeLoad, outcomeOf, startsCleared, formatError, refusedFlow, unavailableButton, unavailableButtonMessage, missingSecret, missingSecretMessage, toJUnitXmlSuites }) => ({
    VideoTap, resolveToken, tokenRefusal, runningInCI, withoutRelayAddress, fetchWithToken, fixedToken, isEligible, lookupBuild, parseTagList, retryAdmission, admissionRefusalOf, AdmissionRefusedError, parseServiceTier, describeConnectError, describeLoad, outcomeOf, startsCleared, formatError, refusedFlow, unavailableButton, unavailableButtonMessage, missingSecret, missingSecretMessage, toJUnitXmlSuites,
  }))(
    await importOriginal<typeof import('@tapflowio/flow-runner')>(),
  ),
  parseFlow: mocks.parseFlow,
  runFlow: mocks.runFlow,
  toJUnitXml: mocks.toJUnitXml,
  RelayClient: class {
    clientId = 'client-1'
    connect = mocks.connect
    listDevices = mocks.listDevices
    joinSession = mocks.joinSession
    bootDevice = mocks.bootDevice
    installApp = mocks.installApp
    leaveSession = mocks.leaveSession
    disconnect = mocks.disconnect
    setStreamListener = mocks.setStreamListener
    activity = mocks.activity
  },
  RelayDriver: class {
    /** What the run built it with: the fourth is where each sent touch goes (a flow's video). */
    readonly args: unknown[]
    constructor(...args: unknown[]) { this.args = args }
  },
}))

import { cmdFlowRun, secretArg, tagsArg } from '../../commands/flow-run.js'

// A developer's own credentials file must never reach these runs: every test starts with none.
beforeEach(() => { vi.stubEnv('TAPFLOW_TOKEN_FILE', path.join(os.tmpdir(), 'tapflow-no-such-credentials.json')) })
import type { FlowResult, StreamListener } from '@tapflowio/flow-runner'
import { AdmissionRefusedError } from '@tapflowio/flow-runner'
import { CODEC_H264, writeEnvelopeHeader } from '@tapflowio/agent-core/utils'

const IDR = writeEnvelopeHeader(Buffer.from([0, 0, 0, 1, 0x67, 1, 0, 0, 0, 1, 0x68, 1, 0, 0, 0, 1, 0x65, 9]), 1, { codec: CODEC_H264, keyframe: true })
const PFRAME = writeEnvelopeHeader(Buffer.from([0, 0, 0, 1, 0x41, 9]), 2, { codec: CODEC_H264, keyframe: false })

/** The stream listener the run installed, so a test can play the device's frames into it. */
const streamListener = (): StreamListener => mocks.setStreamListener.mock.calls.find(([l]) => l !== null)![0] as StreamListener

function resultOf(status: 'passed' | 'failed', failureKind?: 'environment' | 'product'): FlowResult {
  return {
    name: 'flow',
    status,
    steps: [],
    durationMs: 1,
    ...(status === 'failed'
      ? { failureMessage: 'step: failed', ...(failureKind ? { failureKind } : {}) }
      : {}),
  }
}

describe('cmdFlowRun exit codes (#543)', () => {
  let files: string[]
  let dir: string

  const flowFile = (name: string): string => {
    const file = path.join(dir, name)
    fs.writeFileSync(file, 'steps: []\n')
    files.push(file)
    return file
  }

  beforeEach(() => {
    // clear (not reset): the hoisted mock implementations above must survive per-test.
    vi.clearAllMocks()
    files = []
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-flow-run-'))
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    process.exitCode = undefined
    // A token in the developer's own shell would turn on recording and send these runs to a real relay.
    vi.stubEnv('TAPFLOW_TOKEN', '')
    mocks.listDevices.mockResolvedValue([
      {
        devices: [{ sessionId: 's1', name: 'dev', status: 'booted', busy: false, id: 'dev1', platform: 'ios' }],
      },
    ])
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    process.exitCode = undefined
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const run = (args: string[], opts = {}) => cmdFlowRun(args, opts).catch((e: unknown) => e)

  // Printed before the device boots, so the person who started the run has the link while it is still worth
  // watching. `vi.stubEnv` because this suite itself may run under CI.
  // A2: watchers see each step as it starts, under the engine's redacted label; the video keeps its own marks.
  it('tells the session each step as it starts, by its watcher label', async () => {
    mocks.runFlow.mockImplementation(async (_flow: unknown, _driver: unknown, opts?: { onStep?: (m: Record<string, unknown>) => void }) => {
      opts?.onStep?.({ index: 1, name: 'inputText("hunter2")', phase: 'start', label: 'inputText (7 chars)' })
      opts?.onStep?.({ index: 1, name: 'inputText("hunter2")', phase: 'end', status: 'passed' })
      return resultOf('passed')
    })
    await run([flowFile('a.yaml')])
    expect(mocks.activity.mock.calls).toEqual([['s1', 'step 2: inputText (7 chars)']])
  })

  describe('a device whose network could not be put back (#1552)', () => {
    const stuck = (status: 'passed' | 'failed') => ({ ...resultOf(status), networkNotRestored: 'no answer' })
    const errors = () => vi.mocked(console.error).mock.calls.map((c) => String(c[0]))

    it('runs nothing more on it, and counts the rest as not run', async () => {
      mocks.runFlow.mockResolvedValueOnce(resultOf('passed')).mockResolvedValueOnce(stuck('passed'))
      const junit = path.join(dir, 'r.xml')
      await run([flowFile('a.yaml'), flowFile('b.yaml'), flowFile('c.yaml')], { junit })
      expect(mocks.runFlow).toHaveBeenCalledTimes(2)
      expect(process.exitCode).toBe(2)
      expect(errors()).toContain('✗ 1 flow not run: an earlier flow left the device offline')
      const xml = fs.readFileSync(junit, 'utf-8')
      expect(xml).toMatch(/c\.yaml[\s\S]*<error message="not run: an earlier flow left the device offline"/)
      expect(xml).toContain('tests="3"')
    })

    it('keeps a product failure\'s exit code', async () => {
      mocks.runFlow.mockResolvedValueOnce(stuck('failed'))
      await run([flowFile('a.yaml'), flowFile('b.yaml')])
      expect(process.exitCode).toBe(1)
    })

    it('only warns after the last flow', async () => {
      mocks.runFlow.mockResolvedValueOnce(stuck('passed'))
      await run([flowFile('a.yaml')])
      expect(process.exitCode).toBe(0)
      expect(errors().some((l) => l.includes('may still be offline'))).toBe(true)
    })
  })

  // #1211: what a CI step reads instead of the log. However the run ends, the counts add up to the flows given.
  describe('--result', () => {
    const file = () => path.join(dir, 'out', 'result.json')
    const read = () => JSON.parse(fs.readFileSync(file(), 'utf-8')) as unknown

    it('counts passed, flaky, failed and skipped flows', async () => {
      mocks.runFlow.mockReset()
      for (const s of ['passed', 'failed', 'passed', 'failed', 'failed'] as const) mocks.runFlow.mockResolvedValueOnce(resultOf(s, 'product'))
      for (const tags of [[], [], [], ['slow']]) mocks.parseFlow.mockImplementationOnce((_t: string, f?: string) => ({ name: f ?? 'flow', steps: [], tags }))
      await run(['a', 'b', 'c', 'd'].map((n) => flowFile(`${n}.yaml`)), { result: file(), retries: 1, excludeTags: 'slow' })
      expect(read()).toEqual({ exitCode: 1, runId: null, runUrl: null, flows: { total: 4, passed: 2, flaky: 1, failed: 1, skipped: 1, notRun: 0 } })
    })

    it('is written when no flow could start, over an earlier run\'s', async () => {
      fs.mkdirSync(path.dirname(file()), { recursive: true })
      fs.writeFileSync(file(), JSON.stringify({ exitCode: 0, runId: null, flows: { total: 1 } }))
      mocks.listDevices.mockResolvedValue([])
      await run([flowFile('a.yaml'), flowFile('b.yaml')], { result: file() })
      expect(read()).toEqual({ exitCode: 2, runId: null, runUrl: null, flows: { total: 2, passed: 0, flaky: 0, failed: 0, skipped: 0, notRun: 2 } })
    })

    it('leaves the flows after a lost device as not run', async () => {
      mocks.runFlow.mockResolvedValueOnce({ ...resultOf('passed'), networkNotRestored: 'no answer' })
      await run([flowFile('a.yaml'), flowFile('b.yaml')], { result: file() })
      expect(read()).toMatchObject({ exitCode: 2, flows: { total: 2, passed: 1, notRun: 1 } })
    })

    it.each(['', ' '])('refuses the empty path %j before running anything', async (result) => {
      await run([flowFile('a.yaml')], { result })
      expect(process.exitCode).toBe(2)
      expect(mocks.connect).not.toHaveBeenCalled()
    })

    it('refuses a path it cannot write to before running anything', async () => {
      await run([flowFile('a.yaml')], { result: dir })
      expect(process.exitCode).toBe(2)
      expect(mocks.connect).not.toHaveBeenCalled()
    })

    // `--result $OUT *.yaml` with OUT unset: the first flow becomes the path, and the others would pass without it.
    it.each([['a flow', 'name: login\nsteps: []\n'], ['someone\'s JSON', '{"exitCode":"x"}'], ['a JSON null', 'null']])(
      'leaves %s at the path as it is, and runs nothing', async (_what, text) => {
        const other = path.join(dir, 'login.yaml')
        fs.writeFileSync(other, text)
        await run([flowFile('pay.yaml')], { result: other })
        expect(process.exitCode).toBe(2)
        expect(fs.readFileSync(other, 'utf-8')).toBe(text)
        expect(mocks.connect).not.toHaveBeenCalled()
      })

    it.skipIf(process.platform === 'win32')('leaves a device alone, though it reads as empty', async () => {
      const rm = vi.spyOn(fs, 'rmSync').mockImplementation(() => {})
      await run([flowFile('a.yaml')], { result: '/dev/null' })
      expect(process.exitCode).toBe(2)
      expect(rm).not.toHaveBeenCalled()
      rm.mockRestore()
      expect(mocks.connect).not.toHaveBeenCalled()
    })

    it('writes over an empty file, as mktemp makes', async () => {
      const temp = path.join(dir, 'tmp')
      fs.writeFileSync(temp, '')
      mocks.runFlow.mockResolvedValueOnce(resultOf('passed'))
      await run([flowFile('a.yaml')], { result: temp })
      expect(JSON.parse(fs.readFileSync(temp, 'utf-8'))).toMatchObject({ exitCode: 0, flows: { passed: 1 } })
    })

    it('counts a flow refused before the run as failed', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ bundle_id: 'com.x', platform: 'android' })))
      mocks.parseFlow.mockImplementationOnce(() => ({ name: 'lock', steps: [{ type: 'pressButton', button: 'siri' }] as never[] }))
      await run([flowFile('a.yaml')], { result: file(), build: 1, token: 'tflw_pat_x', record: false })
      expect(read()).toMatchObject({ exitCode: 2, flows: { total: 1, failed: 1, notRun: 0 } })
      vi.unstubAllGlobals()
    })

    it('fails a green run whose result could not be written', async () => {
      mocks.runFlow.mockImplementationOnce(async () => { fs.mkdirSync(file()); return resultOf('passed') })
      await run([flowFile('a.yaml')], { result: file() })
      expect(process.exitCode).toBe(2)
    })
  })

  // #1212: a flow that failed on the app is run again on the same device; one that then passes is flaky.
  describe('--retries', () => {
    const errors = () => vi.mocked(console.error).mock.calls.map((c) => String(c[0]))
    const logs = () => vi.mocked(console.log).mock.calls.map((c) => String(c[0]))
    const answers = (...rs: FlowResult[]) => { mocks.runFlow.mockReset(); for (const r of rs) mocks.runFlow.mockResolvedValueOnce(r) }
    const fail = () => resultOf('failed', 'product')

    it('runs nothing again without it', async () => {
      answers(fail(), resultOf('passed'))
      await run([flowFile('a.yaml')])
      expect(mocks.runFlow).toHaveBeenCalledTimes(1)
      expect(process.exitCode).toBe(1)
    })

    it('stops at the first pass and exits 0, saying the flow is flaky', async () => {
      answers(fail(), resultOf('passed'), resultOf('passed'))
      await run([flowFile('a.yaml')], { retries: 3 })
      expect(mocks.runFlow).toHaveBeenCalledTimes(2)
      expect(process.exitCode).toBe(0)
      expect(logs().at(-1)).toBe('\n1/1 flows passed, 1 flaky')
      // Nothing keeps a retry's last screen, so it is not taken.
      expect(mocks.runFlow.mock.calls[1]![2].captureLastScreen).toBe(false)
      expect(mocks.runFlow.mock.calls[0]![2].captureLastScreen).not.toBe(false)
    })

    it('stops at the count and exits 1 when every attempt failed', async () => {
      answers(fail(), fail(), fail(), resultOf('passed'))
      await run([flowFile('a.yaml')], { retries: 2 })
      expect(mocks.runFlow).toHaveBeenCalledTimes(3)
      expect(process.exitCode).toBe(1)
      expect(logs().join('\n')).not.toContain('flaky')
    })

    it('does not run an environment failure again', async () => {
      answers(resultOf('failed', 'environment'), resultOf('passed'))
      await run([flowFile('a.yaml')], { retries: 2 })
      expect(mocks.runFlow).toHaveBeenCalledTimes(1)
      expect(process.exitCode).toBe(2)
    })

    it('keeps a product failure when its retry ended on the environment, and tries no more', async () => {
      answers(fail(), resultOf('failed', 'environment'), resultOf('passed'))
      await run([flowFile('a.yaml')], { retries: 3 })
      expect(mocks.runFlow).toHaveBeenCalledTimes(2)
      expect(process.exitCode).toBe(1)
    })

    it('keeps a product failure when a retry throws', async () => {
      answers(fail())
      mocks.runFlow.mockRejectedValueOnce(new Error('socket gone'))
      await run([flowFile('a.yaml')], { retries: 1 })
      expect(process.exitCode).toBe(1)
      expect(errors()).toContain('✗ socket gone')
    })

    // The screenshot is written as the failure is printed: a full disk there must not turn it into an environment's.
    it('keeps a product failure whose screenshot cannot be written', async () => {
      const blocked = path.join(dir, 'file')
      fs.writeFileSync(blocked, '')
      answers({ ...fail(), failureScreenshot: Buffer.from([0xff, 0xd8, 0xff]) })
      await run([flowFile('a.yaml')], { artifacts: blocked })
      expect(process.exitCode).toBe(1)
    })

    it('runs nothing more on a device a retry left offline', async () => {
      answers(fail(), { ...resultOf('passed'), networkNotRestored: 'no answer' })
      await run([flowFile('a.yaml'), flowFile('b.yaml')], { retries: 1 })
      expect(mocks.runFlow).toHaveBeenCalledTimes(2)
      expect(process.exitCode).toBe(2)
    })

    it('does not retry on a device the failed attempt left offline', async () => {
      answers({ ...fail(), networkNotRestored: 'no answer' }, resultOf('passed'))
      await run([flowFile('a.yaml')], { retries: 1 })
      expect(mocks.runFlow).toHaveBeenCalledTimes(1)
    })

    it('says a flow that does not clear its state was retried on what the failure left', async () => {
      const note = expect.stringContaining('does not start with clearState')
      answers(fail(), resultOf('passed'))
      await run([flowFile('a.yaml')], { retries: 1 })
      expect(errors()).toEqual(expect.arrayContaining([note]))
      vi.mocked(console.error).mockClear()
      mocks.parseFlow.mockImplementationOnce(() => ({ name: 'a', steps: [{ type: 'clearState' }] as never[] }))
      answers(fail(), resultOf('passed'))
      await run([flowFile('b.yaml')], { retries: 1 })
      expect(errors()).not.toEqual(expect.arrayContaining([note]))
      // Going offline first leaves the app as it was, so the clear after it still starts the flow.
      mocks.parseFlow.mockImplementationOnce(() => ({ name: 'a', steps: [{ type: 'setNetwork', network: 'offline' }, { type: 'clearState' }] as never[] }))
      answers(fail(), resultOf('passed'))
      await run([flowFile('c.yaml')], { retries: 1 })
      expect(errors()).not.toEqual(expect.arrayContaining([note]))
    })

    it('exits 1 on a flaky flow with --fail-on-flaky, over an exit 2 too', async () => {
      answers(fail(), resultOf('passed'))
      await run([flowFile('a.yaml')], { retries: 1, failOnFlaky: true })
      expect(process.exitCode).toBe(1)
      expect(errors()).toContain('✗ 1 flaky flow (--fail-on-flaky)')

      answers(fail(), resultOf('passed'), resultOf('failed', 'environment'))
      await run([flowFile('b.yaml'), flowFile('c.yaml')], { retries: 1, failOnFlaky: true })
      expect(process.exitCode).toBe(1)

      answers(fail(), resultOf('passed'))
      mocks.runFlow.mockRejectedValueOnce(new Error('socket gone'))
      await run([flowFile('d.yaml'), flowFile('e.yaml')], { retries: 1, failOnFlaky: true })
      expect(process.exitCode).toBe(1)
    })

    it('exits 0 with --fail-on-flaky when nothing was flaky', async () => {
      answers(resultOf('passed'))
      await run([flowFile('a.yaml')], { retries: 0, failOnFlaky: true })
      expect(process.exitCode).toBe(0)
    })

    it.each([
      [{ retries: 4 }, '✗ --retries must be a whole number of retries from 0 to 3'],
      [{ retries: -1 }, '✗ --retries must be a whole number of retries from 0 to 3'],
      [{ retries: 1.5 }, '✗ --retries must be a whole number of retries from 0 to 3'],
      [{ retries: NaN }, '✗ --retries must be a whole number of retries from 0 to 3'],
      [{ failOnFlaky: true }, '✗ --fail-on-flaky needs --retries: without it no flow is run again'],
      [{ retries: 1, failOnFlaky: 'false' as never }, '✗ --fail-on-flaky takes no value'],
    ])('refuses %o before touching a device', async (opts, message) => {
      await run([flowFile('a.yaml')], opts)
      expect(process.exitCode).toBe(2)
      expect(errors()).toContain(message)
      expect(mocks.joinSession).not.toHaveBeenCalled()
    })
  })

  // Flow Capture: a flow types only the secrets the run names, and the run reads them before it touches a device.
  describe('--secret', () => {
    it('hands the engine exactly the named variables', async () => {
      vi.stubEnv('PASSWORD', 'hunter2')
      vi.stubEnv('OTHER', 'not-this')
      mocks.runFlow.mockResolvedValue(resultOf('passed'))
      await run([flowFile('a.yaml')], { secret: ['PASSWORD'] })
      expect(mocks.runFlow.mock.calls[0]![2]).toMatchObject({ secrets: { PASSWORD: 'hunter2' } })
      expect(JSON.stringify(mocks.runFlow.mock.calls[0]![2])).not.toContain('not-this')
    })

    it('hands it none without the flag, whatever the environment holds', async () => {
      vi.stubEnv('PASSWORD', 'hunter2')
      mocks.runFlow.mockResolvedValue(resultOf('passed'))
      await run([flowFile('a.yaml')])
      expect(mocks.runFlow.mock.calls[0]![2]).not.toHaveProperty('secrets')
    })

    it.each([
      [['MISSING'], /--secret MISSING: MISSING is not set in the environment/],
      [['NOT-A-NAME'], /--secret takes the name of an environment variable/],
      // Inherited by process.env, never set: read as a variable, the run would type a function's source.
      [['toString'], /--secret toString: toString is not set in the environment/],
    ])('stops with exit 2 before the device for %j', async (names, message) => {
      await run([flowFile('a.yaml')], { secret: names })
      expect(process.exitCode).toBe(2)
      expect(mocks.joinSession).not.toHaveBeenCalled()
      expect(console.error).toHaveBeenCalledWith(expect.stringMatching(message))
    })

    // What CI expands a missing secret to: typing nothing would fail later, as the app's fault.
    it('refuses an empty variable as it refuses a missing one', async () => {
      vi.stubEnv('PASSWORD', '')
      await run([flowFile('a.yaml')], { secret: ['PASSWORD'] })
      expect(process.exitCode).toBe(2)
      expect(mocks.joinSession).not.toHaveBeenCalled()
    })

    it('stops before choosing a device when a flow types a secret the run was not given', async () => {
      mocks.parseFlow.mockImplementationOnce(() => ({ name: 'login', steps: [{ type: 'inputSecret', name: 'PASSWORD' }] as never[] }))
      await run([flowFile('login.yaml')])
      expect(process.exitCode).toBe(2)
      expect(mocks.joinSession).not.toHaveBeenCalled()
      expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/login: the secret PASSWORD was not given to this run/))
    })

    it('keeps a repeated or numeric-looking name as typed', () => {
      expect(secretArg(undefined)).toBeUndefined()
      expect(secretArg('PASSWORD')).toEqual(['PASSWORD'])
      expect(secretArg(['A', 'B'])).toEqual(['A', 'B'])
    })

    it('prints sub-error details when relay connect rejects with an empty-message AggregateError', async () => {
      const errV6 = Object.assign(new Error('connect ECONNREFUSED ::1:4000'), { code: 'ECONNREFUSED' })
      const errV4 = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:4000'), { code: 'ECONNREFUSED' })
      const agg = Object.assign(new AggregateError([errV6, errV4], ''), { code: 'ECONNREFUSED' })
      mocks.connect.mockRejectedValueOnce(agg)

      await run([flowFile('a.yaml')])
      expect(process.exitCode).toBe(2)
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining('cannot connect to relay at ws://localhost:4000: connect ECONNREFUSED ::1:4000, connect ECONNREFUSED 127.0.0.1:4000'),
      )
    })
  })

  // L2: a Mac busy booting another device is waited out, and the run lets go of the session while it waits so a
  // person who wants this device is not told it is in use. Mutation: drop the leave, or retry any failure.
  describe('when the Mac is busy booting another device', () => {
    const busy = () => new AdmissionRefusedError('boot refused (host-booting): busy', 'host-booting')

    it('leaves the session, waits, and joins and boots again', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout'] })
      try {
        mocks.bootDevice.mockRejectedValueOnce(busy())
        mocks.runFlow.mockResolvedValue(resultOf('passed'))
        const done = run([flowFile('a.yaml')])
        await vi.advanceTimersByTimeAsync(10_000)
        await done
      } finally {
        vi.useRealTimers()
      }
      expect(mocks.joinSession).toHaveBeenCalledTimes(2)
      expect(mocks.bootDevice).toHaveBeenCalledTimes(2)
      const leaveAt = mocks.leaveSession.mock.invocationCallOrder[0]!
      expect(leaveAt).toBeGreaterThan(mocks.bootDevice.mock.invocationCallOrder[0]!)
      expect(leaveAt).toBeLessThan(mocks.joinSession.mock.invocationCallOrder[1]!)
      expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/^waiting \d+s: another device is booting on this Mac$/))
      expect(process.exitCode ?? 0).toBe(0)
    })

    it('gives up with exit 2 once --admission-timeout has passed', async () => {
      mocks.bootDevice.mockRejectedValue(busy())
      try {
        await run([flowFile('a.yaml')], { admissionTimeout: 0 })
        expect(process.exitCode).toBe(2)
        expect(mocks.runFlow).not.toHaveBeenCalled()
      } finally {
        // The mock is shared by the whole file and `clearAllMocks` keeps implementations: restore it even on failure.
        mocks.bootDevice.mockReset()
        mocks.bootDevice.mockImplementation(async () => ({}))
      }
    })

    it('does not retry a boot that failed for another reason', async () => {
      mocks.bootDevice.mockRejectedValueOnce(new Error('Device not found: dev1'))
      await run([flowFile('a.yaml')])
      expect(mocks.joinSession).toHaveBeenCalledTimes(1)
      expect(process.exitCode).toBe(2)
    })
  })

  describe('--service-tier', () => {
    it('asks for the tier on the boot', async () => {
      mocks.runFlow.mockResolvedValue(resultOf('passed'))
      await run([flowFile('a.yaml')], { serviceTier: 'slim', keep: 'push,photos' })
      expect(mocks.bootDevice).toHaveBeenCalledWith('s1', 'dev1', expect.objectContaining({ serviceTier: { name: 'slim', keep: ['push', 'photos'] } }))
    })

    it('asks for none without the flag', async () => {
      mocks.runFlow.mockResolvedValue(resultOf('passed'))
      await run([flowFile('a.yaml')])
      expect((mocks.bootDevice.mock.calls[0] as unknown[])[2]).not.toHaveProperty('serviceTier')
    })

    it('stops with exit 2 on an unknown feature, before choosing a device', async () => {
      await run([flowFile('a.yaml')], { serviceTier: 'slim', keep: 'pushh' })
      expect(process.exitCode).toBe(2)
      expect(mocks.listDevices).not.toHaveBeenCalled()
    })

    it('refuses --keep without a tier', async () => {
      await run([flowFile('a.yaml')], { keep: 'push' })
      expect(process.exitCode).toBe(2)
    })
  })

  it('prints where to watch the run', async () => {
    vi.stubEnv('CI', '')
    vi.stubEnv('JENKINS_URL', '')
    vi.stubEnv('TF_BUILD', '')
    mocks.runFlow.mockResolvedValue(resultOf('passed'))
    await run([flowFile('a.yaml')])
    expect(console.log).toHaveBeenCalledWith('watch this run: http://localhost:4000/automation/sessions/s1')
    const log = vi.mocked(console.log).mock
    const printedAt = log.invocationCallOrder[log.calls.findIndex(([line]) => String(line).startsWith('watch this run:'))]!
    expect(printedAt).toBeLessThan(mocks.bootDevice.mock.invocationCallOrder[0]!)
  })

  // The link is the relay's address rewritten, which a secret holding the relay URL does not mask — so a
  // public repository's CI log would show the host. Mutation: print regardless.
  it.each([
    ['CI', 'true'],
    // Jenkins and Azure Pipelines set no `CI`.
    ['JENKINS_URL', 'https://jenkins.example.test/'],
    ['TF_BUILD', 'True'],
  ])('prints no link in CI (%s)', async (name, value) => {
    vi.stubEnv('CI', '')
    vi.stubEnv('JENKINS_URL', '')
    vi.stubEnv('TF_BUILD', '')
    vi.stubEnv(name, value)
    mocks.runFlow.mockResolvedValue(resultOf('passed'))
    await run([flowFile('a.yaml')])
    expect(vi.mocked(console.log).mock.calls.some(([line]) => String(line).startsWith('watch this run:'))).toBe(false)
  })

  it('exits 0 when every flow passes', async () => {
    mocks.runFlow.mockResolvedValue(resultOf('passed'))
    await run([flowFile('a.yaml')])
    expect(process.exitCode).toBe(0)
  })

  it('exits 1 on a product failure', async () => {
    mocks.runFlow.mockResolvedValue(resultOf('failed', 'product'))
    await run([flowFile('a.yaml')])
    expect(process.exitCode).toBe(1)
  })

  it('exits 2 when every failure is environmental', async () => {
    mocks.runFlow.mockResolvedValue(resultOf('failed', 'environment'))
    await run([flowFile('a.yaml')])
    expect(process.exitCode).toBe(2)
  })

  it('exits 1 on mixed product and environment failures, so a regression is never masked', async () => {
    mocks.runFlow
      .mockResolvedValueOnce(resultOf('failed', 'environment'))
      .mockResolvedValueOnce(resultOf('failed', 'product'))
    await run([flowFile('a.yaml'), flowFile('b.yaml')])
    expect(process.exitCode).toBe(1)
  })

  it('does not replace a product failure with a cleanup environment error', async () => {
    mocks.runFlow.mockResolvedValue(resultOf('failed', 'product'))
    mocks.leaveSession.mockImplementationOnce(() => { throw new Error('relay closed') })
    await run([flowFile('a.yaml')])
    expect(process.exitCode).toBe(1)
  })

  it('keeps exit 1 when a product failure is followed by a runFlow rejection', async () => {
    // Guards the sawProductFailure ternary in the catch path: replacing it
    // with EXIT_ENV_ERROR leaves the other 8 tests green and would mask a
    // regression behind an infrastructure exit code.
    mocks.runFlow
      .mockResolvedValueOnce(resultOf('failed', 'product'))
      .mockRejectedValueOnce(new Error('relay closed mid-run'))
    await run([flowFile('a.yaml'), flowFile('b.yaml')])
    expect(process.exitCode).toBe(1)
  })

  it('leaves a joined session when device preparation fails', async () => {
    mocks.bootDevice.mockRejectedValueOnce(new Error('device boot failed'))
    await run([flowFile('a.yaml')])
    expect(mocks.leaveSession).toHaveBeenCalledWith('s1')
    expect(process.exitCode).toBe(2)
  })

  it('exits 2 when the flow file does not parse', async () => {
    mocks.parseFlow.mockImplementationOnce(() => { throw new Error('steps[0]: bad step') })
    await run([flowFile('a.yaml')])
    expect(process.exitCode).toBe(2)
    expect(mocks.runFlow).not.toHaveBeenCalled()
  })

  it('exits 2 for a timeout outside the timer range', async () => {
    await run([flowFile('a.yaml')], { timeout: Number.MAX_VALUE })
    expect(process.exitCode).toBe(2)
    expect(mocks.connect).not.toHaveBeenCalled()
  })
})

/** The relay as the recorder sees it: every POST, and an answer chosen per path. */
function fakeRelay(answer: (url: string) => Response | Promise<Response> = defaultAnswer) {
  const calls: { url: string; body: unknown }[] = []
  const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const u = String(url)
    const raw = init?.body
    calls.push({ url: u, body: typeof raw === 'string' ? JSON.parse(raw) : raw })
    return answer(u)
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls, fetchMock }
}

function defaultAnswer(url: string): Response {
  return url.endsWith('/api/v1/runs')
    ? Response.json({ id: 'run-1' }, { status: 201 })
    : Response.json({ ok: true })
}

describe('cmdFlowRun records the run on the relay (A3)', () => {
  let dir: string
  let file: string

  beforeEach(() => {
    vi.clearAllMocks()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-flow-record-'))
    file = path.join(dir, 'login.yaml')
    fs.writeFileSync(file, 'steps: []\n')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    process.exitCode = undefined
    vi.stubEnv('TAPFLOW_TOKEN', '')
    for (const name of ['CI', 'JENKINS_URL', 'TF_BUILD', 'GITHUB_ACTIONS']) vi.stubEnv(name, '')
    mocks.listDevices.mockResolvedValue([
      { devices: [{ sessionId: 's1', name: 'dev', status: 'booted', busy: false, id: 'dev1', platform: 'ios' }] },
    ])
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    process.exitCode = undefined
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const errLines = () => vi.mocked(console.error).mock.calls.map(([l]) => String(l))

  // #1125: a touch the device could not judge went to the element's centre, so even a green flow says it has one.
  it('says under a passed flow which touches were not checked, and records why with the step', async () => {
    const relay = fakeRelay()
    mocks.runFlow.mockResolvedValue({
      ...resultOf('passed'),
      steps: [
        { index: 0, name: 'tapOn("Row 13")', status: 'passed', durationMs: 5, reach: 'unchecked', reachNote: 'this relay predates reach' },
        { index: 1, name: 'tapOn("Save")', status: 'passed', durationMs: 5, reach: 'verified', effect: 'confirmed' },
      ],
    })
    await cmdFlowRun([file], { token: 'tflw_pat_x' })
    expect(errLines()).toContain('  ! 1 touch not checked to land on its element (this relay predates reach) — touched at the centre')
    const report = relay.calls.find((c) => c.url.endsWith('/flows/0'))!.body as { steps: { reach?: string; reachNote?: string; effect?: string }[] }
    expect(report.steps.map((s) => [s.reach, s.reachNote, s.effect])).toEqual([['unchecked', 'this relay predates reach', undefined], ['verified', undefined, 'confirmed']])
  })

  // B2: a tapOn's suggestions go to the console under the failure, and with the step to the record.
  it('prints a failed tapOn\'s suggestions and records them with the step', async () => {
    const relay = fakeRelay()
    const suggestion = { yaml: 'tapOn: "Sign in"', element: { role: 'button', label: 'Sign in' } }
    mocks.runFlow.mockResolvedValue({
      ...resultOf('failed', 'product'),
      steps: [{ index: 0, name: 'tapOn("Sign inn")', status: 'failed', durationMs: 5, message: 'no element', suggestions: [suggestion] }],
    })
    await cmdFlowRun([file], { token: 'tflw_pat_x' })
    expect(errLines()).toContain('  try: tapOn: "Sign in"')
    const report = relay.calls.find((c) => c.url.endsWith('/flows/0'))!.body as { steps: { suggestions?: unknown[] }[] }
    expect(report.steps[0]!.suggestions).toEqual([suggestion])
  })

  it('says how busy the machine was under a failure, and records it', async () => {
    const relay = fakeRelay()
    const load = { screenReads: 4, slowestReadMs: 3400, hostCpuPercent: 96 }
    mocks.runFlow.mockResolvedValue({
      ...resultOf('failed', 'product'),
      steps: [{ index: 0, name: 'tapOn("Save")', status: 'failed', durationMs: 5, message: 'no element', load }],
    })
    await cmdFlowRun([file], { token: 'tflw_pat_x' })
    expect(errLines()).toContain('  host CPU 96% · screen read 4 times, slowest 3.4 s')
    const report = relay.calls.find((c) => c.url.endsWith('/flows/0'))!.body as { steps: { load?: unknown }[] }
    expect(report.steps[0]!.load).toEqual(load)
  })

  // #1148: which anchors a step failed on goes with the step to the record, for Run detail to name them.
  it('records a step\'s anchor failure with it', async () => {
    const relay = fakeRelay()
    const anchorFailure = { reason: 'not-shown', missing: { appear: [{ text: 'Online' }] }, expect: { appear: [{ text: 'Saved' }, { text: 'Online' }] } }
    mocks.runFlow.mockResolvedValue({
      ...resultOf('failed', 'product'),
      steps: [{ index: 0, name: 'tapOn("Save")', status: 'failed', durationMs: 5, message: 'did not appear', effect: 'failed', anchorFailure }],
    })
    await cmdFlowRun([file], { token: 'tflw_pat_x' })
    const report = relay.calls.find((c) => c.url.endsWith('/flows/0'))!.body as { steps: { anchorFailure?: unknown }[] }
    expect(report.steps[0]!.anchorFailure).toEqual(anchorFailure)
  })

  // A run asks the device for JPEG, and an older agent answers PNG: the failure's file is named by what it holds, so
  // a viewer opens it, and the other extension's file from an earlier run goes, or it would pass as this failure's
  // evidence. And a screenshot the engine tried and missed is on the report, for the card to say so.
  // Mutations: name every file .png, keep the earlier file, or drop the report's field.
  it('names the failure screenshot by its bytes, and reports a missed one', async () => {
    fakeRelay()
    const artifacts = path.join(dir, 'artifacts')
    mocks.runFlow.mockResolvedValueOnce({ ...resultOf('failed', 'product'), failureScreenshot: Buffer.from([0xff, 0xd8, 0xff, 0xe0]) })
    await cmdFlowRun([file], { token: 'tflw_pat_x', artifacts })
    expect(fs.readdirSync(artifacts).map((f) => f.slice(f.lastIndexOf('-')))).toEqual(['-failure.jpg'])
    mocks.runFlow.mockResolvedValueOnce({ ...resultOf('failed', 'product'), failureScreenshot: Buffer.from([0x89, 0x50, 0x4e, 0x47]) })
    await cmdFlowRun([file], { token: 'tflw_pat_x', artifacts })
    expect(fs.readdirSync(artifacts).map((f) => f.slice(f.lastIndexOf('-')))).toEqual(['-failure.png'])

    const relay = fakeRelay()
    mocks.runFlow.mockResolvedValueOnce({ ...resultOf('passed'), screenshotMissed: true })
    await cmdFlowRun([file], { token: 'tflw_pat_x' })
    expect(relay.calls.find((c) => c.url.endsWith('/flows/0'))!.body).toMatchObject({ screenshotMissed: true })
  })

  it('creates the run with the runner id and the planned flows, reports each flow, and finishes it', async () => {
    const relay = fakeRelay()
    mocks.runFlow.mockResolvedValue({ ...resultOf('failed', 'product'), failureScreenshot: Buffer.from('png') })
    await cmdFlowRun([file], { token: 'tflw_pat_x', relay: 'wss://relay.example.test', build: 7 })

    expect(relay.calls.map((c) => c.url)).toEqual([
      // The lookup is awaited at once; the create waits its turn on the recorder's queue.
      'https://relay.example.test/api/v1/builds/7',
      'https://relay.example.test/api/v1/runs',
      // What the boot said about the device, before anything that can fail after it.
      'https://relay.example.test/api/v1/runs/run-1/device',
      // Which device the flow is on as it starts, so the page shows it running there rather than guessing.
      'https://relay.example.test/api/v1/runs/run-1/flows/0/start',
      'https://relay.example.test/api/v1/runs/run-1/flows/0',
      'https://relay.example.test/api/v1/runs/run-1/flows/0/screenshot',
      'https://relay.example.test/api/v1/runs/run-1/finish',
    ])
    expect(relay.calls[1]!.body).toEqual({ client: 'client-1', buildId: 7, flows: [{ name: file, file }], resetRequested: true })
    expect(relay.calls[2]!.body).toMatchObject({ sessionId: 's1', deviceId: 'dev1', deviceName: 'dev' })
    expect(relay.calls[3]!.body).toEqual({ sessionId: 's1', deviceId: 'dev1', deviceName: 'dev' })
    expect(relay.calls[4]!.body).toMatchObject({
      status: 'failed', failureKind: 'product', deviceId: 'dev1', deviceName: 'dev', platform: 'ios',
    })
    expect(relay.calls[6]!.body).toEqual({ status: 'failed', exitCode: 1, failureKind: 'product' })
    // Outside CI, with the page's link on the watch link's origin.
    expect(console.log).toHaveBeenCalledWith('recorded as run run-1: http://localhost:4000/automation/runs/run-1')
    expect(process.exitCode).toBe(1)
  })

  it('asks a recorded run for each passed flow\'s last screen and sends it as the flow\'s screenshot', async () => {
    const relay = fakeRelay()
    mocks.runFlow.mockResolvedValue({ ...resultOf('passed'), lastScreenshot: Buffer.from('home') })
    await cmdFlowRun([file], { token: 'tflw_pat_x' })
    expect(mocks.runFlow.mock.calls[0]![2]).toMatchObject({ captureLastScreen: true })
    expect(relay.calls.map((c) => c.url)).toContain('http://localhost:4000/api/v1/runs/run-1/flows/0/screenshot')
  })

  it('takes no last screens when nothing records the run', async () => {
    fakeRelay()
    mocks.runFlow.mockResolvedValue(resultOf('passed'))
    await cmdFlowRun([file], { token: 'tflw_pat_x', record: false })
    expect(mocks.runFlow.mock.calls[0]![2]).not.toHaveProperty('captureLastScreen')
  })

  it('finishes before it lets go of the relay, so the record is the runner\'s and not the relay\'s guess', async () => {
    const relay = fakeRelay()
    mocks.runFlow.mockResolvedValue(resultOf('passed'))
    await cmdFlowRun([file], { token: 'tflw_pat_x' })
    const finishAt = relay.fetchMock.mock.invocationCallOrder[relay.calls.findIndex((c) => c.url.endsWith('/finish'))]!
    expect(finishAt).toBeLessThan(mocks.disconnect.mock.invocationCallOrder[0]!)
  })

  it('records an environment failure before any flow, with the reason', async () => {
    const relay = fakeRelay()
    mocks.listDevices.mockResolvedValue([{ devices: [] }])
    await cmdFlowRun([file], { token: 'tflw_pat_x' })
    expect(relay.calls.at(-1)!.body).toEqual({
      status: 'failed', exitCode: 2, failureKind: 'environment',
      errorMessage: 'no devices registered on the relay — is an agent running?',
    })
    expect(process.exitCode).toBe(2)
  })

  it('sends the CI context in CI', async () => {
    const relay = fakeRelay()
    vi.stubEnv('CI', 'true')
    vi.stubEnv('GITHUB_ACTIONS', 'true')
    vi.stubEnv('GITHUB_SERVER_URL', 'https://github.com')
    vi.stubEnv('GITHUB_REPOSITORY', 'o/r')
    vi.stubEnv('GITHUB_RUN_ID', '42')
    vi.stubEnv('GITHUB_SHA', 'abc')
    vi.stubEnv('GITHUB_HEAD_REF', '')
    vi.stubEnv('GITHUB_REF_NAME', 'main')
    // Set by GitHub Actions itself, so this suite's own CI run would add `/attempts/1` to the link.
    vi.stubEnv('GITHUB_RUN_ATTEMPT', '')
    mocks.runFlow.mockResolvedValue(resultOf('passed'))
    await cmdFlowRun([file], { token: 'tflw_pat_x' })
    expect(relay.calls[0]!.body).toMatchObject({
      ci: { provider: 'github', branch: 'main', commit: 'abc', jobUrl: 'https://github.com/o/r/actions/runs/42' },
    })
    // The id only: the link would put the relay's address in the CI log.
    expect(console.log).toHaveBeenCalledWith('recorded as run run-1')
  })

  it('records nothing with --no-record, and says nothing about it', async () => {
    const relay = fakeRelay()
    mocks.runFlow.mockResolvedValue(resultOf('passed'))
    await cmdFlowRun([file], { token: 'tflw_pat_x', record: false })
    expect(relay.fetchMock).not.toHaveBeenCalled()
    expect(errLines().some((l) => l.includes('not recorded'))).toBe(false)
  })

  it('records with the token from the credentials file when no flag or env gives one (T1)', async () => {
    const credentials = path.join(dir, 'credentials.json')
    fs.writeFileSync(credentials, JSON.stringify({ version: 1, relays: { 'http://localhost:4000': { token: 'tflw_pat_file' } } }), { mode: 0o600 })
    vi.stubEnv('TAPFLOW_TOKEN_FILE', credentials)
    fakeRelay()
    mocks.runFlow.mockResolvedValue(resultOf('passed'))
    await cmdFlowRun([file], {})
    const auths = vi.mocked(globalThis.fetch).mock.calls.map(([, init]) => (init?.headers as Record<string, string>).Authorization)
    expect(auths.length).toBeGreaterThan(0)
    expect(new Set(auths)).toEqual(new Set(['Bearer tflw_pat_file']))
  })

  it('says a --relay that is not a URL is not one, and exits 2', async () => {
    await cmdFlowRun([file], { token: 'tflw_pat_x', relay: '4000' })
    expect(process.exitCode).toBe(2)
    expect(errLines().some((l) => l.includes('--relay is not a relay URL ("4000")'))).toBe(true)
    expect(mocks.connect).not.toHaveBeenCalled()
  })

  it('names the relay, the token\'s source and the fix when the relay refuses it', async () => {
    fakeRelay(() => Response.json({ error: 'Unauthorized' }, { status: 401 }))
    mocks.runFlow.mockResolvedValue(resultOf('passed'))
    await cmdFlowRun([file], { token: 'tflw_pat_wrong', relay: 'wss://relay.example.test' })
    expect(errLines().find((l) => l.startsWith('run not recorded'))).toMatch(
      /^run not recorded: the relay at https:\/\/relay\.example\.test did not accept the token from --token .* under "https:\/\/relay\.example\.test"/,
    )
  })

  it('says once that a run without a token is not recorded', async () => {
    const relay = fakeRelay()
    mocks.runFlow.mockResolvedValue(resultOf('passed'))
    await cmdFlowRun([file], {})
    expect(relay.fetchMock).not.toHaveBeenCalled()
    expect(errLines().filter((l) => l.startsWith('run not recorded: no token'))).toHaveLength(1)
    expect(process.exitCode).toBe(0)
  })

  it.each([
    ['a relay that cannot be reached', () => Promise.reject(new Error('ECONNREFUSED')), 'could not reach the relay (ECONNREFUSED)'],
    ['an older relay answering the dashboard page', () => new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } }), 'this relay does not record runs yet'],
    ['a token that may not record', () => Response.json({ error: 'Insufficient scope' }, { status: 403 }), 'needs builds:write'],
  ])('never changes the result for %s, and warns once', async (_name, answer, says) => {
    const relay = fakeRelay(answer)
    mocks.runFlow.mockResolvedValue(resultOf('passed'))
    await cmdFlowRun([file, file], { token: 'tflw_pat_x' })
    expect(process.exitCode).toBe(0)
    expect(relay.fetchMock).toHaveBeenCalledTimes(1)
    expect(errLines().filter((l) => l.startsWith('run not recorded'))).toHaveLength(1)
    expect(errLines().find((l) => l.startsWith('run not recorded'))).toContain(says)
  })

  describe('--dashboard-url and --summary', () => {
    const written = (name: string) => fs.readFileSync(path.join(path.dirname(file), name), 'utf-8')
    const at = (name: string) => path.join(path.dirname(file), name)
    afterEach(() => { for (const n of ['r.json', 's.md']) fs.rmSync(at(n), { force: true }) })

    it('links the run in CI at the address it was given, in the log, the result and the summary', async () => {
      fakeRelay()
      vi.stubEnv('CI', 'true')
      fs.writeFileSync(at('s.md'), 'before\n')
      mocks.runFlow.mockResolvedValue(resultOf('passed'))
      await cmdFlowRun([file], { token: 'tflw_pat_x', relay: 'wss://relay.example.test', dashboardUrl: 'https://qa.example.test/login', result: at('r.json'), summary: at('s.md') })
      const link = 'https://qa.example.test/automation/runs/run-1'
      expect(console.log).toHaveBeenCalledWith(`recorded as run run-1: ${link}`)
      expect(JSON.parse(written('r.json'))).toMatchObject({ runId: 'run-1', runUrl: link })
      expect(written('s.md')).toMatch(/^before\n\n\n### tapflow: 1\/1 flows passed\n/)
      expect(written('s.md')).toContain(`(${link})`)
    })

    it('shows the relay\'s address nowhere in CI without it', async () => {
      fakeRelay()
      vi.stubEnv('CI', 'true')
      mocks.joinSession.mockResolvedValueOnce({ watchUrl: 'https://relay.example.test/automation/sessions/s1' })
      mocks.runFlow.mockResolvedValue({ ...resultOf('failed', 'environment'), failureMessage: 'GET https://relay.example.test/x failed' })
      await cmdFlowRun([file], { token: 'tflw_pat_x', relay: 'wss://relay.example.test', result: at('r.json'), summary: at('s.md') })
      expect(JSON.parse(written('r.json'))).toMatchObject({ runId: 'run-1', runUrl: null })
      expect(written('s.md')).toContain('GET \\*\\*\\*/x failed')
      expect(written('r.json') + written('s.md') + vi.mocked(console.log).mock.calls.flat().join('')).not.toContain('relay.example.test')
    })

    // An agent on another Mac says in its own words why it could not reach the relay.
    it('takes the address out of what an agent or a step reports, in the log and the JUnit report', async () => {
      vi.stubEnv('CI', 'true')
      const said = 'Could not reach the relay: connect ECONNREFUSED 203.0.113.9:443 (relay.example.test)'
      const step = { index: 0, name: 'tapOn', status: 'failed', durationMs: 1, message: said }
      mocks.runFlow.mockResolvedValue({ ...resultOf('failed', 'environment'), failureMessage: said, steps: [step] as never })
      const junit = at('j.xml')
      await cmdFlowRun([file], { relay: 'wss://relay.example.test', junit })
      expect(JSON.stringify(mocks.toJUnitXml.mock.lastCall)).toContain('Could not reach the relay: connect ECONNREFUSED')
      mocks.installApp.mockRejectedValueOnce(new Error(said))
      await cmdFlowRun([file], { relay: 'wss://relay.example.test', build: 1 })
      expect(errLines().some((l) => l.includes('Could not reach the relay'))).toBe(true)
      const all = JSON.stringify([mocks.toJUnitXml.mock.lastCall, vi.mocked(console.log).mock.calls, errLines()])
      expect(all).not.toMatch(/relay\.example|203\.0/)
      fs.rmSync(junit, { force: true })
    })

    it('gives the printed link outside CI', async () => {
      fakeRelay()
      vi.stubEnv('CI', '')
      mocks.runFlow.mockResolvedValue(resultOf('passed'))
      await cmdFlowRun([file], { token: 'tflw_pat_x', result: at('r.json') })
      expect(JSON.parse(written('r.json')).runUrl).toBe('http://localhost:4000/automation/runs/run-1')
    })

    it('lists a run that stopped before any flow, with why', async () => {
      mocks.connect.mockRejectedValueOnce(new Error('getaddrinfo ENOTFOUND relay.example.test'))
      await cmdFlowRun([file], { relay: 'wss://relay.example.test', summary: at('s.md') })
      expect(process.exitCode).toBe(2)
      expect(written('s.md')).toContain('cannot connect to relay at \\*\\*\\*: getaddrinfo ENOTFOUND')
      expect(written('s.md')).toContain('| Not run |')
      expect(written('s.md')).not.toContain('relay.example')
    })

    it.each([
      ['a dashboard address of another scheme', { dashboardUrl: 'wss://relay.example.test' }],
      ['a dashboard address that is none', { dashboardUrl: 'relay.example.test' }],
      ['an empty dashboard address', { dashboardUrl: '' }],
      ['a dashboard address with a password', { dashboardUrl: 'https://u:hunter2@relay.example.test' }],
      ['one with a password and another scheme', { dashboardUrl: 'wss://u:hunter2@relay.example.test' }],
      ['an empty summary path', { summary: ' ' }],
      ['a summary in the result file', { summary: path.join(os.tmpdir(), 'tapflow-same.json'), result: `${os.tmpdir()}/./tapflow-same.json` }],
      ['a summary in the JUnit report', { summary: path.join(os.tmpdir(), 'tapflow-same.xml'), junit: path.join(os.tmpdir(), 'tapflow-same.xml') }],
      ['a summary path that is a folder', { summary: os.tmpdir() }],
    ])('refuses %s before connecting', async (_what, opts) => {
      await cmdFlowRun([file], opts)
      expect(process.exitCode).toBe(2)
      expect(mocks.connect).not.toHaveBeenCalled()
      expect(errLines().join('\n')).not.toContain('hunter2')
    })

    // `--summary $OUT *.yaml` with OUT unset: the first flow becomes the path.
    it('adds nothing to a flow file', async () => {
      const text = fs.readFileSync(file, 'utf-8')
      await cmdFlowRun(['other.yaml'], { summary: file })
      expect(process.exitCode).toBe(2)
      expect(fs.readFileSync(file, 'utf-8')).toBe(text)
    })

    it('does not fail a green run whose summary could not be written', async () => {
      mocks.runFlow.mockImplementationOnce(async () => { fs.rmSync(at('s.md')); fs.mkdirSync(at('s.md')); return resultOf('passed') })
      await cmdFlowRun([file], { summary: at('s.md') })
      fs.rmdirSync(at('s.md'))
      expect(process.exitCode).toBe(0)
      expect(errLines().some((l) => l.startsWith('--summary was not written'))).toBe(true)
    })
  })

  it('says the record is incomplete beside its id when a later call failed', async () => {
    fakeRelay((u) => u.endsWith('/finish') ? Response.json({ error: 'boom' }, { status: 500 }) : defaultAnswer(u))
    mocks.runFlow.mockResolvedValue(resultOf('passed'))
    await cmdFlowRun([file], { token: 'tflw_pat_x' })
    expect(console.log).toHaveBeenCalledWith('recorded as run run-1 (incomplete): http://localhost:4000/automation/runs/run-1')
    expect(process.exitCode).toBe(0)
  })

  it('prints no flow failure for the step the cancel interrupted', async () => {
    fakeRelay()
    // Waited for below: the exit comes after the record drains, and arriving after this test's mocks are
    // restored it would be a real `process.exit`.
    let exited: () => void = () => {}
    const exit = new Promise<void>((resolve) => { exited = resolve })
    vi.spyOn(process, 'exit').mockImplementation((() => { exited() }) as never)
    const before = { SIGINT: process.listeners('SIGINT'), SIGTERM: process.listeners('SIGTERM') }
    // The signal path leaves the session, which fails the step in flight — as `RelayClient` does.
    let failStep: (e: Error) => void = () => {}
    mocks.leaveSession.mockImplementation(() => failStep(new Error('this client left session s1')))
    mocks.runFlow.mockImplementation(() => new Promise((_res, rej) => {
      failStep = rej
      process.emit('SIGINT', 'SIGINT')
    }))
    await cmdFlowRun([file, file], { token: 'tflw_pat_x' })
    await exit
    expect(errLines().some((l) => l.includes('left session'))).toBe(false)
    expect(mocks.runFlow).toHaveBeenCalledTimes(1)
    for (const sig of ['SIGINT', 'SIGTERM'] as const) {
      for (const l of process.listeners(sig)) if (!before[sig].includes(l)) process.off(sig, l)
    }
  })

  describe('a retried flow (#1212)', () => {
    const first = { ...resultOf('failed', 'product'), failureMessage: 'no Pay', durationMs: 40, failureScreenshot: Buffer.from('first') }
    const posted = (relay: ReturnType<typeof fakeRelay>) => relay.calls.filter((c) => c.url.endsWith('/flows/0') )

    it('is recorded once, as passed with the first failure\'s account and its retries', async () => {
      const relay = fakeRelay((url) => (url.endsWith('/flows/0') ? Response.json({ ok: true, flaky: true }) : defaultAnswer(url)))
      mocks.runFlow.mockReset()
      mocks.runFlow.mockResolvedValueOnce(first).mockResolvedValueOnce({ ...resultOf('passed'), durationMs: 70, lastScreenshot: Buffer.from('second') })
      await cmdFlowRun([file], { token: 'tflw_pat_x', retries: 1 })
      expect(posted(relay)).toHaveLength(1)
      expect(posted(relay)[0]!.body).toMatchObject({
        status: 'passed', durationMs: 40, failureKind: 'product', failureMessage: 'no Pay', retries: [{ status: 'passed', durationMs: 70 }],
      })
      const shot = relay.calls.find((c) => c.url.endsWith('/screenshot'))!
      expect(Buffer.from(shot.body as Uint8Array).toString()).toBe('first')
      expect(errLines().join()).not.toContain('does not know retries')
    })

    it('warns once when the relay does not know retries', async () => {
      fakeRelay()
      const other = path.join(dir, 'b.yaml')
      fs.writeFileSync(other, 'steps: []\n')
      mocks.runFlow.mockReset()
      for (let i = 0; i < 2; i++) mocks.runFlow.mockResolvedValueOnce(first).mockResolvedValueOnce(resultOf('passed'))
      await cmdFlowRun([file, other], { token: 'tflw_pat_x', retries: 1 })
      expect(errLines().filter((l) => l.includes('does not know retries'))).toHaveLength(1)
    })

    it('sends --fail-on-flaky\'s reason with the run', async () => {
      const relay = fakeRelay()
      mocks.runFlow.mockReset()
      mocks.runFlow.mockResolvedValueOnce(first).mockResolvedValueOnce(resultOf('passed'))
      await cmdFlowRun([file], { token: 'tflw_pat_x', retries: 1, failOnFlaky: true })
      expect(relay.calls.find((c) => c.url.endsWith('/finish'))!.body).toMatchObject({ status: 'failed', exitCode: 1, errorMessage: '1 flaky flow (--fail-on-flaky)' })
    })

    it('keeps the failure when a cancel lands in the retry, ahead of the finish', async () => {
      const relay = fakeRelay()
      const before = { SIGINT: process.listeners('SIGINT'), SIGTERM: process.listeners('SIGTERM') }
      let exited: (code: number) => void = () => {}
      const exitCode = new Promise<number>((resolve) => { exited = resolve })
      vi.spyOn(process, 'exit').mockImplementation(((code: number) => { exited(code) }) as never)
      mocks.runFlow.mockReset()
      // The retry fails because the session was left: that is the cancel, not a result.
      mocks.runFlow.mockResolvedValueOnce(first).mockImplementationOnce(async () => { process.emit('SIGINT', 'SIGINT'); return resultOf('failed', 'environment') })
      const result = path.join(dir, 'result.json')
      void cmdFlowRun([file], { token: 'tflw_pat_x', retries: 1, result })
      expect(await exitCode).toBe(130)
      expect(JSON.parse(fs.readFileSync(result, 'utf-8'))).toMatchObject({ exitCode: 130, runId: 'run-1', flows: { failed: 1, notRun: 0 } })
      expect(posted(relay)).toHaveLength(1)
      expect(posted(relay)[0]!.body).toMatchObject({ status: 'failed', failureMessage: 'no Pay' })
      expect(posted(relay)[0]!.body).not.toHaveProperty('retries')
      expect(vi.mocked(console.log).mock.calls.map(([l]) => String(l)).join()).not.toContain('step: failed')
      expect(relay.calls.at(-1)!.url).toMatch(/\/finish$/)
      for (const sig of ['SIGINT', 'SIGTERM'] as const) {
        for (const l of process.listeners(sig)) if (!before[sig].includes(l)) process.off(sig, l)
      }
    })
  })

  it('has written --result by the time a second signal ends it', async () => {
    fakeRelay()
    const before = { SIGINT: process.listeners('SIGINT'), SIGTERM: process.listeners('SIGTERM') }
    const result = path.join(dir, 'result.json')
    let atSecond: unknown
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => { atSecond ??= fs.existsSync(result) && JSON.parse(fs.readFileSync(result, 'utf-8')) }) as never)
    mocks.runFlow.mockImplementation(() => { process.emit('SIGINT', 'SIGINT'); process.emit('SIGTERM', 'SIGTERM'); return new Promise(() => {}) })
    void cmdFlowRun([file], { token: 'tflw_pat_x', result })
    // The mock does not end the process, so both signals' drains get to their own exit too.
    await vi.waitFor(() => expect(exit).toHaveBeenCalledTimes(3))
    expect(atSecond).toMatchObject({ exitCode: 130, flows: { total: 1, notRun: 1 } })
    for (const sig of ['SIGINT', 'SIGTERM'] as const) {
      for (const l of process.listeners(sig)) if (!before[sig].includes(l)) process.off(sig, l)
    }
  })

  it('on SIGINT finishes the record as aborted, leaves the session and exits 130', async () => {
    const relay = fakeRelay()
    const before = { SIGINT: process.listeners('SIGINT'), SIGTERM: process.listeners('SIGTERM') }
    let exited: (code: number) => void = () => {}
    const exitCode = new Promise<number>((resolve) => { exited = resolve })
    vi.spyOn(process, 'exit').mockImplementation(((code: number) => { exited(code) }) as never)
    // The flow is mid-step when the signal arrives, and never finishes on its own.
    mocks.runFlow.mockImplementation(() => { process.emit('SIGINT', 'SIGINT'); return new Promise(() => {}) })
    const result = path.join(dir, 'result.json')
    const summary = path.join(dir, 'summary.md')
    void cmdFlowRun([file], { token: 'tflw_pat_x', result, summary })

    expect(await exitCode).toBe(130)
    // Added to, so written once: with the record's ID, which the first write of the result may not have had.
    const text = fs.readFileSync(summary, 'utf-8')
    expect(text.match(/### tapflow/g)).toHaveLength(1)
    expect(text).toContain('cancelled (SIGINT)')
    expect(text).toContain('/automation/runs/run-1')
    expect(JSON.parse(fs.readFileSync(result, 'utf-8'))).toEqual({
      exitCode: 130, runId: 'run-1', runUrl: 'http://localhost:4000/automation/runs/run-1', flows: { total: 1, passed: 0, flaky: 0, failed: 0, skipped: 0, notRun: 1 },
    })
    expect(relay.calls.at(-1)).toEqual({
      url: 'http://localhost:4000/api/v1/runs/run-1/finish',
      body: { status: 'aborted', exitCode: 130, errorMessage: 'cancelled (SIGINT)' },
    })
    expect(mocks.leaveSession).toHaveBeenCalledWith('s1')
    // Left before the record drains, so the device stops being driven; disconnected only after it.
    const finishAt = relay.fetchMock.mock.invocationCallOrder.at(-1)!
    expect(mocks.leaveSession.mock.invocationCallOrder[0]!).toBeLessThan(finishAt)
    expect(mocks.disconnect.mock.invocationCallOrder[0]!).toBeGreaterThan(finishAt)
    // The run never reaches its `finally`, so its handlers are still installed; remove only those.
    for (const sig of ['SIGINT', 'SIGTERM'] as const) {
      for (const l of process.listeners(sig)) if (!before[sig].includes(l)) process.off(sig, l)
    }
  })
})

describe('cmdFlowRun runs only the flows that apply to this build and these tags (L1)', () => {
  let dir: string
  const flowsByFile = new Map<string, { appId?: string; tags?: string[] }>()

  const flowFile = (name: string, fields: { appId?: string; tags?: string[] } = {}): string => {
    const file = path.join(dir, name)
    fs.writeFileSync(file, 'steps: []\n')
    flowsByFile.set(file, fields)
    return file
  }

  /** The relay knows build 7 as `com.b`, and answers `/builds/<other>` with what `buildAnswer` says. */
  const relayWith = (buildAnswer: (url: string) => Response = () => Response.json({ id: 7, bundle_id: 'com.b' })) =>
    fakeRelay((url) => (url.includes('/api/v1/builds/') ? buildAnswer(url) : defaultAnswer(url)))

  const logLines = () => vi.mocked(console.log).mock.calls.map(([l]) => String(l))
  const errLines = () => vi.mocked(console.error).mock.calls.map(([l]) => String(l))

  beforeEach(() => {
    vi.clearAllMocks()
    flowsByFile.clear()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-flow-eligible-'))
    mocks.parseFlow.mockImplementation((_text: string, file?: string) => ({ name: path.basename(file ?? 'flow'), steps: [], file, ...flowsByFile.get(file ?? '') }))
    mocks.runFlow.mockResolvedValue(resultOf('passed'))
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    process.exitCode = undefined
    vi.stubEnv('TAPFLOW_TOKEN', '')
    for (const name of ['CI', 'JENKINS_URL', 'TF_BUILD', 'GITHUB_ACTIONS']) vi.stubEnv(name, '')
    mocks.listDevices.mockResolvedValue([
      { devices: [{ sessionId: 's1', name: 'dev', status: 'booted', busy: false, id: 'dev1', platform: 'ios' }] },
    ])
  })

  afterEach(() => {
    mocks.parseFlow.mockImplementation((_text: string, file?: string) => ({ name: file ?? 'flow', steps: [] }))
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    process.exitCode = undefined
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('skips a flow for another app, records why, and runs the rest', async () => {
    const relay = relayWith()
    const other = flowFile('other.yaml', { appId: 'com.a' })
    const mine = flowFile('mine.yaml', { appId: 'com.b' })
    await cmdFlowRun([other, mine], { token: 'tflw_pat_x', build: 7, junit: path.join(dir, 'junit.xml') })

    expect(mocks.runFlow).toHaveBeenCalledTimes(1)
    expect(mocks.runFlow.mock.calls[0]![0]).toMatchObject({ name: 'mine.yaml' })
    expect(logLines()).toContain('– other.yaml (skipped: flow is for com.a, build 7 is com.b)')
    expect(logLines()).toContain('\n1/1 flows passed, 1 skipped')
    expect(relay.calls.find((c) => c.url.endsWith('/flows/0'))!.body).toEqual({
      status: 'skipped', skipReason: 'app-mismatch', failureMessage: 'flow is for com.a, build 7 is com.b', durationMs: 0, steps: [],
    })
    expect(relay.calls.find((c) => c.url.endsWith('/flows/1'))!.body).toMatchObject({ status: 'passed' })
    expect(mocks.toJUnitXml).toHaveBeenCalledWith([expect.anything()], [{ name: 'other.yaml', file: other, message: 'flow is for com.a, build 7 is com.b' }])
    expect(process.exitCode).toBe(0)
  })

  // #1591: a flow that names no app is about the build's, so clearing another one leaves what the failure did.
  it('warns that a retry began uncleared when the flow cleared an app other than the build\'s', async () => {
    const retried = async (name: string, appId: string) => {
      vi.mocked(console.error).mockClear()
      relayWith()
      mocks.parseFlow.mockImplementationOnce(() => ({ name, steps: [{ type: 'clearState', appId }, { type: 'launchApp' }] as never[] }))
      mocks.runFlow.mockResolvedValueOnce(resultOf('failed', 'product')).mockResolvedValueOnce(resultOf('passed'))
      await cmdFlowRun([flowFile(name)], { token: 'tflw_pat_x', build: 7, retries: 1 })
      return errLines().some((l) => l.includes('does not start with clearState'))
    }
    expect(await retried('a.yaml', 'com.a')).toBe(true)
    expect(await retried('b.yaml', 'com.b')).toBe(false)
  })

  it('exits 2 without touching a device when no flow applies, and records the run as an environment failure', async () => {
    const relay = relayWith()
    await cmdFlowRun([flowFile('other.yaml', { appId: 'com.a' })], { token: 'tflw_pat_x', build: 7 })

    expect(mocks.runFlow).not.toHaveBeenCalled()
    expect(mocks.listDevices).not.toHaveBeenCalled()
    expect(mocks.bootDevice).not.toHaveBeenCalled()
    expect(relay.calls.find((c) => c.url.endsWith('/finish'))!.body).toEqual({
      status: 'failed', exitCode: 2, failureKind: 'environment', errorMessage: 'no flow ran: 1 skipped (app-mismatch 1)',
    })
    expect(process.exitCode).toBe(2)
  })

  // D1: the build says the platform before a device is chosen, so a flow pressing a button that platform has none of
  // fails there, like a compile error, and the rest run.
  it('fails a flow pressing a button the build\'s platform lacks before choosing a device, records it, and runs the rest', async () => {
    const relay = relayWith(() => Response.json({ id: 7, bundle_id: 'com.b', platform: 'ios' }))
    const back = flowFile('back.yaml')
    flowsByFile.set(back, { steps: [{ type: 'pressButton', name: 'back' }] } as never)
    const fine = flowFile('fine.yaml')
    await cmdFlowRun([back, fine], { token: 'tflw_pat_x', build: 7 })

    expect(mocks.runFlow).toHaveBeenCalledTimes(1)
    expect(mocks.runFlow.mock.calls[0]![0]).toMatchObject({ name: 'fine.yaml' })
    // The engine is told the device's platform, for what only the device can answer.
    expect(mocks.runFlow.mock.calls[0]![2]).toMatchObject({ platform: 'ios' })
    expect(errLines().some((l) => l.includes('iOS has no "back" button'))).toBe(true)
    expect(relay.calls.find((c) => c.url.endsWith('/flows/0'))!.body).toMatchObject({ status: 'failed', failureKind: 'environment' })
    expect(relay.calls.find((c) => c.url.endsWith('/flows/0'))!.body).not.toHaveProperty('deviceId')
    expect(logLines()).toContain('\n1/2 flows passed')
    expect(process.exitCode).toBe(2)
  })

  it('exits 2 without touching a device when every flow presses a button the platform lacks', async () => {
    relayWith(() => Response.json({ id: 7, bundle_id: 'com.b', platform: 'ios' }))
    const back = flowFile('back.yaml')
    flowsByFile.set(back, { steps: [{ type: 'pressButton', name: 'recent_apps' }] } as never)
    await cmdFlowRun([back], { token: 'tflw_pat_x', build: 7 })
    expect(mocks.listDevices).not.toHaveBeenCalled()
    expect(errLines()).toContain('✗ no flow ran: 1 cannot run on ios')
    expect(process.exitCode).toBe(2)
  })

  it('exits 2 without touching a device when the build does not exist', async () => {
    relayWith(() => Response.json({ error: 'Build not found' }, { status: 404 }))
    await cmdFlowRun([flowFile('a.yaml')], { token: 'tflw_pat_x', build: 99 })
    expect(errLines()).toContain('✗ build 99 not found on the relay (see list_builds / the dashboard)')
    expect(mocks.bootDevice).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(2)
  })

  // `flow run` needs only a view token; the build route wants builds:write. A refusal is not a missing build.
  it('runs every flow, and says the app check was left out, when the relay will not say what the build is', async () => {
    relayWith(() => Response.json({ error: 'Insufficient scope' }, { status: 403 }))
    await cmdFlowRun([flowFile('other.yaml', { appId: 'com.a' })], { token: 'tflw_pat_x', build: 7 })
    expect(mocks.runFlow).toHaveBeenCalledTimes(1)
    expect(errLines()).toContain('app check skipped (the relay answered 403): flows run whatever their appId')
    expect(process.exitCode).toBe(0)
  })

  it('runs every flow without asking the relay when there is no token', async () => {
    const relay = fakeRelay()
    await cmdFlowRun([flowFile('other.yaml', { appId: 'com.a' })], { build: 7 })
    expect(relay.calls).toEqual([])
    expect(mocks.runFlow).toHaveBeenCalledTimes(1)
    expect(errLines()).toContain('app check skipped (no token): flows run whatever their appId')
  })

  it('says nothing about the app check when no flow names an app', async () => {
    relayWith(() => Response.json({}, { status: 403 }))
    await cmdFlowRun([flowFile('a.yaml')], { token: 'tflw_pat_x', build: 7 })
    expect(errLines().some((l) => l.startsWith('app check skipped'))).toBe(false)
  })

  it('runs only the flows the tag filters let through, exclude winning', async () => {
    fakeRelay()
    const smoke = flowFile('smoke.yaml', { tags: ['smoke'] })
    const flaky = flowFile('flaky.yaml', { tags: ['smoke', 'flaky'] })
    const slow = flowFile('slow.yaml', { tags: ['slow'] })
    await cmdFlowRun([smoke, flaky, slow], { includeTags: 'smoke', excludeTags: 'flaky' })
    expect(mocks.runFlow.mock.calls.map(([f]) => (f as { name: string }).name)).toEqual(['smoke.yaml'])
    expect(logLines()).toContain('– flaky.yaml (skipped: tagged flaky)')
    expect(logLines()).toContain('– slow.yaml (skipped: not tagged smoke)')
  })

  it('exits 2 when the tag filters leave nothing to run, and still writes the JUnit report saying why', async () => {
    fakeRelay()
    const junit = path.join(dir, 'out', 'junit.xml')
    const a = flowFile('a.yaml')
    await cmdFlowRun([a], { includeTags: 'smoke', junit })
    expect(errLines()).toContain('✗ no flow ran: 1 skipped (tag-filter 1)')
    expect(process.exitCode).toBe(2)
    expect(mocks.toJUnitXml).toHaveBeenCalledWith([], [{ name: 'a.yaml', file: a, message: 'not tagged smoke' }])
    expect(fs.readFileSync(junit, 'utf-8')).toBe('<xml/>')
  })

  // The argument parser hands `''` back as 0, a bare flag as true, and a repeated one as an array.
  it.each([
    ['an empty value', 0, ''],
    ['a flag with no value', true, ''],
    ['a value', 'smoke,login', 'smoke,login'],
    ['a numeric tag', 12, '12'],
    ['a repeated flag', ['smoke', 0, 'login'], 'smoke,,login'],
  ])('reads %s from the parser as a tag list', (_, value, list) => {
    expect(tagsArg(value)).toBe(list)
  })

  // A relay older than skipped flows answers 400. Stopping there would drop the finish too, and the relay would
  // then show the run as "runner disconnected". Mutation: let the 400 stop recording.
  it('still records the rest of the run when the relay refuses a skipped flow', async () => {
    const relay = fakeRelay((url) => {
      if (url.includes('/api/v1/builds/')) return Response.json({ id: 7, bundle_id: 'com.b' })
      if (url.endsWith('/flows/0')) return Response.json({ error: 'every flow needs a status of passed or failed' }, { status: 400 })
      return defaultAnswer(url)
    })
    await cmdFlowRun([flowFile('other.yaml', { appId: 'com.a' }), flowFile('mine.yaml')], { token: 'tflw_pat_x', build: 7 })
    expect(relay.calls.map((c) => c.url.replace(/^.*\/api\/v1/, ''))).toEqual(['/builds/7', '/runs', '/runs/run-1/flows/0', '/runs/run-1/device', '/runs/run-1/flows/1/start', '/runs/run-1/flows/1', '/runs/run-1/finish'])
    expect(errLines().filter((l) => l.startsWith('skipped flows not recorded'))).toHaveLength(1)
    expect(logLines().some((l) => l.startsWith('recorded as run run-1') && !l.includes('incomplete'))).toBe(true)
  })

  describe('the run reset (S4)', () => {
    const bootOpts = () => (mocks.bootDevice.mock.calls[0] as unknown[])[2] as Record<string, unknown>
    const REPORT = { done: ['app-uninstall', 'keychain'], failed: ['location'] }

    it('uninstalls the build it is about to install, and clears the apps it only runs', async () => {
      relayWith()
      await cmdFlowRun([flowFile('mine.yaml', { appId: 'com.b' }), flowFile('helper.yaml')], { token: 'tflw_pat_x', build: 7 })
      expect(bootOpts()['runReset']).toEqual({ uninstall: ['com.b'], clear: [] })
    })

    it('clears rather than uninstalls a build it will not install', async () => {
      relayWith()
      await cmdFlowRun([flowFile('mine.yaml', { appId: 'com.b' })], { token: 'tflw_pat_x', build: 7, install: false })
      expect(bootOpts()['runReset']).toEqual({ uninstall: [], clear: ['com.b'] })
    })

    // Without builds:write the build has no bundle id here; its flows' appId is all there is to clear.
    it('clears the flows\' apps when the relay will not say what the build is', async () => {
      relayWith(() => Response.json({}, { status: 403 }))
      await cmdFlowRun([flowFile('mine.yaml', { appId: 'com.b' })], { token: 'tflw_pat_x', build: 7 })
      expect(bootOpts()['runReset']).toEqual({ uninstall: [], clear: ['com.b'] })
    })

    it('names an appId the relay would drop the whole reset for, and resets the rest', async () => {
      relayWith()
      await cmdFlowRun([flowFile('mine.yaml', { appId: 'com.b' }), flowFile('odd.yaml', { appId: 'x;reboot' })], { token: 'tflw_pat_x' })
      expect(bootOpts()['runReset']).toEqual({ uninstall: [], clear: ['com.b'] })
      expect(errLines()).toContain('not reset, not an app id: "x;reboot"')
    })

    it('asks for no reset with --no-reset, and records that it did not', async () => {
      const relay = relayWith()
      await cmdFlowRun([flowFile('mine.yaml', { appId: 'com.b' })], { token: 'tflw_pat_x', build: 7, reset: false })
      expect(bootOpts()).not.toHaveProperty('runReset')
      expect(relay.calls.find((c) => c.url.endsWith('/api/v1/runs'))!.body).toMatchObject({ resetRequested: false })
      expect(errLines().some((l) => l.startsWith('device not reset'))).toBe(false)
    })

    it('records the request and what the boot answered, and says what was reset', async () => {
      const relay = relayWith()
      mocks.bootDevice.mockResolvedValueOnce({ cold: false, runReset: REPORT })
      await cmdFlowRun([flowFile('mine.yaml', { appId: 'com.b' })], { token: 'tflw_pat_x', build: 7 })
      expect(relay.calls.find((c) => c.url.endsWith('/api/v1/runs'))!.body).toMatchObject({ resetRequested: true })
      expect(relay.calls.find((c) => c.url.endsWith('/run-1/device'))!.body).toEqual({ sessionId: 's1', deviceId: 'dev1', deviceName: 'dev', cold: false, runReset: REPORT })
      expect(logLines()).toContain('reset on dev: app-uninstall, keychain')
      expect(errLines().some((l) => l.startsWith('reset failed: location'))).toBe(true)
      // Before the install: a run that fails to install still has its device recorded.
      const deviceAt = relay.calls.findIndex((c) => c.url.endsWith('/run-1/device'))
      expect(deviceAt).toBeGreaterThan(-1)
      expect(mocks.installApp.mock.invocationCallOrder[0]!).toBeGreaterThan(mocks.bootDevice.mock.invocationCallOrder[0]!)
    })

    it('warns when nothing says the device was reset, and runs anyway', async () => {
      relayWith()
      await cmdFlowRun([flowFile('mine.yaml', { appId: 'com.b' })], { token: 'tflw_pat_x', build: 7 })
      expect(errLines().some((l) => l.startsWith('device not reset: the agent or the relay predates run resets'))).toBe(true)
      expect(mocks.runFlow).toHaveBeenCalledTimes(1)
      expect(process.exitCode).toBe(0)
    })
  })
})

describe('cmdFlowRun keeps each flow\'s video beside the record (A4)', () => {
  let dir: string
  let file: string

  beforeEach(() => {
    vi.clearAllMocks()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-flow-video-'))
    file = path.join(dir, 'login.yaml')
    fs.writeFileSync(file, 'steps: []\n')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    process.exitCode = undefined
    vi.stubEnv('TAPFLOW_TOKEN', '')
    for (const name of ['CI', 'JENKINS_URL', 'TF_BUILD', 'GITHUB_ACTIONS']) vi.stubEnv(name, '')
    mocks.listDevices.mockResolvedValue([
      { devices: [{ sessionId: 's1', name: 'dev', status: 'booted', busy: false, id: 'dev1', platform: 'ios' }] },
    ])
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    process.exitCode = undefined
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const videoCalls = (calls: { url: string; body: unknown }[]) =>
    calls.filter((c) => c.url.includes('/video')).map((c) => c.url.replace('http://localhost:4000/api/v1/runs/run-1/flows/', ''))

  it('asks for H.264 and reads the stream only when the run is recorded', async () => {
    fakeRelay()
    mocks.runFlow.mockResolvedValue(resultOf('passed'))
    await cmdFlowRun([file], { token: 'tflw_pat_x' })
    expect(mocks.bootDevice).toHaveBeenLastCalledWith('s1', 'dev1', expect.objectContaining({ acceptH264: true }))
    expect(mocks.setStreamListener.mock.calls.map(([l]) => l === null)).toEqual([false, true])
    // Before the join: a join with no listener asks the relay for no stream, and the video would be empty.
    expect(mocks.setStreamListener.mock.invocationCallOrder[0]!).toBeLessThan(mocks.joinSession.mock.invocationCallOrder[0]!)

    vi.clearAllMocks()
    await cmdFlowRun([file], { token: 'tflw_pat_x', record: false })
    expect(mocks.bootDevice).toHaveBeenLastCalledWith('s1', 'dev1', expect.objectContaining({ acceptH264: false }))
    expect(mocks.setStreamListener.mock.calls.filter(([l]) => l !== null)).toEqual([])
  })

  it('sends each flow\'s frames as its video, with the step marks, and ends it', async () => {
    const relay = fakeRelay()
    mocks.runFlow.mockImplementation(async (_flow: unknown, driver: { args: unknown[] }, opts: { onStep?: (m: unknown) => void }) => {
      const tap = streamListener()
      tap.frame(IDR)
      opts.onStep?.({ index: 0, name: 'tap', phase: 'start' })
      ;(driver.args[3] as (t: unknown) => void)({ kind: 'tap', point: [0.1, 0.2] })
      tap.frame(PFRAME)
      return { ...resultOf('failed', 'product'), failureScreenshot: Buffer.from('png') }
    })
    await cmdFlowRun([file, file], { token: 'tflw_pat_x' })

    // The second flow's video starts with the frames since the first one's last keyframe, so its own keyframe
    // opens a second chunk.
    expect(videoCalls(relay.calls)).toEqual([
      '0/video/open', '0/video/chunks/0', '0/video/end',
      '1/video/open', '1/video/chunks/0', '1/video/chunks/1', '1/video/end',
    ])
    const open = relay.calls.find((c) => c.url.endsWith('/0/video/open'))!.body as Record<string, unknown>
    expect(open).toMatchObject({ formatVersion: 1, codec: 'h264', platform: 'ios' })
    const chunk = relay.calls.find((c) => c.url.endsWith('/0/video/chunks/0'))!.body as Uint8Array
    expect(Buffer.from(chunk).includes(Buffer.from('"type":"step"'))).toBe(true)
    // Each touch the driver sends is in the video too, for the player to draw. Mutation: build the driver without it.
    expect(Buffer.from(chunk).includes(Buffer.from('"type":"touch","kind":"tap","point":[0.1,0.2]'))).toBe(true)
    expect(relay.calls.find((c) => c.url.endsWith('/0/video/end'))!.body).toEqual({ lastSeq: 0, reason: 'done' })
    // The record is unchanged by its video.
    expect(relay.calls.filter((c) => !c.url.includes('/video')).map((c) => c.url.replace('http://localhost:4000', ''))).toEqual([
      '/api/v1/runs', '/api/v1/runs/run-1/device',
      '/api/v1/runs/run-1/flows/0/start', '/api/v1/runs/run-1/flows/0', '/api/v1/runs/run-1/flows/0/screenshot',
      '/api/v1/runs/run-1/flows/1/start', '/api/v1/runs/run-1/flows/1', '/api/v1/runs/run-1/flows/1/screenshot',
      '/api/v1/runs/run-1/finish',
    ])
    expect(process.exitCode).toBe(1)
  })

  it('retries a failed flow\'s last chunk, and says the video lost its end when the retry fails too', async () => {
    let tries = 0
    const relay = fakeRelay((url) => {
      if (url.endsWith('/video/chunks/0')) { tries++; return Response.json({}, { status: 503 }) }
      return defaultAnswer(url)
    })
    mocks.runFlow.mockImplementation(async () => {
      streamListener().frame(IDR)
      return resultOf('failed', 'product')
    })
    await cmdFlowRun([file], { token: 'tflw_pat_x' })
    expect(tries).toBe(2)
    expect(relay.calls.find((c) => c.url.endsWith('/0/video/end'))!.body).toEqual({ lastSeq: 0, reason: 'truncated' })
  })

  it('ends the video of a flow cut off by an error, so it is not left open', async () => {
    const relay = fakeRelay()
    mocks.runFlow.mockImplementation(async () => {
      streamListener().frame(IDR)
      throw new Error('relay connection closed')
    })
    await cmdFlowRun([file], { token: 'tflw_pat_x' })
    expect(process.exitCode).toBe(2)
    expect(relay.calls.find((c) => c.url.endsWith('/0/video/end'))!.body).toEqual({ lastSeq: 0, reason: 'done' })
  })

  it('never changes the result when the relay refuses video', async () => {
    const relay = fakeRelay((url) => (url.includes('/video') ? Response.json({ error: 'no' }, { status: 500 }) : defaultAnswer(url)))
    mocks.runFlow.mockImplementation(async () => {
      streamListener().frame(IDR)
      return resultOf('passed')
    })
    // No reset asked, so the one line on stderr is the video's.
    await cmdFlowRun([file], { token: 'tflw_pat_x', reset: false })
    expect(process.exitCode).toBe(0)
    expect(relay.calls.some((c) => c.url.endsWith('/finish'))).toBe(true)
    expect(vi.mocked(console.error).mock.calls.map(([l]) => String(l))).toEqual([expect.stringContaining('video stopped: the relay answered 500')])
  })

  it('keeps the first attempt\'s video only, ended before the retry starts', async () => {
    const relay = fakeRelay()
    mocks.runFlow.mockReset()
    mocks.runFlow
      .mockImplementationOnce(async () => { streamListener().frame(IDR); return resultOf('failed', 'product') })
      .mockImplementationOnce(async () => { streamListener().frame(IDR); streamListener().frame(PFRAME); return resultOf('passed') })
    await cmdFlowRun([file], { token: 'tflw_pat_x', retries: 1 })
    expect(relay.calls.filter((c) => c.url.endsWith('/0/video/open'))).toHaveLength(1)
    const ends = relay.calls.filter((c) => c.url.endsWith('/0/video/end'))
    expect(ends).toHaveLength(1)
    expect(ends[0]!.body).toMatchObject({ lastSeq: 0 })
  })

  it('on SIGINT ends the flow\'s video as cancelled, after finishing the record', async () => {
    const relay = fakeRelay()
    const before = { SIGINT: process.listeners('SIGINT'), SIGTERM: process.listeners('SIGTERM') }
    let exited: (code: number) => void = () => {}
    const exitCode = new Promise<number>((resolve) => { exited = resolve })
    vi.spyOn(process, 'exit').mockImplementation(((code: number) => { exited(code) }) as never)
    mocks.runFlow.mockImplementation(() => {
      streamListener().frame(IDR)
      process.emit('SIGINT', 'SIGINT')
      return new Promise(() => {})
    })
    void cmdFlowRun([file], { token: 'tflw_pat_x' })

    expect(await exitCode).toBe(130)
    expect(relay.calls.find((c) => c.url.endsWith('/0/video/end'))!.body).toEqual({ lastSeq: 0, reason: 'cancelled' })
    expect(relay.calls.some((c) => c.url.endsWith('/finish'))).toBe(true)
    for (const sig of ['SIGINT', 'SIGTERM'] as const) {
      for (const l of process.listeners(sig)) if (!before[sig].includes(l)) process.off(sig, l)
    }
  })
})
