import { describe, it, expect, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { makeFlowDriver, registerTools } from '../tools.js'
import { SessionEndedError, SessionLeftError, type TapflowClient } from '../client.js'
import { DeviceLacksError, EnvironmentStepError, isEnvironmentStepFailure, parseFlow, runFlow, TransientQueryError } from '@tapflowio/flow-runner'
import type { LastAction } from '@tapflowio/flow-runner'

type ToolResult = { content: unknown[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<ToolResult>

// Capture the tool handlers registered by registerTools so we can invoke run_flow directly.
function captureTools(client: TapflowClient, options: Parameters<typeof registerTools>[2] = {}): Map<string, Handler> {
  const handlers = new Map<string, Handler>()
  const server = {
    registerTool: (name: string, _config: unknown, handler: Handler) => { handlers.set(name, handler) },
  }
  registerTools(server as unknown as McpServer, client, options)
  return handlers
}

function fakeClient(calls: string[]): TapflowClient {
  return {
    installApp: vi.fn(async () => { calls.push('install') }),
    launchApp: vi.fn(async () => { calls.push('launch') }),
    clearState: vi.fn(async () => { calls.push('clearState') }),
    queryUITree: vi.fn(async () => []),
    queryUITreeWithTurn: vi.fn(async function (this: TapflowClient, ...args: Parameters<TapflowClient['queryUITree']>) {
      return { elements: await (this as unknown as { queryUITree: TapflowClient['queryUITree'] }).queryUITree(...args) }
    }),
    screenshot: vi.fn(async () => Buffer.from('')),
    tap: vi.fn(),
    swipe: vi.fn(async () => {}),
    typeText: vi.fn(async () => {}),
    pressKey: vi.fn(),
    openUrl: vi.fn(async () => {}),
    reach: vi.fn(async (_s: string, targets: unknown[]) => targets.map(() => ({ state: 'unknown', reason: 'fake client' }))),
    reconnectIfClosed: vi.fn(async () => {}),
    releasedByReconnect: vi.fn(() => undefined),
    releasedError: vi.fn(() => undefined),
    lastAction: vi.fn((_s: string): LastAction | undefined => undefined),
    leaveCount: vi.fn((_s: string) => 0),
    isOffline: vi.fn((_s: string): boolean | undefined => undefined),
    networkLost: vi.fn((_s: string) => 0),
    tookItOffline: vi.fn((_s: string) => false),
    forgetFoundOffline: vi.fn(),
    setNetwork: vi.fn(async (_s: string, offline: boolean) => ({ offline, available: true as const })),
    noteRun: vi.fn((_s: string, _l: LastAction, _leaves: number) => {}),
    disconnectDevice: vi.fn(),
    activity: vi.fn(),
    lookupBuild: vi.fn(async () => ({ kind: 'unknown', reason: 'no token' })),
  } as unknown as TapflowClient
}

// #1524: a run_flow picks up where the session's last tool call left off, as a tap does, and leaves its own last action.
describe('run_flow — after another tool call', () => {
  it('waits out the screen an earlier call may have opened, and leaves its last action for the next', async () => {
    const row = { role: 'button' as const, label: 'Row', enabled: true, frame: { x: 0, y: 0.4, width: 1, height: 0.1 } }
    const c = fakeClient([])
    vi.mocked(c.queryUITree).mockResolvedValue([row])
    vi.mocked(c.lastAction).mockReturnValue({ at: 0 })
    let now = 100
    const sleeps: number[] = []
    const run = captureTools(c, { engineClock: { now: () => now, sleep: async (ms: number) => { sleeps.push(ms); now += ms } } }).get('run_flow') as Handler
    const res = await run({ sessionId: 's1', flow: 'steps:\n  - tapOn: "Row"\n' })
    expect(res.isError).toBeFalsy()
    expect(sleeps).toEqual([500])
    expect(vi.mocked(c.noteRun).mock.calls).toEqual([['s1', expect.objectContaining({ at: 600 }), 0]])
  })
})

describe('run_flow — setNetwork', () => {
  const flow = 'steps:\n  - setNetwork: offline\n'
  const run = async (c: TapflowClient, text = flow) => {
    const res = await (captureTools(c).get('run_flow') as Handler)({ sessionId: 's1', flow: text })
    return JSON.parse((res.content[0] as { text: string }).text) as Record<string, unknown>
  }
  const sent = (c: TapflowClient) => vi.mocked(c.setNetwork).mock.calls.map(([, offline]) => offline)

  it('puts the device back online, or offline where it was so before the flow', async () => {
    const c = fakeClient([])
    expect(await run(c)).toMatchObject({ status: 'passed' })
    expect(sent(c)).toEqual([true, false])
    const was = fakeClient([])
    vi.mocked(was.isOffline).mockReturnValue(true)
    await run(was, 'steps:\n  - setNetwork: online\n')
    expect(sent(was)).toEqual([false, true])
  })

  it('says when it could not, and does not take that offline for how the device was found', async () => {
    const c = fakeClient([])
    vi.mocked(c.setNetwork).mockImplementation(async (_s, offline) => (offline ? { offline: true, available: true } : { offline: true, available: false, reason: 'filter-unavailable' }))
    const handler = captureTools(c).get('run_flow') as Handler
    const res = await handler({ sessionId: 's1', flow })
    expect(JSON.parse((res.content[0] as { text: string }).text)).toMatchObject({ status: 'passed', networkNotRestored: expect.stringContaining('network filter') })
    // Heard to be offline now, by the flow's own doing.
    vi.mocked(c.isOffline).mockReturnValue(true)
    vi.mocked(c.setNetwork).mockClear()
    await handler({ sessionId: 's1', flow })
    expect(sent(c).at(-1)).toBe(false)
  })

  it('forgets that once the device was online again, so a later offline is left as somebody set it', async () => {
    for (const back of ['heard online', 'disconnected']) {
      const c = fakeClient([])
      vi.mocked(c.setNetwork).mockImplementation(async (_s, offline) => (offline ? { offline: true, available: true } : { offline: true, available: false, reason: 'filter-unavailable' }))
      const tools = captureTools(c)
      const handler = tools.get('run_flow') as Handler
      await handler({ sessionId: 's1', flow })
      vi.mocked(c.setNetwork).mockImplementation(async (_s, offline) => ({ offline, available: true }))
      if (back === 'disconnected') await (tools.get('disconnect_device') as Handler)({ sessionId: 's1' })
      else {
        vi.mocked(c.isOffline).mockReturnValue(false)
        await handler({ sessionId: 's1', flow: 'steps:\n  - pressKey: Enter\n' })
      }
      vi.mocked(c.isOffline).mockReturnValue(true)
      vi.mocked(c.setNetwork).mockClear()
      await handler({ sessionId: 's1', flow: 'steps:\n  - setNetwork: online\n' })
      expect(sent(c), back).toEqual([false, true])
    }
  })
})

describe('run_flow — runs only a flow for the build\'s app', () => {
  const runFlowHandler = (client: TapflowClient) => captureTools(client).get('run_flow') as Handler
  const text = (res: ToolResult) => (res.content[0] as { text: string }).text
  const flow = 'appId: com.a\nsteps:\n  - clearState\n'

  it('refuses a flow for another app without installing or touching the device', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    vi.mocked(client.lookupBuild).mockResolvedValue({ kind: 'found', bundleId: 'com.a.debug', platform: 'ios' })
    const res = await runFlowHandler(client)({ sessionId: 's1', flow, buildId: 5 })
    expect(res.isError).toBe(true)
    expect(text(res)).toContain('flow is for com.a, build 5 is com.a.debug')
    expect(calls).toEqual([])
  })

  it('runs a flow whose appId matches the build', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    vi.mocked(client.lookupBuild).mockResolvedValue({ kind: 'found', bundleId: 'com.a', platform: 'ios' })
    const res = await runFlowHandler(client)({ sessionId: 's1', flow, buildId: 5 })
    expect(res.isError).toBeFalsy()
    expect(calls).toEqual(['install', 'clearState'])
  })

  it('says a build the relay does not have is not found', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    vi.mocked(client.lookupBuild).mockResolvedValue({ kind: 'not-found' })
    const res = await runFlowHandler(client)({ sessionId: 's1', flow, buildId: 5 })
    expect(res.isError).toBe(true)
    expect(text(res)).toContain('build 5 not found')
    expect(calls).toEqual([])
  })

  // MCP reaches the device on loopback with no token; the build route needs one. That must not stop a run.
  it('runs the flow and says the app check was left out when the build cannot be looked up', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    const res = await runFlowHandler(client)({ sessionId: 's1', flow, buildId: 5 })
    expect(res.isError).toBeFalsy()
    expect(calls).toEqual(['install', 'clearState'])
    expect(JSON.parse(text(res))).toMatchObject({ status: 'passed', appCheckSkipped: 'no token' })
  })

  it('does not look the build up without a buildId', async () => {
    const client = fakeClient([])
    await runFlowHandler(client)({ sessionId: 's1', flow })
    expect(client.lookupBuild).not.toHaveBeenCalled()
  })
})

// A2: whoever watches the session sees each step as it starts, named without anything it types.
describe('run_flow — tells watchers each step', () => {
  it('sends one activity per step start, with what is typed left out', async () => {
    const client = fakeClient([])
    await (captureTools(client).get('run_flow') as Handler)({ sessionId: 's1', flow: 'steps:\n  - pressKey: Enter\n  - inputText: "hunter2"\n' })
    expect(vi.mocked(client.activity).mock.calls).toEqual([['s1', 'step 1: pressKey(Enter)'], ['s1', 'step 2: inputText (7 chars)']])
  })
})

describe('run_flow — install before replay', () => {
  const runFlowHandler = (client: TapflowClient) => captureTools(client).get('run_flow') as Handler

  // A server's environment holds its relay token: run_flow is given no secrets, and says so before installing anything.
  it('refuses a flow that types a secret before installing the build', async () => {
    const client = fakeClient([])
    const res = await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - launchApp\n  - inputText: { secret: TAPFLOW_TOKEN }\n', buildId: 5 })
    expect(JSON.parse((res.content[0] as { text: string }).text)).toMatchObject({ status: 'failed', failureKind: 'environment', failureMessage: expect.stringMatching(/secret TAPFLOW_TOKEN was not given/) })
    expect(client.installApp).not.toHaveBeenCalled()
  })

  it('installs buildId before running the flow (default)', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    // `launchApp` ends once the app shows a screen, so the fake has one.
    vi.mocked(client.queryUITree).mockResolvedValue([{ role: 'button', label: 'OK', frame: { x: 0, y: 0, width: 1, height: 1 }, enabled: true }])
    const res = await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - launchApp\n', buildId: 5 })
    expect(res.isError).toBeFalsy()
    expect(client.installApp).toHaveBeenCalledWith('s1', 5)
    expect(calls).toEqual(['install', 'launch']) // install strictly before the launchApp step
  })

  // #1047. The driver's `launchApp` once took no parameter, which still satisfies the interface: a flow's launch
  // arguments would have run as a plain launch with nothing failing.
  it('passes a launchApp step\'s options to the client', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    vi.mocked(client.queryUITree).mockResolvedValue([{ role: 'button', label: 'OK', frame: { x: 0, y: 0, width: 1, height: 1 }, enabled: true }])
    const res = await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - launchApp: { arguments: { flag: true }, env: { A: x } }\n', buildId: 5, install: false })
    expect(res.isError).toBeFalsy()
    expect(client.launchApp).toHaveBeenCalledWith('s1', 5, { arguments: { flag: true }, env: { A: 'x' } })
  })

  // The same trap as launchApp's options: a driver whose pressKey drops the second parameter still compiles.
  it('passes a pressKey step\'s modifiers to the client', async () => {
    const client = fakeClient([])
    const res = await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - pressKey: { code: KeyA, modifiers: [meta] }\n' })
    expect(res.isError).toBeFalsy()
    expect(client.pressKey).toHaveBeenCalledWith('s1', 'KeyA', ['meta'])
  })

  it('install:false skips the install but still launches', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    // `launchApp` ends once the app shows a screen, so the fake has one.
    vi.mocked(client.queryUITree).mockResolvedValue([{ role: 'button', label: 'OK', frame: { x: 0, y: 0, width: 1, height: 1 }, enabled: true }])
    await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - launchApp\n', buildId: 5, install: false })
    expect(client.installApp).not.toHaveBeenCalled()
    expect(calls).toEqual(['launch'])
  })

  it('no buildId → nothing to install', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - clearState: com.example.app\n' })
    expect(client.installApp).not.toHaveBeenCalled()
    expect(calls).toEqual(['clearState'])
  })

  // #1486: the step reads the focused field through the driver; a driver without it fails every MCP run's assertField.
  it('reads the focused field for assertField through the client, with the step\'s deadline', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    const readField = vi.fn(async () => ({ field: { identifier: 'email', placeholder: '', secure: false, value: 'a@b.c' } }))
    ;(client as unknown as { readField: typeof readField }).readField = readField
    const result = await runFlow(parseFlow('steps:\n  - assertField: "a@b.c"\n', 'f.yaml'), makeFlowDriver(client, 's1', undefined))
    expect(result.status).toBe('passed')
    expect(readField).toHaveBeenCalledWith('s1', expect.any(AbortSignal))
  })

  it('tells how busy the machine was with a failed step', async () => {
    const client = fakeClient([])
    const listDevices = vi.fn(async (_ms?: number) => [{ resources: { cpuPercent: 93 }, devices: [{ sessionId: 's1' }] }])
    ;(client as unknown as { listDevices: typeof listDevices }).listDevices = listDevices
    const result = await runFlow(parseFlow('steps:\n  - assertVisible: { text: Nowhere, timeout: 0.2 }\n', 'f.yaml'), makeFlowDriver(client, 's1', undefined))
    expect(result.steps[0]!.load).toMatchObject({ screenReads: expect.any(Number) as number, hostCpuPercent: 93 })
    expect(listDevices).toHaveBeenCalledWith(1_000)
  })

  it('missing buildId on launchApp is an environment failure', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    const driver = makeFlowDriver(client, 's1', undefined)
    await expect(driver.launchApp()).rejects.toBeInstanceOf(EnvironmentStepError)
    await expect(driver.launchApp()).rejects.toThrow('pass buildId')
    const err = await driver.launchApp().catch((e: unknown) => e as Error)
    expect(isEnvironmentStepFailure(err)).toBe(true)

    // Also verify runFlow classifies it as environment when flowing through the engine
    const flow = parseFlow('steps:\n  - launchApp\n', 'f.yaml')
    const result = await runFlow(flow, driver)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('environment')
    expect(result.failureMessage).toContain('buildId')
  })

  it('passes the engine selector deadline signal to the client', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    vi.mocked(client.queryUITree).mockImplementation(async (_sessionId, signal) => {
      expect(signal).toBeInstanceOf(AbortSignal)
      return [{
        role: 'button',
        label: 'OK',
        frame: { x: 0, y: 0, width: 1, height: 1 },
        enabled: true,
      }]
    })
    const res = await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - assertVisible: "OK"\n' })
    expect(res.isError).toBeFalsy()
  })

  it('retries a transient ui-tree response until the selector resolves', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    let attempts = 0
    vi.mocked(client.queryUITree).mockImplementation(async () => {
      if (attempts++ === 0) throw new TransientQueryError('temporary relay failure')
      return [{
        role: 'button',
        label: 'OK',
        frame: { x: 0, y: 0, width: 1, height: 1 },
        enabled: true,
      }]
    })
    const res = await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - assertVisible: "OK"\n' })
    expect(res.isError).toBeFalsy()
    expect(client.queryUITree).toHaveBeenCalledTimes(2)
  })

  it('surfaces an install failure as a run_flow error and never runs the flow', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    vi.mocked(client.installApp).mockRejectedValueOnce(new Error('device offline'))
    const res = await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - launchApp\n', buildId: 5 })
    expect(res.isError).toBe(true)
    expect(JSON.stringify(res.content)).toContain('device offline')
    expect(calls).toEqual([]) // install rejected → launchApp step never reached
  })

  it('returns failureKind so callers never branch on prose', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    // Immediate permanent failure (no polling): fails fast with product kind.
    vi.mocked(client.queryUITree).mockRejectedValueOnce(new Error('Session not found'))
    const res = await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - assertVisible: "OK"\n' })
    expect(res.isError).toBeFalsy()
    const payload = JSON.parse((res.content[0] as { text: string }).text)
    expect(payload.status).toBe('failed')
    expect(payload.failureKind).toBe('product')
  })

  it('classifies environmental input refusals like the CLI RelayDriver', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    const driver = makeFlowDriver(client, 's1', 5)
    // Same wire shape TapflowClient.failed() builds for an environmental reason.
    vi.mocked(client.tap).mockRejectedValueOnce(new Error('tap was refused by the device (channel-unavailable): x — the input channel is gone'))
    const flow = parseFlow('steps:\n  - tapOn: "OK"\n', 'f.yaml')
    vi.mocked(client.queryUITree).mockResolvedValue([{ role: 'button', label: 'OK', frame: { x: 0, y: 0, width: 1, height: 1 }, enabled: true }])
    const result = await runFlow(flow, driver)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('environment')
  })

  it('keeps product input refusals (no-gesture) as product', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    const driver = makeFlowDriver(client, 's1', 5)
    vi.mocked(client.tap).mockRejectedValueOnce(new Error('tap was refused by the device (no-gesture): unsure — part of it may already have been applied'))
    const flow = parseFlow('steps:\n  - tapOn: "OK"\n', 'f.yaml')
    vi.mocked(client.queryUITree).mockResolvedValue([{ role: 'button', label: 'OK', frame: { x: 0, y: 0, width: 1, height: 1 }, enabled: true }])
    const result = await runFlow(flow, driver)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('product')
  })

  it('maps ended and left sessions to environment like the CLI RelayDriver', async () => {
    // TapflowClient rethrows these as their own class with prose that carries
    // no session-note marker, so message matching alone would call them product.
    const cases = [
      new SessionEndedError('tap failed: the relay ended session s1 (agent-disconnected) while it was in flight', 'agent-disconnected'),
      new SessionLeftError('tap failed: this client left session s1 while the request was in flight'),
    ]
    for (const original of cases) {
      const calls: string[] = []
      const client = fakeClient(calls)
      const driver = makeFlowDriver(client, 's1', 5)
      vi.mocked(client.tap).mockRejectedValueOnce(original)
      const flow = parseFlow('steps:\n  - tapOn: "OK"\n', 'f.yaml')
      vi.mocked(client.queryUITree).mockResolvedValue([{ role: 'button', label: 'OK', frame: { x: 0, y: 0, width: 1, height: 1 }, enabled: true }])
      const result = await runFlow(flow, driver)
      expect(result.status).toBe('failed')
      expect(result.failureKind).toBe('environment')
      expect(result.failureMessage).toBe(`tapOn("OK"): ${original.message}`)
    }
  })

  it('maps unconfirmed input to environment like InputUnconfirmedError', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    const driver = makeFlowDriver(client, 's1', 5)
    vi.mocked(client.tap).mockRejectedValueOnce(new Error('Could not confirm the input reached the device: this session has acknowledged input before, and this one went unanswered. Do not repeat the input.'))
    const flow = parseFlow('steps:\n  - tapOn: "OK"\n', 'f.yaml')
    vi.mocked(client.queryUITree).mockResolvedValue([{ role: 'button', label: 'OK', frame: { x: 0, y: 0, width: 1, height: 1 }, enabled: true }])
    const result = await runFlow(flow, driver)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('environment')
  })
})

describe('launch_app — launch options', () => {
  const launchHandler = (client: TapflowClient) => captureTools(client).get('launch_app') as Handler

  it('passes arguments and env, with empty maps dropped', async () => {
    const client = fakeClient([])
    await launchHandler(client)({ sessionId: 's1', buildId: 5, arguments: { flag: true }, env: {} })
    expect(client.launchApp).toHaveBeenCalledWith('s1', 5, { arguments: { flag: true } })
    await launchHandler(client)({ sessionId: 's1', buildId: 5 })
    expect(client.launchApp).toHaveBeenLastCalledWith('s1', 5, undefined)
  })

  // #1047, PR 2: the relay's per-app defaults reach the app without the agent naming them, so the result does.
  it('reports the applied keys, defaults included', async () => {
    const client = fakeClient([])
    vi.mocked(client.launchApp).mockResolvedValue({ arguments: ['a'], env: ['LOG_LEVEL'] })
    const res = await launchHandler(client)({ sessionId: 's1', buildId: 5 })
    expect(JSON.parse((res.content as { text: string }[])[0]!.text)).toEqual({ launched: true, buildId: 5, applied: { arguments: ['a'], env: ['LOG_LEVEL'] } })
  })

  // The interface allows `void`, so a driver that dropped the value would compile and lose the run record's names.
  it('passes the applied keys through the run_flow driver', async () => {
    const client = fakeClient([])
    vi.mocked(client.launchApp).mockResolvedValue({ arguments: ['a'], env: [] })
    expect(await makeFlowDriver(client, 's1', 5).launchApp()).toEqual({ arguments: ['a'], env: [] })
  })

  it('refuses what the shared check refuses, before calling the relay', async () => {
    const client = fakeClient([])
    const res = await launchHandler(client)({ sessionId: 's1', buildId: 5, env: { DYLD_INSERT_LIBRARIES: 'x' } })
    expect(res.isError).toBe(true)
    expect((res.content as { text: string }[])[0]!.text).toMatch(/reserved/)
    expect(client.launchApp).not.toHaveBeenCalled()
  })
})

// D1: a button the device lacks is refused before anything is installed or pressed, as `flow run` refuses it.
describe('run_flow — a button the device lacks', () => {
  const runFlowHandler = (client: TapflowClient) => captureTools(client).get('run_flow') as Handler
  const text = (res: ToolResult) => (res.content[0] as { text: string }).text
  const onPlatform = (client: TapflowClient, platform: string) => {
    ;(client as unknown as { listDevices: () => Promise<unknown> }).listDevices = vi.fn(async () => [
      { platform: 'android', devices: [{ sessionId: 'other' }] },
      { platform, devices: [{ sessionId: 's1' }] },
    ])
    ;(client as unknown as { pressButton: () => Promise<void> }).pressButton = vi.fn(async () => {})
  }

  it('refuses back on iOS without installing, as a result the run would have given', async () => {
    const calls: string[] = []
    const client = fakeClient(calls)
    onPlatform(client, 'ios')
    const res = await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - pressButton: back\n', buildId: 5 })
    expect(res.isError).toBeFalsy()
    expect(JSON.parse(text(res))).toMatchObject({ status: 'failed', failureKind: 'environment', failureMessage: expect.stringMatching(/iOS has no "back" button/) })
    expect(calls).toEqual([])
    expect(client.installApp).not.toHaveBeenCalled()
  })

  it('presses it where the platform has it', async () => {
    const client = fakeClient([])
    onPlatform(client, 'android')
    const res = await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - pressButton: back\n' })
    expect(JSON.parse(text(res))).toMatchObject({ status: 'passed' })
    expect((client as unknown as { pressButton: ReturnType<typeof vi.fn> }).pressButton).toHaveBeenCalledWith('s1', 'back')
  })

  // What only the device knows: iOS's lock exists when the device's chrome declares a power button it can press.
  it('checks an iOS button that depends on the device against its chrome before the first step', async () => {
    const client = fakeClient([])
    onPlatform(client, 'ios')
    ;(client as unknown as Record<string, unknown>).chrome = vi.fn(async () => ({
      framePng: '', bezelWidth: 1, bezelHeight: 1, compositeWidth: 1, compositeHeight: 1,
      padding: { left: 0, right: 0, top: 0, bottom: 0 }, screenRect: { x: 0, y: 0, width: 1, height: 1 },
      screenCornerRadius: 0, logicalWidth: 1, logicalHeight: 1,
      buttons: [{ name: 'power', accessibilityTitle: 'Power', anchor: 'right', onTop: false, normalOffset: { x: 0, y: 0 }, rolloverOffset: { x: 0, y: 0 }, buttonW: 1, buttonH: 1, usagePage: 12, usage: 0 }],
    }))
    const res = await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - pressButton: lock\n' })
    expect(JSON.parse(text(res))).toMatchObject({ status: 'failed', failureKind: 'environment', failureMessage: expect.stringMatching(/this device has no "lock" button/) })
    expect((client as unknown as { pressButton: ReturnType<typeof vi.fn> }).pressButton).not.toHaveBeenCalled()
  })

  // #1126: the MCP driver makes `device-lacks` a DeviceLacksError over a plain error; the step still says why replace
  // cannot run, as the CLI does, rather than naming a key the flow never wrote.
  it('fails inputText with replace as select-all refused where the device cannot hold Ctrl+A', async () => {
    const client = fakeClient([])
    onPlatform(client, 'android')
    vi.mocked(client.pressKey).mockRejectedValue(new Error('Input was refused (device-lacks) — this device cannot press that key or combination'))
    const res = await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - inputText: { text: "x", replace: true }\n' })
    expect(JSON.parse(text(res))).toMatchObject({ status: 'failed', failureKind: 'environment', failureMessage: expect.stringMatching(/cannot select what a field holds/) })
    expect(client.typeText).not.toHaveBeenCalled()
  })

  // F8: the client's refusal is prose; the driver makes it flow-runner's class, so the engine types the digits as keys
  // under run_flow as it does under `tapflow run` (the design review found it did not).
  it('types digits as keys when the field refuses pasted text', async () => {
    const client = fakeClient([])
    onPlatform(client, 'ios')
    vi.mocked(client.typeText).mockRejectedValue(new Error('the focused field refuses pasted text, so nothing was typed (field-refused) — The focused field refuses pasted text'))
    const res = await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - inputText: "042"\n' })
    expect(JSON.parse(text(res))).toMatchObject({ status: 'passed' })
    expect(vi.mocked(client.pressKey).mock.calls.map((c) => c[1])).toEqual(['Digit0', 'Digit4', 'Digit2'])
  })

  it('runs unchecked when the listing does not name the session\'s platform', async () => {
    const client = fakeClient([])
    ;(client as unknown as { pressButton: () => Promise<void> }).pressButton = vi.fn(async () => {})
    const res = await runFlowHandler(client)({ sessionId: 's1', flow: 'steps:\n  - pressButton: back\n' })
    expect(JSON.parse(text(res))).toMatchObject({ status: 'passed' })
  })
})

// #1126: the device cannot press it (Android below 13), which is the environment's; a key name it does not know is not.
describe('makeFlowDriver — a key the device cannot press', () => {
  it('is the environment\'s, while a key refused as unsupported stays the product\'s', async () => {
    const client = fakeClient([])
    ;(client as unknown as Record<string, unknown>).pressKey = vi.fn(async (_s: string, code: string) => {
      throw new Error(code === 'KeyS' ? 'Input was refused (device-lacks) — no key combinations here' : 'Input was refused (unsupported) — unknown key')
    })
    const driver = makeFlowDriver(client, 's1', undefined)
    const lacks = await driver.pressKey('KeyS', ['ctrl']).catch((e: unknown) => e)
    expect(lacks).toBeInstanceOf(DeviceLacksError)
    expect(isEnvironmentStepFailure(lacks)).toBe(true)
    expect(isEnvironmentStepFailure(await driver.pressKey('KeyQx').catch((e: unknown) => e))).toBe(false)
  })
})

describe('makeFlowDriver — a pinch refused as unsupported', () => {
  it('is the environment\'s, while any other unsupported refusal stays the product\'s', async () => {
    const client = fakeClient([])
    const refused = (what: string) => async () => { throw new Error(`${what} was refused (unsupported) — not available on this path`) }
    ;(client as unknown as Record<string, unknown>).pinch = vi.fn(refused('Input'))
    ;(client as unknown as Record<string, unknown>).pressButton = vi.fn(refused('Input'))
    const driver = makeFlowDriver(client, 's1', undefined)
    expect(isEnvironmentStepFailure(await driver.pinch([[0.4, 0.5], [0.6, 0.5]], [[0.2, 0.5], [0.8, 0.5]], 100).catch((e: unknown) => e))).toBe(true)
    expect(isEnvironmentStepFailure(await driver.pressButton('x').catch((e: unknown) => e))).toBe(false)
  })
})

describe('tap — holdMs is a long press', () => {
  it('holds when asked and taps when not', async () => {
    const client = fakeClient([])
    ;(client as unknown as Record<string, unknown>).longPress = vi.fn(async () => {})
    const tap = captureTools(client).get('tap') as Handler
    await tap({ sessionId: 's1', x: 50, y: 100, screenshotWidth: 100, screenshotHeight: 200, holdMs: 1200 })
    expect((client as unknown as { longPress: ReturnType<typeof vi.fn> }).longPress).toHaveBeenCalledWith('s1', 0.5, 0.5, 1200)
    expect(client.tap).not.toHaveBeenCalled()
    await tap({ sessionId: 's1', x: 50, y: 100, screenshotWidth: 100, screenshotHeight: 200 })
    expect(client.tap).toHaveBeenCalledWith('s1', 0.5, 0.5)
  })
})

// The same rule as flow-runner's RelayDriver: a point is turned by the app's turn from the latest tree this run read.
describe('makeFlowDriver — points turned by the app\'s interface turn', () => {
  it('turns a tap by 270 after a tree said so, and not before', async () => {
    const client = fakeClient([])
    ;(client as unknown as Record<string, unknown>).queryUITreeWithTurn = vi.fn(async () => ({ elements: [], interfaceTurn: 270 }))
    const driver = makeFlowDriver(client, 's1', undefined)
    await driver.tap(0.25, 0.1)
    await driver.queryUITree()
    await driver.tap(0.25, 0.1)
    expect(vi.mocked(client.tap).mock.calls).toEqual([['s1', 0.25, 0.1], ['s1', 0.9, 0.25]])
  })

  // The runner answers 0 — no turn on the wire — when its two reads of the app disagree, most likely right after the
  // chrome said the device turned. On iOS that read is passed over; on Android the first read ends the wait.
  it('passes over a read with no turn on iOS after setOrientation, and stops at once on Android', async () => {
    const ios = fakeClient([])
    const reads = [undefined, 270, 270]
    Object.assign(ios, {
      setOrientation: vi.fn(async () => {}),
      chrome: vi.fn(async () => ({ framePng: '', buttons: [] })),
      queryUITreeWithTurn: vi.fn(async () => ({ elements: [], interfaceTurn: reads.shift() })),
    })
    const driver = makeFlowDriver(ios, 's1', undefined)
    await driver.setOrientation!('landscape', 1000)
    await driver.tap(0.25, 0.1)
    expect(ios.tap).toHaveBeenCalledWith('s1', 0.9, 0.25)

    const android = fakeClient([])
    const read = vi.fn(async () => ({ elements: [] }))
    Object.assign(android, {
      setOrientation: vi.fn(async () => {}),
      chrome: vi.fn(async () => ({ buttons: [], streamType: 'h264', bodyRotation: 90 })),
      queryUITreeWithTurn: read,
    })
    await makeFlowDriver(android, 's1', undefined).setOrientation!('landscape', 1000)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('drops the turn from before setOrientation when the settle never reads one', async () => {
    const client = fakeClient([])
    const reads: Array<() => { elements: never[]; interfaceTurn?: number }> = [
      () => ({ elements: [], interfaceTurn: 90 }), () => ({ elements: [] }), () => { throw new Error('tree read failed') },
    ]
    Object.assign(client, {
      setOrientation: vi.fn(async () => {}),
      chrome: vi.fn(async () => ({ framePng: '', buttons: [] })),
      queryUITreeWithTurn: vi.fn(async () => reads.shift()!()),
    })
    const driver = makeFlowDriver(client, 's1', undefined)
    await driver.queryUITree()
    await driver.setOrientation!('portrait', 1000)
    await driver.tap(0.25, 0.1)
    expect(client.tap).toHaveBeenCalledWith('s1', 0.25, 0.1)
  })

  it('does not carry a turn from one driver to the next', async () => {
    const client = fakeClient([])
    ;(client as unknown as Record<string, unknown>).queryUITreeWithTurn = vi.fn(async () => ({ elements: [], interfaceTurn: 90 }))
    await makeFlowDriver(client, 's1', undefined).queryUITree()
    await makeFlowDriver(client, 's1', undefined).tap(0.25, 0.1)
    expect(client.tap).toHaveBeenCalledWith('s1', 0.25, 0.1)
  })
})

describe('set_network', () => {
  const clock = () => { let now = 0; return { now: () => now, sleep: async (ms: number) => { now += ms } } }
  const tools = (c: TapflowClient) => captureTools(c, { engineClock: clock() })
  const text = (r: ToolResult) => (r.content[0] as { text: string }).text
  const sent = (c: TapflowClient) => vi.mocked(c.setNetwork).mock.calls.map(([, offline]) => offline)

  it('leaves the device where it was put', async () => {
    const c = fakeClient([])
    const res = await tools(c).get('set_network')!({ sessionId: 's1', offline: true })
    expect(JSON.parse(text(res))).toEqual({ offline: true })
    expect(sent(c)).toEqual([true])
  })

  it('takes a device whose app is yet to start for offline, and says to launch it', async () => {
    const c = fakeClient([])
    vi.mocked(c.setNetwork).mockResolvedValue({ offline: true, available: false, reason: 'awaiting-app' })
    const res = await tools(c).get('set_network')!({ sessionId: 's1', offline: true })
    expect(res.isError).toBeFalsy()
    expect(JSON.parse(text(res))).toMatchObject({ offline: true, note: expect.stringContaining('launch_app') })
  })

  it('brings back a device it could only take halfway, unless it was offline before', async () => {
    for (const was of [false, true]) {
      const c = fakeClient([])
      vi.mocked(c.isOffline).mockReturnValue(was)
      vi.mocked(c.setNetwork).mockImplementation(async (_s, offline) => (offline ? { offline: true, available: false, reason: 'hooks-not-installed' } : { offline: false, available: true }))
      const res = await tools(c).get('set_network')!({ sessionId: 's1', offline: true })
      expect(res.isError).toBe(true)
      expect(text(res)).toContain('did not reach the app')
      expect(sent(c)).toEqual(was ? [true] : [true, false])
    }
  })

  it('makes a device found offline its own once it brought it online, and a flow does not', async () => {
    const c = fakeClient([])
    const t = tools(c)
    await t.get('run_flow')!({ sessionId: 's1', flow: 'steps:\n  - setNetwork: online\n' })
    await t.get('set_network')!({ sessionId: 's1', offline: true })
    expect(c.forgetFoundOffline).not.toHaveBeenCalled()
    await t.get('set_network')!({ sessionId: 's1', offline: false })
    expect(c.forgetFoundOffline).toHaveBeenCalledWith('s1')
  })

  it('has launch_app ask again on a device found offline that it took offline itself', async () => {
    const c = fakeClient([])
    vi.mocked(c.isOffline).mockReturnValue(true)
    const t = tools(c)
    await t.get('launch_app')!({ sessionId: 's1', buildId: 1 })
    expect(sent(c)).toEqual([])
    await t.get('set_network')!({ sessionId: 's1', offline: true })
    await t.get('launch_app')!({ sessionId: 's1', buildId: 1 })
    expect(sent(c)).toEqual([true, true])
  }, 15_000)

  it('says the device may be offline when no answer came', async () => {
    const c = fakeClient([])
    vi.mocked(c.tookItOffline).mockReturnValue(true)
    vi.mocked(c.setNetwork).mockRejectedValue(new EnvironmentStepError('the device did not answer within 25s'))
    const res = await tools(c).get('set_network')!({ sessionId: 's1', offline: true })
    expect(res.isError).toBe(true)
    expect(text(res)).toContain('did not answer within 25s. The device may be offline')
  })

  it('makes an offline a flow left behind the agent\'s own, which the next flow puts back', async () => {
    const c = fakeClient([])
    vi.mocked(c.setNetwork).mockImplementation(async (_s, offline) => (offline ? { offline: true, available: true } : { offline: true, available: false, reason: 'filter-unavailable' }))
    const t = tools(c)
    await t.get('run_flow')!({ sessionId: 's1', flow: 'steps:\n  - setNetwork: offline\n' })
    vi.mocked(c.isOffline).mockReturnValue(true)
    await t.get('set_network')!({ sessionId: 's1', offline: true })
    vi.mocked(c.setNetwork).mockReset().mockImplementation(async (_s, offline) => ({ offline, available: true }))
    await t.get('run_flow')!({ sessionId: 's1', flow: 'steps:\n  - setNetwork: online\n' })
    expect(sent(c)).toEqual([false, true])
  })
})
