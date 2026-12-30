import { describe, it, expect, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { BrowserToRelay, CaptureObservation, CapturePhase, NetworkStatePayload, UIElement } from '@tapflowio/protocol'
import { registerTools } from '../tools.js'
import type { TapflowClient } from '../client.js'
import { AgentCaptureRecorder, KEEP_AFTER_RELEASE_MS } from '../capture.js'
import type { LastAction } from '@tapflowio/flow-runner'

// MCP Flow Capture (L6a): the agent's actions recorded by this server, judged with capture_flow, verified from a reset.
type ToolResult = { content: Array<{ type: string; text?: string }>; isError?: boolean }
type Handler = (args: Record<string, unknown>, extra?: unknown) => Promise<ToolResult>

const LOGIN: UIElement = { role: 'button', label: 'Log in', identifier: 'login', enabled: true, frame: { x: 0.1, y: 0.8, width: 0.3, height: 0.05 } }
const FORMS: UIElement = { role: 'button', label: 'Forms', identifier: 'forms', enabled: true, frame: { x: 0.5, y: 0.8, width: 0.3, height: 0.05 } }
const WELCOME: UIElement = { role: 'text', label: 'Welcome back', enabled: true, frame: { x: 0.1, y: 0.3, width: 0.8, height: 0.05 } }
const field = (over: Partial<UIElement>): UIElement =>
  ({ role: 'input', label: 'Field', identifier: 'field', enabled: true, focused: true, frame: { x: 0.1, y: 0.4, width: 0.8, height: 0.05 }, ...over })

// `launchScreenWaitMs` 0 unless a test looks at launch_app's wait: the fake screen holds still, and settling takes a real second.
function harness(opts: { observe?: () => Promise<boolean>; platform?: string; launchScreenWaitMs?: number; pointReachMs?: number; progressHeartbeat?: (tick: () => void) => () => void } = {}) {
  const sends = new Set<(m: BrowserToRelay) => void>()
  const observations = new Set<(m: CaptureObservation) => void>()
  const networks = new Set<(sessionId: string, state: NetworkStatePayload) => void>()
  let n = 0
  const touchIds: string[] = []
  let screen: UIElement[] = [LOGIN, FORMS]
  const touchEnd = (sessionId: string) => {
    const requestId = `t${++n}`
    touchIds.push(requestId)
    for (const l of sends) l({ type: 'input:touch:end', sessionId, requestId, payload: { x: 0, y: 0 } })
  }
  const client = {
    onSend: (l: (m: BrowserToRelay) => void) => { sends.add(l); return () => sends.delete(l) },
    onObservation: (l: (m: CaptureObservation) => void) => { observations.add(l); return () => observations.delete(l) },
    onNetworkState: (l: (sessionId: string, state: NetworkStatePayload) => void) => { networks.add(l); return () => networks.delete(l) },
    connectDevice: vi.fn(async () => ({ watchUrl: 'http://relay/watch' })),
    disconnectDevice: vi.fn(),
    bootDevice: vi.fn(async (_s: string, _d: string) => {}),
    holds: vi.fn((_s: string) => true),
    notHeld: vi.fn((s: string) => new Error(`not held: ${s}`)),
    observe: vi.fn(opts.observe ?? (async () => true)),
    listDevices: vi.fn(async () => [{ platform: opts.platform ?? 'ios', devices: [{ sessionId: 's1', name: 'iPhone A' }, { sessionId: 's2', name: 'iPhone B' }] }]),
    queryUITreeWithTurn: vi.fn(async () => ({ elements: screen })),
    queryUITree: vi.fn(async () => screen),
    reach: vi.fn(async (_s: string, targets: unknown[]) => targets.map(() => ({ state: 'unknown', reason: 'test' }))),
    tap: vi.fn(async (s: string) => { touchEnd(s) }),
    longPress: vi.fn(async (s: string) => { touchEnd(s) }),
    swipe: vi.fn(async (s: string) => { touchEnd(s) }),
    typeText: vi.fn(async (_s: string, _text: string) => {}),
    pressKey: vi.fn(async () => {}),
    pressButton: vi.fn(async () => {}),
    launchApp: vi.fn(async () => undefined),
    installApp: vi.fn(async () => {}),
    clearState: vi.fn(async () => {}),
    lookupBuild: vi.fn(async () => ({ kind: 'found', bundleId: 'com.app', platform: 'ios' })),
    chrome: vi.fn(async () => null),
    runReset: vi.fn(async () => ({ done: ['app-reinstall'], failed: [] })),
    screenshot: vi.fn(async () => Buffer.from('png')),
    reconnectIfClosed: vi.fn(async () => {}),
    releasedByReconnect: vi.fn((_s: string): string | undefined => undefined),
    releasedError: vi.fn(() => undefined),
    lastAction: vi.fn((_s: string): LastAction | undefined => undefined),
    leaveCount: vi.fn((_s: string) => 0),
    isOffline: vi.fn((_s: string): boolean | undefined => undefined),
    networkLost: vi.fn((_s: string) => 0),
    tookItOffline: vi.fn((_s: string) => false),
    networkState: vi.fn((_s: string): NetworkStatePayload | undefined => undefined),
    forgetFoundOffline: vi.fn(),
    setNetwork: vi.fn(async (_s: string, offline: boolean) => ({ offline, available: true as const })),
    noteRun: vi.fn((_s: string, _l: LastAction, _leaves: number) => {}),
    activity: vi.fn(),
    capturePhase: vi.fn(),
  }
  const handlers = new Map<string, Handler>()
  const server = { registerTool: (name: string, _config: unknown, handler: Handler) => { handlers.set(name, handler) } }
  // Every Verify watches each touch twice, as Manual's does: a settled read and a confirming one 1.5 s later. On a clock
  // whose sleep returns at once, so no test waits for them in real time.
  let now = 0
  const engineClock = { now: () => now, sleep: async (ms: number) => { now += ms } }
  registerTools(server as unknown as McpServer, client as unknown as TapflowClient, { launchScreenWaitMs: opts.launchScreenWaitMs ?? 0, engineClock, ...(opts.pointReachMs !== undefined ? { pointReachMs: opts.pointReachMs } : {}), ...(opts.progressHeartbeat ? { progressHeartbeat: opts.progressHeartbeat } : {}) })
  const call = (name: string, args: Record<string, unknown> = {}, extra?: unknown) => handlers.get(name)!(args, extra)
  const json = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await call(name, args)
    return { res, body: JSON.parse(res.content[0]!.text!) as Record<string, unknown> }
  }
  return {
    client, call, json, touchIds,
    show: (elements: UIElement[]) => { screen = elements },
    hearNetwork: (state: NetworkStatePayload, sessionId = 's1') => { for (const l of networks) l(sessionId, state) },
    observe: (msg: Omit<CaptureObservation, 'type' | 'sessionId'>, sessionId = 's1') => {
      for (const l of observations) l({ type: 'capture:observation', sessionId, ...msg })
    },
  }
}

type Listed = { steps: Array<{ n: number; step: Record<string, unknown>; origin: string; fragile?: string; expect?: Array<{ candidate: number; selector: Record<string, unknown> }> }>; notes?: string[] }

describe('MCP Flow Capture', () => {
  // launch_app now reads the screen until it holds still (v0.35.0 E2E). Those reads are the tool's own, like a tap's wait.
  it('records a launch once, whatever launch_app read while waiting for the screen', async () => {
    const h = harness({ launchScreenWaitMs: 5_000 })
    await h.json('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    expect(h.client.queryUITree.mock.calls.length).toBeGreaterThanOrEqual(2)
    // An action after it, reading no tree itself, closes the launch's window: a read the capture took in it would make the
    // launch expectable, so its `expect` is what shows whether the wait's reads were recorded (review).
    await h.call('press_button', { sessionId: 's1', button: 'home' })
    const { body: list } = await h.json('list_captured_steps')
    const steps = (list as unknown as Listed).steps
    expect(steps.map((s) => [s.n, s.step.type, s.origin])).toEqual([[1, 'launchApp', 'agent'], [2, 'pressButton', 'agent']])
    expect(steps[0]!.expect).toBeUndefined()
  }, 10_000)

  it('records element taps as the agent named them, and returns the flow once it replays from a reset', async () => {
    const h = harness()
    // The app: Log in leads to Welcome, and a reset brings Log in back.
    const tap = h.client.tap.getMockImplementation()!
    h.client.tap.mockImplementation(async (s: string) => { await tap(s); h.show([WELCOME, FORMS]) })
    h.client.runReset.mockImplementation(async () => { h.show([LOGIN, FORMS]); return { done: ['app-reinstall'], failed: [] } })
    const { body: opened } = await h.json('connect_device', { sessionId: 's1', capture: true })
    expect(opened.capture).toMatchObject({ open: true, observing: true })
    expect(h.client.observe).toHaveBeenCalledWith('s1', true)
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('query_ui_tree', { sessionId: 's1' })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    // A read in the same millisecond as the tap is not after it; a device takes longer than that.
    await new Promise((r) => setTimeout(r, 2))
    await h.call('query_ui_tree', { sessionId: 's1' })

    const { body: list } = await h.json('list_captured_steps')
    const steps = (list as unknown as Listed).steps
    expect(steps.map((s) => [s.n, s.step, s.origin])).toEqual([
      [1, { type: 'launchApp' }, 'agent'],
      // The wait the tool added to find the element is not written.
      [2, { type: 'tapOn', selector: { id: 'login' } }, 'agent'],
    ])
    const welcome = steps[1]!.expect!.find((c) => c.selector['label'] === 'Welcome back')!

    const { res, body } = await h.json('capture_flow', { sessionId: 's1', name: 'login', expect: [{ step: 2, candidate: welcome.candidate }] })
    expect(res.isError).toBeFalsy()
    expect(body).toMatchObject({ verified: true, attempt: 1 })
    expect(h.client.runReset).toHaveBeenCalledWith('s1', ['com.app'])
    expect(body['yaml']).toContain('appId: com.app')
    expect(body['yaml']).toContain('assertVisible')

    // The Verify's own taps are not the agent's: the list is what it was (test 18).
    const { body: again } = await h.json('list_captured_steps')
    expect((again as unknown as Listed).steps).toEqual(steps)
  })

  it('names a tap by coordinates by what the touch was seen to hit, carried in the app\'s space', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('query_ui_tree', { sessionId: 's1' })
    await h.call('tap', { sessionId: 's1', x: 65, y: 164, screenshotWidth: 100, screenshotHeight: 200 })
    h.observe({ requestId: h.touchIds.at(-1)!, touched: { point: { x: 0.65, y: 0.82 }, moving: false, element: { identifier: 'forms', traits: 1 } } })
    await h.call('tap', { sessionId: 's1', x: 90, y: 10, screenshotWidth: 100, screenshotHeight: 200 })
    const steps = ((await h.json('list_captured_steps')).body as unknown as Listed).steps
    expect(steps.map((s) => [s.step, s.origin])).toEqual([
      [{ type: 'tapOn', selector: { id: 'forms' } }, 'observed'],
      [{ type: 'tapPoint', at: [0.9, 0.05] }, 'coordinate'],
    ])
  })

  // #1485: an iOS picker drawn over the tab bar, listed as one element with no rows. The frames alone put the tab
  // button under a touch on a row; the device says it is covered.
  describe('a point tap over an iOS picker', () => {
    const TAB: UIElement = { role: 'button', label: 'Forms', enabled: true, frame: { x: 0.43, y: 0.911, width: 0.14, height: 0.048 } }
    const PICKER: UIElement = { role: 'other', label: '', identifier: 'Dropdown picker', enabled: true, frame: { x: 0, y: 0.754, width: 1, height: 0.246 } }
    const ROW = { sessionId: 's1', x: 50, y: 184, screenshotWidth: 100, screenshotHeight: 200 }
    const tapOnRow = async (h: ReturnType<typeof harness>) => {
      h.show([TAB, PICKER])
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('query_ui_tree', { sessionId: 's1' })
      await new Promise((r) => setTimeout(r, 2))
      await h.call('tap', ROW)
      return ((await h.json('list_captured_steps')).body as unknown as Listed).steps.map((s) => [s.step, s.origin, s.fragile ?? null])
    }

    it('asks the device about the element under the point before tapping, and keeps the point it says is covered', async () => {
      const h = harness()
      h.client.reach.mockImplementation(async () => [{ state: 'occluded', by: 'Dropdown picker' }] as never)
      expect(await tapOnRow(h)).toEqual([[{ type: 'tapPoint', at: [0.5, 0.92] }, 'coordinate', 'not-centre']])
      expect(h.client.reach).toHaveBeenCalledTimes(1)
      expect(h.client.reach.mock.calls[0]![1]).toEqual([expect.objectContaining({ label: 'Forms' })])
      // Asked of the screen the touch acts on: before it lands.
      expect(h.client.reach.mock.invocationCallOrder[0]!).toBeLessThan(h.client.tap.mock.invocationCallOrder[0]!)
    })

    it('names the element by the tree when the device cannot judge, fails, or does not answer in time, and taps anyway', async () => {
      const unknown = harness()
      expect(await tapOnRow(unknown)).toEqual([[{ type: 'tapOn', selector: { text: 'Forms' } }, 'tree', null]])
      const failing = harness()
      failing.client.reach.mockRejectedValueOnce(new Error('relay unreachable'))
      expect(await tapOnRow(failing)).toEqual([[{ type: 'tapOn', selector: { text: 'Forms' } }, 'tree', null]])
      expect(failing.client.tap).toHaveBeenCalledTimes(1)
      const silent = harness({ pointReachMs: 5 })
      silent.client.reach.mockImplementationOnce((_s: string, _t: unknown[], signal?: AbortSignal) =>
        new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted')))))
      expect(await tapOnRow(silent)).toEqual([[{ type: 'tapOn', selector: { text: 'Forms' } }, 'tree', null]])
      expect(silent.client.tap).toHaveBeenCalledTimes(1)
    })

    it('asks nothing outside a capture, or when no tree was read since the last action', async () => {
      const plain = harness()
      plain.show([TAB, PICKER])
      await plain.call('query_ui_tree', { sessionId: 's1' })
      await plain.call('tap', ROW)
      expect(plain.client.tap).toHaveBeenCalledTimes(1)
      expect(plain.client.reach).not.toHaveBeenCalled()
      const stale = harness()
      stale.client.reach.mockImplementation(async () => [{ state: 'occluded' }] as never)
      await tapOnRow(stale)
      expect(stale.client.reach).toHaveBeenCalledTimes(1)
      // No read between the two taps: the answer would be dropped, so it is not asked.
      await stale.call('tap', ROW)
      expect(stale.client.reach).toHaveBeenCalledTimes(1)
      expect(stale.client.tap).toHaveBeenCalledTimes(2)
    })
  })

  // A capture's Verify starts from the reset a CI run gets; the agent's walk started from whatever the device held, so on
  // iOS a granted permission or a keychain sign-in it walked past was missing from the flow (#1095 migration trial).
  describe('opening a capture on a reset device', () => {
    const OPEN = { sessionId: 's1', capture: true, reset: true, buildId: 7 }

    it('resets the build\'s app as Verify does, then opens and arms the capture', async () => {
      const h = harness()
      const { res, body } = await h.json('connect_device', OPEN)
      expect(res.isError).toBeFalsy()
      expect(body['capture']).toMatchObject({ open: true, reset: { done: ['app-reinstall', 'app-install'] } })
      expect(h.client.lookupBuild).toHaveBeenCalledWith(7)
      expect(h.client.runReset).toHaveBeenCalledWith('s1', ['com.app'])
      // Then the build is installed, as flow run does after its reset: the reset alone reinstalls only an app the device
      // already has, so on one that never had it launch_app failed (v0.36 migration check).
      expect(h.client.installApp).toHaveBeenCalledWith('s1', 7)
      // The build is looked up first, and the capture is armed only on the reset device.
      const order = (m: { mock: { invocationCallOrder: number[] } }) => m.mock.invocationCallOrder[0]!
      expect(order(h.client.lookupBuild)).toBeLessThan(order(h.client.runReset))
      expect(order(h.client.runReset)).toBeLessThan(order(h.client.installApp))
      expect(order(h.client.installApp)).toBeLessThan(order(h.client.observe))
      expect(h.client.activity).toHaveBeenCalledWith('s1', 'Capture: reset the device')
      expect((await h.call('list_captured_steps')).isError).toBeFalsy()
    })

    it('refuses reset or buildId out of their pair, and resets nothing', async () => {
      const h = harness()
      for (const args of [{ sessionId: 's1', capture: true, reset: true }, { sessionId: 's1', capture: true, buildId: 7 },
        { sessionId: 's1', reset: true, buildId: 7 }, { sessionId: 's1', capture: false, reset: true, buildId: 7 }]) {
        expect((await h.call('connect_device', args)).isError).toBe(true)
      }
      expect(h.client.runReset).not.toHaveBeenCalled()
      // Refused before joining the device: nothing was done on it.
      expect(h.client.connectDevice).not.toHaveBeenCalled()
      // reset: false is no reset, not a refusal.
      expect((await h.call('connect_device', { sessionId: 's1', capture: true, reset: false })).isError).toBeFalsy()
      expect(h.client.runReset).not.toHaveBeenCalled()
      // The same harness resets for the pair: the refusals above are not a reset that never runs.
      expect((await h.call('connect_device', OPEN)).isError).toBeFalsy()
      expect(h.client.runReset).toHaveBeenCalledTimes(1)
    })

    it('refuses a build it cannot reset, and an agent that cannot reset as a run does', async () => {
      const h = harness()
      h.client.lookupBuild.mockResolvedValueOnce({ kind: 'not-found' } as never)
      expect((await h.call('connect_device', OPEN)).content[0]!.text).toContain('build not found')
      expect(h.client.runReset).not.toHaveBeenCalled()
      h.client.runReset.mockResolvedValueOnce(undefined as never)
      const old = await h.call('connect_device', OPEN)
      expect(old.isError).toBe(true)
      expect(old.content[0]!.text).toContain('cannot reset it as a run does')
      expect((await h.call('list_captured_steps')).isError).toBe(true)
    })

    it('keeps the capture already open, armed, when the reset fails or throws', async () => {
      const h = harness()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
      const listed = async () => ((await h.json('list_captured_steps')).body as unknown as Listed).steps.length
      expect(await listed()).toBe(1)
      h.client.runReset.mockResolvedValueOnce({ done: [], failed: ['keychain'] } as never)
      expect((await h.call('connect_device', OPEN)).content[0]!.text).toContain('failed for keychain')
      h.client.runReset.mockRejectedValueOnce(new Error('agent gone'))
      expect((await h.call('connect_device', OPEN)).content[0]!.text).toContain('agent gone')
      // A shut-down device answers only "No booted device": the next step is named (v0.36 migration trial, 12-20).
      h.client.runReset.mockRejectedValueOnce(new Error('No booted device'))
      expect((await h.call('connect_device', OPEN)).content[0]!.text).toMatch(/No booted device.*boot_device first/)
      expect(await listed()).toBe(1)
      expect(h.client.observe).not.toHaveBeenCalledWith('s1', false)
      // A reset that goes through then drops it, as any new capture does.
      expect((await h.call('connect_device', OPEN)).isError).toBeFalsy()
      expect(await listed()).toBe(0)
    })

    // The reset is held until the recorder is published, not just until the reset answers (CodeRabbit, #1490).
    it('refuses another opening while the reset-open is still publishing its capture', async () => {
      const h = harness()
      let armed: (v: boolean) => void = () => {}
      h.client.observe.mockImplementationOnce(() => new Promise<boolean>((r) => { armed = r }))
      const opening = h.call('connect_device', OPEN)
      await new Promise((r) => setTimeout(r, 5))
      expect(h.client.runReset).toHaveBeenCalledTimes(1)
      expect((await h.call('connect_device', OPEN)).content[0]!.text).toContain('being reset')
      expect((await h.call('connect_device', { sessionId: 's1', capture: true })).content[0]!.text).toContain('being reset')
      armed(true)
      expect((await opening).isError).toBeFalsy()
      expect(h.client.runReset).toHaveBeenCalledTimes(1)
      // Released once published: the next reset-open goes.
      expect((await h.call('connect_device', OPEN)).isError).toBeFalsy()
      expect(h.client.runReset).toHaveBeenCalledTimes(2)
    })

    it('does not publish an opening without reset over a reset that began while it was arming', async () => {
      const h = harness()
      let armed: (v: boolean) => void = () => {}
      h.client.observe.mockImplementationOnce(() => new Promise<boolean>((r) => { armed = r }))
      const plain = h.call('connect_device', { sessionId: 's1', capture: true })
      await new Promise((r) => setTimeout(r, 5))
      let finish: (r: { done: string[]; failed: string[] }) => void = () => {}
      h.client.runReset.mockImplementationOnce(() => new Promise((r) => { finish = r as typeof finish }) as never)
      const opening = h.call('connect_device', OPEN)
      await new Promise((r) => setTimeout(r, 5))
      armed(true)
      expect((await plain).content[0]!.text).toContain('being reset')
      finish({ done: ['app-reinstall'], failed: [] })
      expect((await opening).isError).toBeFalsy()
      expect((await h.call('list_captured_steps')).isError).toBeFalsy()
    })

    // CodeRabbit on #1490: a refused opening must not cost the capture already open, nor leave its own device armed.
    it('keeps the capture already open when an opening is refused after arming, and disarms what it armed', async () => {
      const h = harness()
      await h.call('connect_device', { sessionId: 's2', capture: true })
      await h.call('tap', { sessionId: 's2', element: { id: 'login' } })
      let armed: (v: boolean) => void = () => {}
      h.client.observe.mockImplementationOnce(() => new Promise<boolean>((r) => { armed = r }))
      const plain = h.call('connect_device', { sessionId: 's1', capture: true })
      await new Promise((r) => setTimeout(r, 5))
      let looked: (v: never) => void = () => {}
      h.client.lookupBuild.mockImplementationOnce(() => new Promise((r) => { looked = r as typeof looked }))
      const resetting = h.call('connect_device', { sessionId: 's2', capture: true, reset: true, buildId: 7 })
      await new Promise((r) => setTimeout(r, 5))
      armed(true)
      expect((await plain).content[0]!.text).toContain('being reset')
      looked({ kind: 'not-found' } as never)
      expect((await resetting).isError).toBe(true)
      // The capture on s2 is still there, with its step, and still armed; s1 was disarmed again.
      expect(((await h.json('list_captured_steps')).body as unknown as Listed).steps).toHaveLength(1)
      expect(h.client.observe).not.toHaveBeenCalledWith('s2', false)
      expect(h.client.observe).toHaveBeenCalledWith('s1', false)
    })

    it('keeps a newer call\'s reservation when an older one finishes after publishing', async () => {
      const h = harness()
      let read: (v: null) => void = () => {}
      h.client.chrome.mockImplementationOnce(() => new Promise((r) => { read = r as typeof read }) as never)
      const first = h.call('connect_device', OPEN)
      await new Promise((r) => setTimeout(r, 5))
      let finish: (r: { done: string[]; failed: string[] }) => void = () => {}
      h.client.runReset.mockImplementationOnce(() => new Promise((r) => { finish = r as typeof finish }) as never)
      const second = h.call('connect_device', OPEN)
      await new Promise((r) => setTimeout(r, 5))
      read(null)
      expect((await first).isError).toBeFalsy()
      // The second call still holds the device: a Verify, another reset and a boot wait for it.
      expect((await h.call('capture_flow', { sessionId: 's1', name: 'x' })).content[0]!.text).toContain('being reset')
      expect((await h.call('boot_device', { sessionId: 's1', deviceId: 'dev-1' })).content[0]!.text).toContain('being reset')
      expect(h.client.bootDevice).not.toHaveBeenCalled()
      finish({ done: ['app-reinstall'], failed: [] })
      expect((await second).isError).toBeFalsy()
      // Released once the second call published: a boot goes through.
      expect((await h.call('boot_device', { sessionId: 's1', deviceId: 'dev-1' })).isError).toBeFalsy()
    })

    // CodeRabbit on #1490: after publishing, an opening awaits turning off the capture it replaced on another device. A
    // newer opening published meanwhile must not get this device's viewport. (The chrome read itself is safe: the
    // assignment's target is taken before its await.)
    it('gives each capture its own device\'s viewport when two openings overlap', async () => {
      const h = harness()
      h.client.chrome.mockImplementation(((sid: string) => Promise.resolve(sid === 's1'
        ? { screenWidth: 100, screenHeight: 200 } : { screenWidth: 300, screenHeight: 600 })) as never)
      await h.call('connect_device', { sessionId: 's2', capture: true })
      let disarmed: (v: boolean) => void = () => {}
      h.client.observe.mockImplementation((async (sid: string, on: boolean) => {
        if (sid === 's2' && !on) return new Promise<boolean>((r) => { disarmed = r })
        return true
      }) as never)
      // A opens on s1, publishes, and waits while turning off s2's capture.
      const a = h.call('connect_device', { sessionId: 's1', capture: true })
      await new Promise((r) => setTimeout(r, 5))
      // B opens on s2 meanwhile, and publishes with s2's viewport.
      expect((await h.call('connect_device', { sessionId: 's2', capture: true })).isError).toBeFalsy()
      disarmed(true)
      expect((await a).isError).toBeFalsy()
      // The capture on s2 is current; a flow with a point is written for s2's screen, not s1's.
      await h.call('launch_app', { sessionId: 's2', buildId: 7 })
      await new Promise((r) => setTimeout(r, 2))
      await h.call('query_ui_tree', { sessionId: 's2' })
      await new Promise((r) => setTimeout(r, 2))
      await h.call('tap', { sessionId: 's2', x: 90, y: 10, screenshotWidth: 100, screenshotHeight: 200 })
      const { body } = await h.json('capture_flow', { sessionId: 's2', name: 'p' })
      expect(String(body['yaml'])).toMatch(/width: 300/)
    })

    // CodeRabbit on #1490: the capture an opening replaces is the one current when it publishes, not when it started.
    it('turns off observation on the device whose capture it actually replaces', async () => {
      const h = harness()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      let armed: (v: boolean) => void = () => {}
      h.client.observe.mockImplementationOnce((() => new Promise<boolean>((r) => { armed = r })) as never)
      const a = h.call('connect_device', { sessionId: 's2', capture: true })
      await new Promise((r) => setTimeout(r, 5))
      // B opens on s3 meanwhile, replacing s1's capture and disarming s1.
      expect((await h.call('connect_device', { sessionId: 's3', capture: true })).isError).toBeFalsy()
      armed(true)
      expect((await a).isError).toBeFalsy()
      // A replaced s3's capture, so s3 is the device turned off now, not s1 a second time.
      expect(h.client.observe).toHaveBeenCalledWith('s3', false)
      expect((h.client.observe.mock.calls as unknown as [string, boolean][]).filter(([sid, on]) => sid === 's1' && !on)).toHaveLength(1)
    })

    // CodeRabbit on #1490: an opening overtaken while it armed its device must not publish a recorder that says the device
    // observes when the overtaker turned it off.
    it('arms its device again when another opening turned it off meanwhile', async () => {
      const h = harness()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      let armed: (v: boolean) => void = () => {}
      h.client.observe.mockImplementationOnce((() => new Promise<boolean>((r) => { armed = r })) as never)
      // A opens again on s1 and waits while arming it.
      const a = h.call('connect_device', { sessionId: 's1', capture: true })
      await new Promise((r) => setTimeout(r, 5))
      // B opens on s2, replacing s1's capture, and turns s1 off.
      expect((await h.call('connect_device', { sessionId: 's2', capture: true })).isError).toBeFalsy()
      armed(true)
      expect((await a).isError).toBeFalsy()
      // A's capture on s1 is current, so s1's last word is on.
      const s1 = (h.client.observe.mock.calls as unknown as [string, boolean][]).filter(([sid]) => sid === 's1')
      expect(s1.at(-1)).toEqual(['s1', true])
    })

    it('opens nothing, and keeps the capture already open, when installing the build after the reset fails', async () => {
      const h = harness()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
      h.client.installApp.mockRejectedValueOnce(new Error('build not found on the relay'))
      const res = await h.call('connect_device', OPEN)
      expect(res.isError).toBe(true)
      expect(res.content[0]!.text).toContain('installing build 7 failed')
      expect(((await h.json('list_captured_steps')).body as unknown as Listed).steps).toHaveLength(1)
    })

    it('refuses a Verify, and another reset, while a reset for a capture runs', async () => {
      const h = harness()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
      let finish: (r: { done: string[]; failed: string[] }) => void = () => {}
      h.client.runReset.mockImplementationOnce(() => new Promise((r) => { finish = r as typeof finish }) as never)
      const opening = h.call('connect_device', OPEN)
      await new Promise((r) => setTimeout(r, 0))
      expect((await h.call('capture_flow', { sessionId: 's1', name: 'x' })).content[0]!.text).toContain('being reset')
      expect((await h.call('connect_device', OPEN)).content[0]!.text).toContain('being reset')
      finish({ done: ['app-reinstall'], failed: [] })
      expect((await opening).isError).toBeFalsy()
      expect(h.client.runReset).toHaveBeenCalledTimes(1)
    })
  })

  // L6a E2E: a real agent was offered a dozen expectations per step, all but one on screen before the step.
  it('offers only expectations the step brought, by their own numbers, and counts the rest', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    // Reads a millisecond apart from the actions around them, as a device's are: one in the same one is neither side.
    await new Promise((r) => setTimeout(r, 2))
    await h.call('query_ui_tree', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 2))
    const tap = h.client.tap.getMockImplementation()!
    // The new element last, so a list numbered after the filter would give it another number than capture_flow reads.
    h.client.tap.mockImplementationOnce(async (sid: string) => { await tap(sid); h.show([LOGIN, FORMS, WELCOME]) })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    await new Promise((r) => setTimeout(r, 2))
    await h.call('query_ui_tree', { sessionId: 's1' })
    const step = ((await h.json('list_captured_steps')).body as unknown as { steps: Array<{ expect?: Array<{ candidate: number; selector: { label?: string } }>; alreadyShown?: number }> }).steps[1]!
    expect(step.expect!.map((c) => [c.candidate, c.selector.label])).toEqual([[2, 'Welcome back']])
    expect(step.alreadyShown).toBe(2)
    const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'l', expect: [{ step: 2, candidate: step.expect![0]!.candidate }] })
    expect(String(body['yaml'])).toContain('Welcome back')
  })

  it('offers every expectation, warned, when a step brought nothing new', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    // Reads a millisecond apart from the actions around them, as a device's are: one in the same one is neither side.
    await new Promise((r) => setTimeout(r, 2))
    await h.call('query_ui_tree', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 2))
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    await new Promise((r) => setTimeout(r, 2))
    await h.call('query_ui_tree', { sessionId: 's1' })
    const step = ((await h.json('list_captured_steps')).body as unknown as { steps: Array<{ expect?: Array<{ warnings?: string[] }>; alreadyShown?: number }> }).steps[1]!
    expect(step.expect!.length).toBe(2)
    expect(step.expect!.every((c) => c.warnings?.includes('before'))).toBe(true)
    expect(step.alreadyShown).toBeUndefined()
  })

  // CodeRabbit on #1258: an edited flow that types is replayed with run_flow, which refuses to type while a capture is
  // open, so the agent needs a way to end one; omitting `capture` still keeps it.
  it('turns observation off on the device a new capture on another device replaces', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('connect_device', { sessionId: 's2', capture: true })
    // s1 is turned off once the capture on s2 is published, so a refused opening would have left s1's capture armed.
    expect(h.client.observe.mock.calls).toEqual([['s1', true], ['s2', true], ['s1', false]])
    // Opened again on the same device, it stays armed.
    await h.call('connect_device', { sessionId: 's2', capture: true })
    expect(h.client.observe.mock.calls.at(-1)).toEqual(['s2', true])
    expect(h.client.observe).toHaveBeenCalledTimes(4)
  })

  it('arms observation again when the agent comes back to the capture\'s device', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('disconnect_device', { sessionId: 's1' })
    await h.call('connect_device', { sessionId: 's1' })
    expect(h.client.observe.mock.calls).toEqual([['s1', true], ['s1', true]])
  })

  it('does not arm observation on return when the device could not observe', async () => {
    const h = harness({ observe: async () => false })
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('connect_device', { sessionId: 's1' })
    expect(h.client.observe).toHaveBeenCalledTimes(1)
  })

  it('ends the open capture on capture: false, so run_flow types again, and keeps it when capture is omitted', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    const flow = 'name: t\nsteps:\n  - inputText: hi\n'
    await h.call('connect_device', { sessionId: 's1' })
    expect(String((await h.json('run_flow', { sessionId: 's1', flow })).body['failureMessage'])).toContain('type_text')
    const { body: ended } = await h.json('connect_device', { sessionId: 's1', capture: false })
    expect(ended['capture']).toEqual({ open: false, ended: true })
    expect(h.client.observe).toHaveBeenLastCalledWith('s1', false)
    expect((await h.call('list_captured_steps')).isError).toBe(true)
    await h.json('run_flow', { sessionId: 's1', flow })
    expect(h.client.typeText).toHaveBeenCalledWith('s1', 'hi', false)
  })

  it('does not end a capture while its Verify runs', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    let answer!: () => void
    h.client.lookupBuild.mockImplementationOnce(() => new Promise((r) => { answer = () => r({ kind: 'found', bundleId: 'com.app', platform: 'ios' }) }) as never)
    const verifying = h.call('capture_flow', { sessionId: 's1', name: 'l' })
    await vi.waitFor(() => expect(answer).toBeDefined())
    expect((await h.call('connect_device', { sessionId: 's1', capture: false })).isError).toBe(true)
    answer()
    await verifying
    expect((await h.call('list_captured_steps')).isError).toBeFalsy()
  })

  it('says where typing went: no focused field, a field with no id, or nothing when the read failed', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    h.show([LOGIN])
    expect((await h.json('type_text', { sessionId: 's1', text: 'a' })).body).toEqual({ typed: true, length: 1, into: null })
    h.show([field({ identifier: undefined, secure: false })])
    expect((await h.json('type_text', { sessionId: 's1', text: 'b' })).body).toEqual({ typed: true, length: 1, into: '(no id)', secure: false })
    h.client.queryUITreeWithTurn.mockRejectedValueOnce(new Error('read failed'))
    expect((await h.json('type_text', { sessionId: 's1', text: 'c' })).body).toEqual({ typed: true, length: 1 })
  })

  it('keeps typing into a field it could not read as plain a secret, echoes nothing, and types it only in Verify', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    h.show([LOGIN, field({ secure: undefined })])
    const { body: typed } = await h.json('type_text', { sessionId: 's1', text: 'hunter2' })
    // The field it went into, never the value: typing can be checked by where it went and how long it was.
    expect(typed).toEqual({ typed: true, length: 7, into: 'field' })
    h.show([LOGIN, field({ identifier: 'name', secure: false })])
    expect((await h.json('type_text', { sessionId: 's1', text: 'Duck' })).body).toEqual({ typed: true, length: 4, into: 'name', secure: false })

    const { res: listRes } = await h.json('list_captured_steps')
    expect(listRes.content[0]!.text).not.toContain('hunter2')
    const steps = ((await h.json('list_captured_steps')).body as unknown as Listed).steps
    expect(steps.map((s) => s.step['type'])).toEqual(['launchApp', 'tapOn', 'inputSecret', 'inputText'])
    expect(steps[3]!.step).toEqual({ type: 'inputText', text: 'Duck' })

    h.client.typeText.mockClear()
    const { res, body } = await h.json('capture_flow', { sessionId: 's1', name: 'l', secrets: [{ step: 3, name: 'APP_PASSWORD' }] })
    expect(body['verified']).toBe(true)
    expect(res.content[0]!.text).not.toContain('hunter2')
    expect(body['yaml']).toContain('secret: APP_PASSWORD')
    // Typed in Verify only: once, then again where the replay of the names (`{ id: login }` became "Log in") runs.
    expect(h.client.typeText.mock.calls.map((c) => c[1])).toEqual(['hunter2', 'Duck', 'hunter2', 'Duck'])
  })

  // A tap is named as a person's capture names it, from the reset device's screen and not the agent's session, where a
  // label held state ("Cart (3)"); the name is kept only once a replay of it from a reset passed too.
  it('names a tap by the label the reset device shows, after a replay of that name passed', async () => {
    const h = harness()
    const cart = (label: string): UIElement => ({ role: 'button', label, identifier: 'cart', enabled: true, frame: { x: 0.1, y: 0.8, width: 0.3, height: 0.05 } })
    h.show([cart('Cart (3)')])
    h.client.runReset.mockImplementation(async () => { h.show([cart('Cart')]); return { done: ['app-reinstall'], failed: [] } })
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'cart' } })
    // Listed as the agent tapped it: the name comes with Verify.
    const listed = ((await h.json('list_captured_steps')).body as unknown as Listed).steps
    expect(listed.at(-1)!.step).toEqual({ type: 'tapOn', selector: { id: 'cart' } })
    const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'cart' })
    expect(body['verified']).toBe(true)
    expect(String(body['yaml'])).toMatch(/- tapOn: Cart\n/)
    expect(String(body['yaml'])).not.toContain('Cart (3)')
    expect(h.client.runReset).toHaveBeenCalledTimes(2)
    expect(body['notes']).not.toContainEqual(expect.stringContaining('Kept the selectors'))
  })

  // A tap by `text` is the name Manual's capture gives, so Verify renames nothing: its second replay only looks at each
  // touch again, as every Verify's does.
  it('renames nothing when the agent tapped by text, the name a person\'s capture gives', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { text: 'Log in' } })
    const listed = ((await h.json('list_captured_steps')).body as unknown as Listed).steps
    expect(listed.at(-1)!.step).toEqual({ type: 'tapOn', selector: { text: 'Log in' } })
    const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'l' })
    expect(body['verified']).toBe(true)
    expect(String(body['yaml'])).toMatch(/- tapOn: Log in\n/)
    expect(h.client.runReset).toHaveBeenCalledTimes(2)
    expect(h.client.activity.mock.calls.map((c) => c[1])).not.toContain('Verify: reset the device, to replay the names')
    expect(h.client.activity.mock.calls.map((c) => c[1])).toContain('Verify: reset the device, to look at each touch again')
  })

  // Manual and MCP Flow Capture write the same checks for the same actions (2026-12-19): each touch's `expect` is what two
  // replays from a reset agree it did. The app: Log in leads to Welcome, with a presence count that differs between runs,
  // and a toast only the first replay shows.
  describe('the checks Verify writes beside each touch', () => {
    const PRESENCE = (n: number): UIElement => ({ role: 'text', label: `${n} online`, identifier: 'presence', enabled: true, frame: { x: 0.1, y: 0.1, width: 0.3, height: 0.05 } })
    const TOAST: UIElement = { role: 'text', label: 'Saved', enabled: true, frame: { x: 0.1, y: 0.5, width: 0.8, height: 0.05 } }
    const app = (h: ReturnType<typeof harness>) => {
      let replay = 0
      const tap = h.client.tap.getMockImplementation()!
      h.client.tap.mockImplementation(async (s: string) => {
        await tap(s)
        h.show(replay === 1 ? [WELCOME, FORMS, PRESENCE(3), TOAST] : [WELCOME, FORMS, PRESENCE(5)])
      })
      h.client.runReset.mockImplementation(async () => { replay++; h.show([LOGIN, FORMS]); return { done: ['app-reinstall'], failed: [] } })
      return { replays: () => replay }
    }
    const agreed = (yaml: string) => {
      expect(yaml).toContain('expect:')
      expect(yaml).toContain('Welcome back')
      // Gone after the tap, in both replays.
      expect(yaml).toMatch(/gone:[\s\S]*Log in/)
      // Seen by one replay only, or differently by each: not written.
      expect(yaml).not.toContain('online')
      expect(yaml).not.toContain('Saved')
      expect(yaml).not.toContain('Warning: no expectation')
    }

    it('writes what both replays saw a tap do, and nothing either saw alone', async () => {
      const h = harness()
      const a = app(h)
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('launch_app', { sessionId: 's1', buildId: 7 })
      await h.call('tap', { sessionId: 's1', element: { text: 'Log in' } })
      const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'l' })
      expect(body).toMatchObject({ verified: true, attempt: 1 })
      expect(a.replays()).toBe(2)
      agreed(String(body['yaml']))
      expect(body['notes']).not.toContain('Warning: no expectation — the flow checks only that each step could be done')
      // The YAML watchers are given is the one the agent gets.
      const ends = h.client.capturePhase.mock.calls.map((c) => c[1] as { kind: string; yaml?: string }).filter((p) => p.kind === 'verify-end')
      expect(ends.at(-1)!.yaml).toBe(body['yaml'])
    })

    // The second replay runs the flow with Manual's names, whose steps are new objects: paired by position, not identity.
    it('writes them on a flow its names were replayed with', async () => {
      const h = harness()
      app(h)
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('launch_app', { sessionId: 's1', buildId: 7 })
      await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
      const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'l' })
      expect(body['verified']).toBe(true)
      expect(String(body['yaml'])).toMatch(/- tapOn: Log in\n/)
      expect(h.client.activity.mock.calls.map((c) => c[1])).toContain('Verify: reset the device, to replay the names')
      agreed(String(body['yaml']))
    })

    // Log in, then Forms, which the second replay refuses, then Next, which brings "All done". Log in was watched by both
    // replays and gets what they agree on; Next only by the first, whose look stands.
    it('keeps the first replay\'s look from the step the second failed at, and says so without blaming the names', async () => {
      const h = harness()
      const NEXT: UIElement = { role: 'button', label: 'Next', identifier: 'next', enabled: true, frame: { x: 0.1, y: 0.6, width: 0.3, height: 0.05 } }
      const DONE: UIElement = { role: 'text', label: 'All done', enabled: true, frame: { x: 0.1, y: 0.2, width: 0.8, height: 0.05 } }
      let replay = 0
      let taps = 0
      const tap = h.client.tap.getMockImplementation()!
      h.client.tap.mockImplementation(async (s: string) => {
        taps++
        if (replay === 2 && taps === 2) throw new Error('Input failed (malformed)')
        await tap(s)
        h.show(taps === 1 ? (replay === 1 ? [WELCOME, FORMS, TOAST] : [WELCOME, FORMS]) : taps === 2 ? [WELCOME, FORMS, NEXT] : [DONE, FORMS])
      })
      h.client.runReset.mockImplementation(async () => { replay++; taps = 0; h.show([LOGIN, FORMS]); return { done: ['app-reinstall'], failed: [] } })
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('launch_app', { sessionId: 's1', buildId: 7 })
      await h.call('tap', { sessionId: 's1', element: { text: 'Log in' } })
      await h.call('tap', { sessionId: 's1', element: { text: 'Forms' } })
      await h.call('tap', { sessionId: 's1', element: { text: 'Next' } })
      const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'l' })
      expect(body).toMatchObject({ verified: true, attempt: 1 })
      const yaml = String(body['yaml'])
      // The tap both replays watched: only what they agree on.
      expect(yaml).toContain('Welcome back')
      expect(yaml).not.toContain('Saved')
      // The tap after the failure: what the first replay alone saw.
      expect(yaml).toMatch(/- tapOn: Next\n\s+expect:[\s\S]*All done/)
      expect(body['notes']).toContainEqual('From step 4 on, each touch\'s checks are from the first replay alone: the second replay from a reset failed there')
      expect(body['notes']).not.toContainEqual(expect.stringContaining('Kept the selectors'))
      expect(h.client.capturePhase.mock.calls.filter((c) => (c[1] as { kind: string }).kind === 'verify-end')).toHaveLength(1)
    })

    it('keeps what a run_flow step expects, and adds nothing to it', async () => {
      const h = harness()
      app(h)
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('launch_app', { sessionId: 's1', buildId: 7 })
      const flow = 'name: t\nsteps:\n  - tapOn: "Log in"\n    expect:\n      appear: [{ text: Welcome back }]\n'
      expect((await h.json('run_flow', { sessionId: 's1', flow })).body['status']).toBe('passed')
      const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'l' })
      expect(body['verified']).toBe(true)
      const yaml = String(body['yaml'])
      expect(yaml).toContain('Welcome back')
      expect(yaml).not.toContain('gone:')
      expect(yaml).not.toContain('online')
    })
  })

  it('keeps the selectors the agent tapped with when the replay of the names fails, and says so', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    const tap = h.client.tap.getMockImplementation()!
    // The Verify's tap lands; the replay of the names is refused at it.
    h.client.tap.mockImplementationOnce(tap).mockImplementationOnce(async () => { throw new Error('Input failed (malformed)') })
    const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'l' })
    expect(body).toMatchObject({ verified: true, attempt: 1 })
    expect(String(body['yaml'])).toContain('id: login')
    expect(body['notes']).toContainEqual(expect.stringContaining('Kept the selectors you tapped with'))
    expect(body['notes']).toContainEqual(expect.stringContaining('at step 3'))
    // And where the touches' checks rest on the first replay alone.
    expect(body['notes']).toContainEqual('From step 3 on, each touch\'s checks are from the first replay alone: the second replay from a reset failed there')
    // Not the agent's to fix: nothing is noted as failed before.
    const { body: list } = await h.json('list_captured_steps')
    expect(JSON.stringify(list['notes'] ?? [])).not.toContain('Failed in an earlier Verify')
    expect(h.client.capturePhase.mock.calls.filter((c) => (c[1] as { kind: string }).kind === 'verify-end')).toHaveLength(1)
  })

  // The reset before the replay of the names, as the Verify's own: one that failed leaves the agent's selectors, and an
  // agent too old for the full reset clears the app's data instead.
  it('keeps the agent\'s selectors when the reset before the replay of the names fails', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    h.client.runReset.mockResolvedValueOnce({ done: ['app-reinstall'], failed: [] }).mockResolvedValueOnce({ done: [], failed: ['app-data'] } as never)
    const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'l' })
    expect(body['verified']).toBe(true)
    expect(String(body['yaml'])).toContain('id: login')
    expect(body['notes']).toContainEqual(expect.stringContaining('reset failed for app-data before the flow named'))
    expect(h.client.tap).toHaveBeenCalledTimes(2)
  })

  // CodeRabbit (#1431): the flow already passed; a reset that throws before the replay of its names does not lose it.
  it('keeps the verified flow when the reset before the replay of the names throws', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    h.client.runReset.mockResolvedValueOnce({ done: ['app-reinstall'], failed: [] })
      .mockRejectedValueOnce(new Error('device:run-reset-error: secret-ish detail'))
    const { res, body } = await h.json('capture_flow', { sessionId: 's1', name: 'l' })
    expect(res.isError).toBeFalsy()
    expect(body['verified']).toBe(true)
    expect(String(body['yaml'])).toContain('id: login')
    expect(body['notes']).toContainEqual(expect.stringContaining('could not be reset and the flow replayed'))
    expect(res.content[0]!.text).not.toContain('secret-ish')
    expect(h.client.capturePhase.mock.calls.filter((c) => (c[1] as { kind: string }).kind === 'verify-end')).toHaveLength(1)
  })

  it('clears the app\'s data before the replay of the names on an agent too old for the full reset', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    h.client.runReset.mockResolvedValue(undefined as never)
    const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'l' })
    expect(body['verified']).toBe(true)
    expect(String(body['yaml'])).toMatch(/- tapOn: Log in\n/)
    // Before each replay in place of its reset, and each replay's own first step, `clearState`.
    expect(h.client.clearState).toHaveBeenCalledTimes(4)
  })

  it('says which of the agent\'s steps a failed Verify stopped on, and notes it when that step is left out', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    await h.call('tap', { sessionId: 's1', element: { id: 'forms' } })
    // On the replay, the device refuses the second tap.
    h.client.tap.mockImplementationOnce(async () => {}).mockImplementationOnce(async () => { throw new Error('Input failed (malformed)') })
    const { body: failed } = await h.json('capture_flow', { sessionId: 's1', name: 'l' })
    expect(failed).toMatchObject({ verified: false, attempt: 1, failedStep: 3, load: { screenReads: expect.any(Number) as number } })
    const { body: list } = await h.json('list_captured_steps')
    expect(list['notes']).toContain('Failed in an earlier Verify: #3')
    const { body: passed } = await h.json('capture_flow', { sessionId: 's1', name: 'l', drop: [3] })
    expect(passed).toMatchObject({ verified: true, attempt: 2 })
    expect(passed['yaml']).toContain('dropped-after-verify-failure): #3')
  })

  // #1400: a Verify names each step to the session's watchers as run_flow does, so the replay is not read as the agent
  // doing everything again.
  it('names each step of a Verify to its watchers, without what is typed', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    h.show([LOGIN, field({ identifier: 'email', secure: false })])
    await h.call('type_text', { sessionId: 's1', text: 'qa@example.com' })
    h.show([LOGIN, field({ identifier: 'password', secure: true })])
    await h.call('type_text', { sessionId: 's1', text: 'hunter2' })
    // Nothing the agent did is named: only a replay's steps are.
    expect(h.client.activity).not.toHaveBeenCalled()

    const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'l', secrets: [{ step: 4, name: 'APP_PASSWORD' }] })
    expect(body['verified']).toBe(true)
    expect(h.client.activity.mock.calls).toEqual([
      ['s1', 'Verify: reset the device'],
      ['s1', 'step 1: clearState'],
      ['s1', 'step 2: launchApp'],
      ['s1', 'step 3: tapOn(id="login")'],
      ['s1', 'step 4: inputText (14 chars)'],
      ['s1', 'step 5: inputText (secret)'],
      // The tap named as a person's capture names it, replayed from a reset before the flow keeps that name.
      ['s1', 'Verify: reset the device, to replay the names'],
      ['s1', 'step 1: clearState'],
      ['s1', 'step 2: launchApp'],
      ['s1', 'step 3: tapOn("Log in")'],
      ['s1', 'step 4: inputText (14 chars)'],
      ['s1', 'step 5: inputText (secret)'],
    ])
    expect(JSON.stringify(h.client.activity.mock.calls)).not.toMatch(/qa@example\.com|hunter2/)
    // The reset is named before it is sent, so what it clears is shown under the Verify.
    expect(h.client.activity.mock.invocationCallOrder[0]).toBeLessThan(h.client.runReset.mock.invocationCallOrder[0]!)
  })

  it('names the steps of a failed Verify up to the one that failed, and nothing of one refused before its reset', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    // No build launched while capturing: refused before any reset.
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    expect((await h.call('capture_flow', { sessionId: 's1', name: 'l' })).isError).toBe(true)
    expect(h.client.activity).not.toHaveBeenCalled()
    // A reset that failed was still sent, so it is named, and no step follows it.
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    h.client.runReset.mockResolvedValueOnce({ done: [], failed: ['app-data'] } as never)
    expect((await h.call('capture_flow', { sessionId: 's1', name: 'l' })).isError).toBe(true)
    expect(h.client.activity.mock.calls.map((c) => c[1])).toEqual(['Verify: reset the device'])
    h.client.activity.mockClear()

    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    await h.call('tap', { sessionId: 's1', element: { id: 'forms' } })
    // On the replay, the device refuses the first tap: the step after it never starts.
    h.client.tap.mockImplementationOnce(async () => { throw new Error('Input failed (malformed)') })
    const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'l', from: 2 })
    expect(body['verified']).toBe(false)
    expect(h.client.activity.mock.calls.map((c) => c[1])).toEqual(['Verify: reset the device', 'step 1: clearState', 'step 2: launchApp', 'step 3: tapOn(id="login")'])
  })

  it('names a Verify\'s steps on the session it runs on, not the capture\'s', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    expect((await h.json('capture_flow', { sessionId: 's2', name: 'l' })).body['verified']).toBe(true)
    expect(h.client.activity.mock.calls.length).toBeGreaterThan(0)
    expect(h.client.activity.mock.calls.every((c) => c[0] === 's2')).toBe(true)
  })

  // #1400 PR2: a Verify's start and end, so a watch page can tell it from the agent's own actions and offer its YAML.
  describe('Verify phases on the watch page', () => {
    const phases = (h: ReturnType<typeof harness>) => h.client.capturePhase.mock.calls as unknown as Array<[string, CapturePhase]>

    it('opens a Verify before its reset and closes it with the YAML the agent gets', async () => {
      const h = harness()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('launch_app', { sessionId: 's1', buildId: 7 })
      await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
      expect(h.client.capturePhase).not.toHaveBeenCalled()
      const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'login' })
      expect(body['verified']).toBe(true)
      expect(phases(h)).toEqual([
        ['s1', { kind: 'verify-start', attempt: 1, name: 'login' }],
        ['s1', { kind: 'verify-end', attempt: 1, result: 'passed', yaml: body['yaml'] }],
      ])
      // Opened before the reset is named or sent, so the reset's row falls inside it.
      expect(h.client.capturePhase.mock.invocationCallOrder[0]).toBeLessThan(h.client.activity.mock.invocationCallOrder[0]!)
      expect(h.client.capturePhase.mock.invocationCallOrder[0]).toBeLessThan(h.client.runReset.mock.invocationCallOrder[0]!)
    })

    it('says nothing of a Verify refused before its reset, and closes one whose reset failed', async () => {
      const h = harness()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
      expect((await h.call('capture_flow', { sessionId: 's1', name: 'l' })).isError).toBe(true)
      expect(h.client.capturePhase).not.toHaveBeenCalled()
      await h.call('launch_app', { sessionId: 's1', buildId: 7 })
      h.client.runReset.mockResolvedValueOnce({ done: [], failed: ['app-data'] } as never)
      expect((await h.call('capture_flow', { sessionId: 's1', name: 'l' })).isError).toBe(true)
      expect(phases(h)).toEqual([
        ['s1', { kind: 'verify-start', attempt: 1, name: 'l' }],
        ['s1', { kind: 'verify-end', attempt: 1, result: 'failed', stage: 'reset', reason: 'the device\'s reset failed for app-data' }],
      ])
      // A failed reset is not a try in the result's count, so the next Verify carries the same number.
      h.client.capturePhase.mockClear()
      await h.json('capture_flow', { sessionId: 's1', name: 'l' })
      expect(phases(h)[0]).toEqual(['s1', { kind: 'verify-start', attempt: 1, name: 'l' }])
    })

    it('names the failed step by its watch label, never what was typed into it', async () => {
      const h = harness()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('launch_app', { sessionId: 's1', buildId: 7 })
      await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
      h.show([LOGIN, field({ identifier: 'email', secure: false })])
      await h.call('type_text', { sessionId: 's1', text: 'qa@example.com' })
      h.client.typeText.mockImplementationOnce(async () => { throw new Error('could not type qa@example.com') })
      const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'l' })
      expect(body['verified']).toBe(false)
      expect(phases(h)[1]).toEqual(['s1', { kind: 'verify-end', attempt: 1, result: 'failed', stage: 'step', step: 4, reason: 'inputText (14 chars)' }])
      expect(JSON.stringify(phases(h))).not.toContain('qa@example.com')
    })

    it('closes a Verify that threw, without the error\'s text', async () => {
      const h = harness()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('launch_app', { sessionId: 's1', buildId: 7 })
      await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
      h.client.runReset.mockRejectedValueOnce(new Error('socket closed while typing qa@example.com'))
      expect((await h.call('capture_flow', { sessionId: 's1', name: 'l' })).isError).toBe(true)
      expect(phases(h)).toEqual([
        ['s1', { kind: 'verify-start', attempt: 1, name: 'l' }],
        ['s1', { kind: 'verify-end', attempt: 1, result: 'failed', stage: 'error', reason: 'Verify stopped with an error' }],
      ])
    })

    it('tells the capture\'s page too when the Verify runs on another device, naming it', async () => {
      const h = harness()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('launch_app', { sessionId: 's1', buildId: 7 })
      await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
      const { body } = await h.json('capture_flow', { sessionId: 's2', name: 'l' })
      expect(body['verified']).toBe(true)
      expect(phases(h)).toEqual([
        ['s2', { kind: 'verify-start', attempt: 1, name: 'l' }],
        ['s1', { kind: 'verify-start', attempt: 1, name: 'l', on: 'iPhone B' }],
        ['s2', { kind: 'verify-end', attempt: 1, result: 'passed', yaml: body['yaml'] }],
        ['s1', { kind: 'verify-end', attempt: 1, result: 'passed', yaml: body['yaml'], on: 'iPhone B' }],
      ])
    })
  })

  it('refuses a run_flow that types while capturing, and keeps one that passed as the agent\'s block', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    const { body: refused } = await h.json('run_flow', { sessionId: 's1', flow: 'name: t\nsteps:\n  - inputText: hi\n' })
    expect(refused['status']).toBe('failed')
    expect(String(refused['failureMessage'])).toContain('type_text')
    expect(h.client.typeText).not.toHaveBeenCalled()
    await h.json('run_flow', { sessionId: 's1', flow: 'name: t\nsteps:\n  - tapOn: { id: login }\n' })
    const steps = ((await h.json('list_captured_steps')).body as unknown as Listed).steps
    expect(steps.map((s) => [s.step, s.origin])).toEqual([[{ type: 'tapOn', selector: { id: 'login' } }, 'agent-step']])
  })

  it('says when a Verify could not bring the device back online, passed or failed', async () => {
    for (const missing of [false, true]) {
      const h = harness()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('launch_app', { sessionId: 's1', buildId: 1 })
      await h.json('run_flow', { sessionId: 's1', flow: 'name: t\nsteps:\n  - tapOn: { id: login }\n  - setNetwork: offline\n' })
      const listed = ((await h.json('list_captured_steps')).body as unknown as Listed).steps
      h.client.setNetwork.mockImplementation((async (_s: string, offline: boolean) => (offline ? { offline, available: true } : { offline: true, available: false, reason: 'filter-unavailable' })) as never)
      if (missing) h.client.setNetwork.mockImplementation((async () => ({ offline: true, available: false, reason: 'filter-unavailable' })) as never)
      // Without the step that goes online, bringing it back is left to the run.
      const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'f', drop: [listed.length] })
      expect(body).toMatchObject({ verified: !missing, networkNotRestored: expect.stringContaining('network filter') })
      // Offline by the Verify's doing, so the next flow does not take it for how the device was found.
      h.client.isOffline.mockReturnValue(true)
      h.client.setNetwork.mockReset().mockImplementation(async (_s: string, offline: boolean) => ({ offline, available: true as const }))
      await h.json('run_flow', { sessionId: 's1', flow: 'name: t\nsteps:\n  - setNetwork: offline\n' })
      expect(h.client.setNetwork.mock.calls.at(-1)?.[1]).toBe(false)
    }
  })

  it('says nothing of a first replay left offline once the second, from a reset, came back online', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 1 })
    await h.json('run_flow', { sessionId: 's1', flow: 'name: t\nsteps:\n  - tapOn: { id: login }\n  - setNetwork: offline\n' })
    const listed = ((await h.json('list_captured_steps')).body as unknown as Listed).steps
    let onlines = 0
    h.client.setNetwork.mockImplementation((async (_s: string, offline: boolean) => (offline || ++onlines > 1 ? { offline, available: true } : { offline: true, available: false, reason: 'filter-unavailable' })) as never)
    const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'f', drop: [listed.length] })
    expect(body['verified']).toBe(true)
    expect(onlines).toBe(2)
    expect(body).not.toHaveProperty('networkNotRestored')
  })

  it('keeps the first replay\'s warning when nothing after it could have brought the device back', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 1 })
    await h.json('run_flow', { sessionId: 's1', flow: 'name: t\nsteps:\n  - tapOn: { id: login }\n  - setNetwork: offline\n' })
    const listed = ((await h.json('list_captured_steps')).body as unknown as Listed).steps
    // An agent too old for the run reset, and a second replay that stops before it switches anything.
    h.client.runReset.mockResolvedValue(undefined as never)
    h.client.setNetwork.mockImplementation((async (_s: string, offline: boolean) => (offline ? { offline, available: true } : { offline: true, available: false, reason: 'filter-unavailable' })) as never)
    h.client.tap.mockImplementationOnce(async () => {}).mockImplementation(async () => { throw new Error('Input failed (malformed)') })
    const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'f', drop: [listed.length] })
    expect(body).toMatchObject({ verified: true, networkNotRestored: expect.stringContaining('network filter') })
  })

  it('lists where a run_flow put the network back to, so the steps after it start where the agent\'s did', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.json('run_flow', { sessionId: 's1', flow: 'name: t\nsteps:\n  - setNetwork: offline\n' })
    const steps = ((await h.json('list_captured_steps')).body as unknown as Listed).steps
    expect(steps.map((s) => s.step)).toEqual([{ type: 'setNetwork', network: 'offline' }, { type: 'setNetwork', network: 'online' }])
  })

  describe('set_network', () => {
    const pause = () => new Promise((r) => setTimeout(r, 2))
    /** A device whose answers are heard as the client hears them. */
    function onDevice() {
      const h = harness()
      let offline = false
      h.client.isOffline.mockImplementation(() => offline)
      h.client.tookItOffline.mockImplementation(() => offline)
      h.client.networkState.mockImplementation(() => ({ offline, available: true }))
      h.client.setNetwork.mockImplementation(async (_s: string, to: boolean) => { await pause(); offline = to; h.hearNetwork({ offline: to, available: true }); return { offline: to, available: true as const } })
      h.client.runReset.mockImplementation(async () => { offline = false; h.hearNetwork({ offline: false, available: true }); return { done: ['app-reinstall'], failed: [] } })
      return h
    }
    const listed = async (h: ReturnType<typeof harness>) => ((await h.json('list_captured_steps')).body as unknown as { steps: Array<{ step: Record<string, unknown>; offline?: true; unasked?: true }> }).steps

    it('is recorded as a setNetwork step once the device took it, and never when it did not', async () => {
      const h = onDevice()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('launch_app', { sessionId: 's1', buildId: 1 })
      await pause()
      expect((await h.json('set_network', { sessionId: 's1', offline: true })).body).toEqual({ offline: true })
      await pause()
      await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
      await pause()
      await h.call('set_network', { sessionId: 's1', offline: false })
      h.client.setNetwork.mockImplementation((async () => ({ offline: false, available: false, reason: 'filter-unavailable' })) as never)
      expect((await h.call('set_network', { sessionId: 's1', offline: true })).isError).toBe(true)
      expect((await listed(h)).map((s) => [s.step['network'] ?? s.step['type'], s.offline])).toEqual([
        ['launchApp', undefined], ['offline', undefined], ['tapOn', true], ['online', true],
      ])
    })

    it('says so when a capture opens on a device already offline, and starts the flow there', async () => {
      const h = onDevice()
      await h.client.setNetwork('s1', true)
      const { body } = await h.json('connect_device', { sessionId: 's1', capture: true })
      expect(body).toMatchObject({ connected: true, network: { offline: true } })
      await pause()
      await h.call('launch_app', { sessionId: 's1', buildId: 1 })
      await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
      const { body: made } = await h.json('capture_flow', { sessionId: 's1', name: 'offline start' })
      expect(made['verified']).toBe(true)
      const yaml = String(made['yaml'])
      expect(yaml.indexOf('setNetwork: offline')).toBeGreaterThan(-1)
      expect(yaml.indexOf('setNetwork: offline')).toBeLessThan(yaml.indexOf('launchApp'))
    })

    it('does not start a capture offline on an answer the device could not confirm', async () => {
      const h = onDevice()
      h.client.isOffline.mockReturnValue(true)
      h.client.networkState.mockReturnValue({ offline: true, available: false, reason: 'state-unconfirmed' })
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await pause()
      await h.call('launch_app', { sessionId: 's1', buildId: 1 })
      expect((await listed(h)).map((s) => s.offline)).toEqual([undefined])
    })

    it('lists a device that came back online by itself', async () => {
      const h = onDevice()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('launch_app', { sessionId: 's1', buildId: 1 })
      await h.call('set_network', { sessionId: 's1', offline: true })
      await h.call('press_button', { sessionId: 's1', button: 'home' })
      await pause()
      h.hearNetwork({ offline: false, available: false, reason: 'enforcement-lost' })
      await pause()
      await h.call('press_button', { sessionId: 's1', button: 'home' })
      expect((await listed(h)).slice(-2)).toMatchObject([{ step: { type: 'setNetwork', network: 'online' }, unasked: true }, { step: { type: 'pressButton' } }])
    })

    it('does not watch the touch it cuts off in either replay', async () => {
      const made = async (network: boolean) => {
        const h = onDevice()
        await h.call('connect_device', { sessionId: 's1', capture: true })
        await h.call('launch_app', { sessionId: 's1', buildId: 1 })
        await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
        if (network) await h.call('set_network', { sessionId: 's1', offline: true })
        const tap = h.client.tap.getMockImplementation()!
        h.client.tap.mockImplementation(async (s: string) => { await tap(s); h.show([WELCOME, FORMS]) })
        const reset = h.client.runReset.getMockImplementation()!
        h.client.runReset.mockImplementation(async () => { h.show([LOGIN, FORMS]); return reset() })
        // Trees read between each replay's tap and what comes after it: a look at the touch takes at least two.
        const looks: number[] = []
        let reads: number | undefined
        const read = h.client.queryUITree.getMockImplementation()!, readTurn = h.client.queryUITreeWithTurn.getMockImplementation()!
        h.client.queryUITree.mockImplementation(async () => { if (reads !== undefined) reads++; return read() })
        h.client.queryUITreeWithTurn.mockImplementation(async () => { if (reads !== undefined) reads++; return readTurn() })
        const press = h.client.tap.getMockImplementation()!
        h.client.tap.mockImplementation(async (s: string) => { await press(s); reads = 0 })
        const put = h.client.setNetwork.getMockImplementation()!
        h.client.setNetwork.mockImplementation(async (s: string, to: boolean) => { if (to && reads !== undefined) { looks.push(reads); reads = undefined } return put(s, to) })
        return { yaml: String((await h.json('capture_flow', { sessionId: 's1', name: 'cut' })).body['yaml']), looks }
      }
      expect((await made(false)).yaml).toContain('expect:')
      const { yaml: cut, looks } = await made(true)
      expect(looks).toEqual([0, 0])
      expect(cut).toContain('setNetwork: offline')
      expect(cut).not.toContain('expect:')
    })

    it('has the next tool say, once, that a reset ended the offline', async () => {
      const h = onDevice()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('launch_app', { sessionId: 's1', buildId: 1 })
      await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
      expect((await h.call('set_network', { sessionId: 's1', offline: true })).content).toHaveLength(1)
      expect((await h.call('press_button', { sessionId: 's1', button: 'home' })).content).toHaveLength(1)
      const verified = await h.call('capture_flow', { sessionId: 's1', name: 'x' })
      expect(verified.content.at(-1)!.text).toContain('online again')
      expect((await h.call('press_button', { sessionId: 's1', button: 'home' })).content).toHaveLength(1)
      // Brought back by the agent itself, there is nothing to say.
      await h.call('set_network', { sessionId: 's1', offline: true })
      expect((await h.call('set_network', { sessionId: 's1', offline: false })).content).toHaveLength(1)
    })

    it('is refused while the device is being reset for a capture', async () => {
      const h = onDevice()
      let finish = () => {}
      h.client.runReset.mockImplementationOnce(() => new Promise((r) => { finish = () => r({ done: ['app-reinstall'], failed: [] }) }))
      const opening = h.call('connect_device', { sessionId: 's1', capture: true, reset: true, buildId: 7 })
      await new Promise((r) => setTimeout(r, 0))
      expect((await h.call('set_network', { sessionId: 's1', offline: true })).content[0]!.text).toContain('being reset')
      expect(h.client.setNetwork).not.toHaveBeenCalled()
      finish()
      await opening
    })

    it('is refused while a Verify runs on the device', async () => {
      const h = onDevice()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('launch_app', { sessionId: 's1', buildId: 1 })
      await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
      let finish = () => {}
      h.client.runReset.mockImplementationOnce(() => new Promise((r) => { finish = () => r({ done: ['app-reinstall'], failed: [] }) }))
      const verifying = h.call('capture_flow', { sessionId: 's1', name: 'x' })
      await vi.waitFor(() => expect(h.client.runReset).toHaveBeenCalled())
      expect((await h.call('set_network', { sessionId: 's1', offline: true })).content[0]!.text).toContain('being verified')
      finish()
      await verifying
    })
  })

  // A tap that turned a switch is written as the state it left (`turnOn` / `turnOff`), and replayed so.
  describe('a tap on a switch', () => {
    const wifi = (checked: boolean): UIElement => ({ role: 'switch', label: 'Wi-Fi', identifier: 'wifi', enabled: true, checked, frame: { x: 0.7, y: 0.3, width: 0.2, height: 0.05 } })
    const pause = () => new Promise((r) => setTimeout(r, 2))
    /** The app, started `on` by a reset; `press` is what a tap makes of its state. */
    async function captured(start: boolean, reset: boolean, press: (on: boolean) => boolean) {
      const h = harness()
      let on = start
      const draw = () => h.show([wifi(on), FORMS])
      const tap = h.client.tap.getMockImplementation()!
      h.client.tap.mockImplementation(async (s: string) => { await tap(s); on = press(on); draw() })
      h.client.runReset.mockImplementation(async () => { on = reset; draw(); return { done: ['app-reinstall'], failed: [] } })
      draw()
      await h.json('connect_device', { sessionId: 's1', capture: true })
      await h.call('launch_app', { sessionId: 's1', buildId: 7 })
      await h.call('query_ui_tree', { sessionId: 's1' })
      await pause()
      await h.call('tap', { sessionId: 's1', element: { id: 'wifi' } })
      await pause()
      await h.call('query_ui_tree', { sessionId: 's1' })
      const listed = async () => ((await h.json('list_captured_steps')).body as unknown as Listed).steps[1]!.step
      return { h, listed, taps: () => h.client.tap.mock.calls.length }
    }

    it('is listed and saved as turnOn', async () => {
      const { h, listed } = await captured(false, false, (on) => !on)
      expect(await listed()).toEqual({ type: 'turnOn', selector: { label: 'Wi-Fi', exact: true } })
      const { body } = await h.json('capture_flow', { sessionId: 's1', name: 'wifi' })
      expect(body).toMatchObject({ verified: true })
      expect(body['yaml']).toMatch(/turnOn:/)
      expect(body['yaml']).not.toMatch(/tapOn:/)
    })

    it('stays a tap on a list item already chosen, whatever the agent reads after a Verify reset the app', async () => {
      const { h, listed } = await captured(true, false, () => true)
      expect(await listed()).toMatchObject({ type: 'tapOn' })
      // The Verify resets the app and fails; the agent looks at the screen it left.
      h.client.tap.mockImplementationOnce(async () => { throw new Error('refused') })
      expect((await h.json('capture_flow', { sessionId: 's1', name: 'choice' })).body).toMatchObject({ verified: false })
      await pause()
      await h.call('query_ui_tree', { sessionId: 's1' })
      expect(await listed()).toMatchObject({ type: 'tapOn' })
    })
  })

  it('takes only keys that type no character while capturing, from press_key and run_flow alike', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    for (const key of ['KeyP', 'Digit1', 'Minus', 'Numpad1']) {
      const res = await h.call('press_key', { sessionId: 's1', key })
      expect(res.isError).toBe(true)
      expect(res.content[0]?.text).toContain('type_text')
    }
    const { body: refused } = await h.json('run_flow', { sessionId: 's1', flow: 'name: t\nsteps:\n  - pressKey: Enter\n  - pressKey: KeyP\n' })
    expect(refused['status']).toBe('failed')
    expect(String(refused['failureMessage'])).toContain('type_text')
    expect(h.client.pressKey).not.toHaveBeenCalled()
    expect((await h.call('press_key', { sessionId: 's1', key: 'Return' })).isError).toBeFalsy()
    const steps = ((await h.json('list_captured_steps')).body as unknown as Listed).steps
    expect(steps.map((s) => s.step)).toEqual([{ type: 'pressKey', code: 'Enter' }])
  })

  it('opens a capture without observation when the device cannot observe, and says so', async () => {
    const h = harness({ observe: async () => false })
    const { body } = await h.json('connect_device', { sessionId: 's1', capture: true })
    expect(body['capture']).toMatchObject({ open: true, observing: false })
    expect(String((body['capture'] as { note: string }).note)).toContain('cannot be observed')
  })

  it('verifies only on a session of the capture\'s platform, and refuses choices it did not offer', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    h.client.listDevices.mockResolvedValueOnce([{ platform: 'ios', devices: [{ sessionId: 's1' }] }, { platform: 'android', devices: [{ sessionId: 's2' }] }] as never)
    expect((await h.call('capture_flow', { sessionId: 's2', name: 'l' })).isError).toBe(true)
    const { res, body } = await h.json('capture_flow', { sessionId: 's1', name: 'l', expect: [{ step: 1, candidate: 99 }] })
    expect(res.isError).toBe(true)
    expect(body['refused']).toEqual([{ step: 1, reason: 'no-candidate' }])
    expect(h.client.runReset).not.toHaveBeenCalled()
  })

  it('keeps a capture whose device was taken back, past the hour after it was first let go', async () => {
    vi.useFakeTimers()
    try {
      const h = harness()
      await h.call('connect_device', { sessionId: 's1', capture: true })
      await h.call('disconnect_device', { sessionId: 's1' })
      await h.call('connect_device', { sessionId: 's1' })
      vi.advanceTimersByTime(KEEP_AFTER_RELEASE_MS + 60_000)
      expect((await h.call('list_captured_steps')).isError).toBeFalsy()
      await h.call('disconnect_device', { sessionId: 's1' })
      vi.advanceTimersByTime(KEEP_AFTER_RELEASE_MS + 60_000)
      expect((await h.call('list_captured_steps')).isError).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('verifies nothing it cannot reset or launch: no build launched, or a build whose app cannot be named', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    expect((await h.json('list_captured_steps')).body['notes']).toContainEqual(expect.stringContaining('No build was launched'))
    // A flow always begins with a launch, and Verify would not know which build.
    const none = await h.call('capture_flow', { sessionId: 's1', name: 'l' })
    expect(none.isError).toBe(true)
    expect(none.content[0]!.text).toContain('launch_app')

    const unknown = harness()
    unknown.client.lookupBuild.mockResolvedValue({ kind: 'unknown', reason: 'relay unreachable' } as never)
    await unknown.call('connect_device', { sessionId: 's1', capture: true })
    await unknown.call('launch_app', { sessionId: 's1', buildId: 7 })
    await unknown.call('tap', { sessionId: 's1', element: { id: 'login' } })
    const res = await unknown.call('capture_flow', { sessionId: 's1', name: 'l' })
    expect(res.isError).toBe(true)
    expect(res.content[0]!.text).toContain('relay unreachable')
    for (const c of [h, unknown]) expect(c.client.runReset).not.toHaveBeenCalled()
  })

  it('lists an element tap whose landing could not be confirmed, by the element', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    const sent = h.client.tap.getMockImplementation()!
    h.client.tap.mockImplementationOnce(async (s: string) => {
      await sent(s)
      throw new Error('Could not confirm the input reached the device')
    })
    expect((await h.call('tap', { sessionId: 's1', element: { id: 'login' } })).isError).toBe(true)
    const { body } = await h.json('list_captured_steps')
    expect((body as unknown as Listed).steps.map((st) => st.step)).toEqual([{ type: 'tapOn', selector: { id: 'login' } }])
    expect(body['notes']).toContainEqual(expect.stringContaining('1 input was not confirmed'))
  })

  it('does not verify on a device whose reset failed, and runs one Verify at a time', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    h.client.runReset.mockResolvedValueOnce({ done: [], failed: ['app-data'] } as never)
    const failed = await h.call('capture_flow', { sessionId: 's1', name: 'l' })
    expect(failed.isError).toBe(true)
    expect(failed.content[0]!.text).toContain('app-data')
    expect(h.client.launchApp).toHaveBeenCalledTimes(1)
    // A second call while the first is still looking its build up is refused, and the first goes on.
    let answer!: () => void
    h.client.lookupBuild.mockImplementationOnce(() => new Promise((r) => { answer = () => r({ kind: 'found', bundleId: 'com.app', platform: 'ios' }) }) as never)
    const first = h.call('capture_flow', { sessionId: 's1', name: 'l' })
    await vi.waitFor(() => expect(answer).toBeDefined())
    const second = await h.call('capture_flow', { sessionId: 's1', name: 'l' })
    expect(second.content[0]!.text).toContain('already running')
    answer()
    expect(JSON.parse((await first).content[0]!.text!)['verified']).toBe(true)
    // The refused one, the Verify, and the replay of its names.
    expect(h.client.runReset).toHaveBeenCalledTimes(3)
  })

  it('keeps its Verify alone and typed text unechoed while that Verify runs', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    let answer!: () => void
    h.client.lookupBuild.mockImplementationOnce(() => new Promise((r) => { answer = () => r({ kind: 'found', bundleId: 'com.app', platform: 'ios' }) }) as never)
    const verifying = h.call('capture_flow', { sessionId: 's1', name: 'l' })
    await vi.waitFor(() => expect(answer).toBeDefined())
    // A new capture on this device would let a second Verify start beside it.
    expect((await h.call('connect_device', { sessionId: 's1', capture: true })).isError).toBe(true)
    const { body: typed } = await h.json('type_text', { sessionId: 's1', text: 'hunter2' })
    expect(typed).toEqual({ typed: true, length: 7 })
    const { body: flow } = await h.json('run_flow', { sessionId: 's1', flow: 'name: t\nsteps:\n  - inputText: hi\n' })
    expect(String(flow['failureMessage'])).toContain('type_text')
    answer()
    expect(JSON.parse((await verifying).content[0]!.text!)['verified']).toBe(true)
  })

  it('keeps a Verify on another device alone too, until it answers', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    let answer!: () => void
    h.client.lookupBuild.mockImplementationOnce(() => new Promise((r) => { answer = () => r({ kind: 'found', bundleId: 'com.app', platform: 'ios' }) }) as never)
    const verifying = h.call('capture_flow', { sessionId: 's2', name: 'l' })
    await vi.waitFor(() => expect(answer).toBeDefined())
    // The capture was opened on s1, and its Verify runs on s2: a new capture there would let a second Verify start.
    expect((await h.call('connect_device', { sessionId: 's2', capture: true })).isError).toBe(true)
    expect((await h.call('capture_flow', { sessionId: 's2', name: 'l' })).isError).toBe(true)
    answer()
    expect(JSON.parse((await verifying).content[0]!.text!)['verified']).toBe(true)
    expect((await h.call('connect_device', { sessionId: 's2', capture: true })).isError).toBeFalsy()
  })

  it('keeps typed text it could not confirm as a secret, so a name holding it is not written (CodeRabbit, #1248)', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    h.show([field({ secure: true })])
    h.client.typeText.mockRejectedValueOnce(new Error('Could not confirm the input reached the device'))
    expect((await h.call('type_text', { sessionId: 's1', text: 'tok-4826' })).isError).toBe(true)
    const copy: UIElement = { ...LOGIN, label: 'Copy tok-4826', identifier: 'copy-tok-4826' }
    h.show([copy])
    await h.call('tap', { sessionId: 's1', element: { id: 'copy-tok-4826' } })
    const { res } = await h.json('list_captured_steps')
    expect(res.content[0]!.text).not.toContain('tok-4826')
  })

  // #1398: the agent answered it could not see the text arrive. Listed as possibly not landed, as a tap's lost ack is;
  // a type the device refused outright is not.
  it('lists typing it could not confirm as not confirmed, and a refused one as nothing of the kind', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    h.show([field({ secure: false })])
    h.client.typeText.mockRejectedValueOnce(new Error('No booted device'))
    expect((await h.call('type_text', { sessionId: 's1', text: 'a' })).isError).toBe(true)
    expect((await h.json('list_captured_steps')).res.content[0]!.text).not.toMatch(/not confirmed/)
    h.client.typeText.mockRejectedValueOnce(new Error('Could not confirm the input reached the device: the agent answered: x.'))
    expect((await h.call('type_text', { sessionId: 's1', text: 'b' })).isError).toBe(true)
    expect((await h.json('list_captured_steps')).res.content[0]!.text).toMatch(/1 input was not confirmed/)
  })

  it('opens no capture that a Verify started while it was opening (CodeRabbit, #1248)', async () => {
    const h = harness()
    let observed!: () => void
    h.client.observe.mockImplementationOnce(() => new Promise<boolean>((r) => { observed = () => r(true) }))
    const opening = h.call('connect_device', { sessionId: 's1', capture: true })
    await vi.waitFor(() => expect(observed).toBeDefined())
    // A second connect_device opens its capture, and its Verify starts, while the first is still opening.
    await h.call('connect_device', { sessionId: 's2', capture: true })
    await h.call('launch_app', { sessionId: 's2', buildId: 7 })
    await h.call('tap', { sessionId: 's2', element: { id: 'login' } })
    let answer!: () => void
    h.client.lookupBuild.mockImplementationOnce(() => new Promise((r) => { answer = () => r({ kind: 'found', bundleId: 'com.app', platform: 'ios' }) }) as never)
    const verifying = h.call('capture_flow', { sessionId: 's2', name: 'l' })
    await vi.waitFor(() => expect(answer).toBeDefined())
    observed()
    expect((await opening).isError).toBe(true)
    expect((await h.call('capture_flow', { sessionId: 's2', name: 'l' })).isError).toBe(true)
    answer()
    expect(JSON.parse((await verifying).content[0]!.text!)['verified']).toBe(true)
  })

  it('takes a run_flow\'s build as the capture\'s only when the block launched it', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('run_flow', { sessionId: 's1', flow: 'name: t\nsteps:\n  - tapOn: { id: login }\n', buildId: 8, install: false })
    await h.call('capture_flow', { sessionId: 's1', name: 'l' })
    expect(h.client.lookupBuild).toHaveBeenLastCalledWith(7)
  })

  it('lists a tap whose landing could not be confirmed, and says so', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    const sent = h.client.tap.getMockImplementation()!
    h.client.tap.mockImplementationOnce(async (s: string) => {
      await sent(s)
      throw new Error('Could not confirm the input reached the device')
    })
    expect((await h.call('tap', { sessionId: 's1', x: 90, y: 10, screenshotWidth: 100, screenshotHeight: 200 })).isError).toBe(true)
    const { body } = await h.json('list_captured_steps')
    expect((body as unknown as Listed).steps.map((st) => st.step)).toEqual([{ type: 'tapPoint', at: [0.9, 0.05] }])
    expect(body['notes']).toContainEqual(expect.stringContaining('1 input was not confirmed'))
  })

  it('answers list_captured_steps and capture_flow with an error when no capture is open', async () => {
    const h = harness()
    expect((await h.call('list_captured_steps')).isError).toBe(true)
    expect((await h.call('capture_flow', { sessionId: 's1', name: 'l' })).isError).toBe(true)
  })
})

describe('AgentCaptureRecorder', () => {
  const touchEnd = (requestId: string, sessionId = 's1'): BrowserToRelay => ({ type: 'input:touch:end', sessionId, requestId, payload: { x: 0, y: 0 } })

  it('pairs a touch with what the agent saw of it, one that came before the touch was recorded too', () => {
    const rec = new AgentCaptureRecorder('s1', 'ios', true)
    rec.noteSent(touchEnd('a'))
    const element = { identifier: 'forms', traits: 1 }
    rec.noteObservation({ type: 'capture:observation', sessionId: 's1', requestId: 'a', touched: { point: { x: 0.6, y: 0.82 }, moving: false, element } })
    rec.add({ kind: 'tap', at: 1, point: [0.6, 0.82] }, rec.take())
    rec.noteObservation({ type: 'capture:observation', sessionId: 's1', requestId: 'a', landed: { on: 'app' } })
    expect(rec.actions[0]).toMatchObject({ observed: { element }, landed: { on: 'app' } })
  })

  it('drops what it saw of a touch it did not send, or one a Verify sent', () => {
    const rec = new AgentCaptureRecorder('s1', 'ios', true)
    rec.verifying = true
    rec.noteSent(touchEnd('v'))
    rec.verifying = false
    rec.noteSent(touchEnd('other', 's2'))
    expect(rec.take()).toEqual([])
    for (const requestId of ['v', 'other', 'dashboard']) {
      rec.noteObservation({ type: 'capture:observation', sessionId: 's1', requestId, landed: { on: 'home' } })
    }
    rec.add({ kind: 'tap', at: 1, point: [0.5, 0.5] }, ['v'])
    expect(rec.actions[0]).not.toHaveProperty('landed')
  })

  it('is kept for an hour after its device was let go, and again while held', () => {
    let now = 0
    const rec = new AgentCaptureRecorder('s1', 'ios', true, () => now)
    rec.release()
    now = KEEP_AFTER_RELEASE_MS - 60_000
    expect(rec.expired).toBe(false)
    now = KEEP_AFTER_RELEASE_MS + 60_000
    expect(rec.expired).toBe(true)
    rec.hold()
    expect(rec.expired).toBe(false)
  })
})


// #1402: an agent that joins a running device and skips boot_device starts no stream, so its watchers wait on a screen
// that never comes. connect_device boots a running device whose screen is not streaming, and only that one.
describe('connect_device and the device\'s screen', () => {
  const listed = (status: string) => [{ platform: 'ios', devices: [{ sessionId: 's1', id: 'dev-1', name: 'iPhone A', status }] }]
  const joined = (h: ReturnType<typeof harness>, streaming: boolean | undefined) =>
    h.client.connectDevice.mockResolvedValue({ watchUrl: 'http://relay/watch', ...(streaming === undefined ? {} : { streaming }) } as never)

  it('boots a running device whose screen is not streaming, briefly, and says nothing more', async () => {
    const h = harness()
    joined(h, false)
    h.client.listDevices.mockResolvedValue(listed('booted') as never)
    const { body } = await h.json('connect_device', { sessionId: 's1' })
    expect(h.client.bootDevice).toHaveBeenCalledWith('s1', 'dev-1')
    expect(body['watchNote']).toBeUndefined()
  })

  // A boot sent while a reset for a capture runs on the device would abandon the reset (review of the reset-open).
  it('boots no device a reset for a capture is running on, and boots it once the reset has answered', async () => {
    const h = harness()
    let finish: (r: { done: string[]; failed: string[] }) => void = () => {}
    h.client.runReset.mockImplementationOnce(() => new Promise((r) => { finish = r as typeof finish }) as never)
    const opening = h.call('connect_device', { sessionId: 's1', capture: true, reset: true, buildId: 7 })
    await new Promise((r) => setTimeout(r, 0))
    joined(h, false)
    h.client.listDevices.mockResolvedValue(listed('booted') as never)
    await h.call('connect_device', { sessionId: 's1' })
    expect((await h.call('connect_device', { sessionId: 's1', capture: true })).isError).toBe(true)
    expect(h.client.bootDevice).not.toHaveBeenCalled()
    finish({ done: ['app-reinstall'], failed: [] })
    expect((await opening).isError).toBeFalsy()
    // The same join boots once nothing is resetting and no capture holds it: the refusal above is the reset's, not a
    // device that never boots.
    await h.call('connect_device', { sessionId: 's1', capture: false })
    await h.call('connect_device', { sessionId: 's1' })
    expect(h.client.bootDevice).toHaveBeenCalledWith('s1', 'dev-1')
  })

  // A reset sent under a boot is abandoned. The join that asks for the reset may not wait on the boot itself: here it is
  // told the screen streams, and an earlier join's boot is still running.
  it('resets for a capture only once a boot an earlier join started has answered', async () => {
    const h = harness()
    let booted: () => void = () => {}
    h.client.bootDevice.mockImplementationOnce(() => new Promise<void>((r) => { booted = r }))
    joined(h, false)
    h.client.listDevices.mockResolvedValue(listed('booted') as never)
    const first = h.call('connect_device', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 0))
    expect(h.client.bootDevice).toHaveBeenCalledTimes(1)
    joined(h, true)
    const opening = h.call('connect_device', { sessionId: 's1', capture: true, reset: true, buildId: 7 })
    await new Promise((r) => setTimeout(r, 5))
    expect(h.client.runReset).not.toHaveBeenCalled()
    booted()
    expect((await opening).isError).toBeFalsy()
    expect(h.client.runReset).toHaveBeenCalledTimes(1)
    await first
  })

  it('leaves a streaming device, an off one and an older relay\'s alone', async () => {
    for (const [streaming, status] of [[true, 'booted'], [false, 'shutdown'], [undefined, 'booted']] as const) {
      const h = harness()
      joined(h, streaming)
      h.client.listDevices.mockResolvedValue(listed(status) as never)
      const { body } = await h.json('connect_device', { sessionId: 's1' })
      expect(h.client.bootDevice).not.toHaveBeenCalled()
      // An off device is the agent's to boot, and it is told why the watch page waits.
      expect(body['watchNote'] !== undefined).toBe(streaming === false)
    }
  })

  it('answers connected with a note when the boot is refused or runs out', async () => {
    const h = harness()
    joined(h, false)
    h.client.listDevices.mockResolvedValue(listed('booted') as never)
    h.client.bootDevice.mockRejectedValue(new Error('boot refused (memory-pressure): busy'))
    const { res, body } = await h.json('connect_device', { sessionId: 's1' })
    expect(res.isError).toBeFalsy()
    expect(body['connected']).toBe(true)
    expect(body['watchNote']).toMatch(/call boot_device.*boot refused/)
  })

  it('boots before a new capture arms observation and reads the screen it is made on', async () => {
    const h = harness()
    joined(h, false)
    h.client.listDevices.mockResolvedValue(listed('booted') as never)
    const order: string[] = []
    h.client.bootDevice.mockImplementation(async () => { order.push('boot') })
    h.client.observe.mockImplementation(async () => { order.push('observe'); return true })
    h.client.chrome.mockImplementation(async () => { order.push('chrome'); return null })
    await h.json('connect_device', { sessionId: 's1', capture: true })
    expect(order).toEqual(['boot', 'observe', 'chrome'])
  })

  it('does not boot the device of the capture it comes back to', async () => {
    const h = harness()
    await h.json('connect_device', { sessionId: 's1', capture: true })
    h.client.disconnectDevice('s1')
    await h.call('disconnect_device', { sessionId: 's1' })
    joined(h, false)
    h.client.listDevices.mockResolvedValue(listed('booted') as never)
    const { body } = await h.json('connect_device', { sessionId: 's1' })
    expect(h.client.bootDevice).not.toHaveBeenCalled()
    // Not told to boot it either: that would only move the boot one call later.
    expect(body['watchNote']).toBeDefined()
    expect(body['watchNote']).not.toMatch(/call boot_device/)
  })

  it('does not boot the device a Verify replays on, and boots another meanwhile', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    let answer!: () => void
    h.client.lookupBuild.mockImplementationOnce(() => new Promise((r) => { answer = () => r({ kind: 'found', bundleId: 'com.app', platform: 'ios' }) }) as never)
    const verifying = h.call('capture_flow', { sessionId: 's2', name: 'l' })
    await vi.waitFor(() => expect(answer).toBeDefined())
    joined(h, false)
    h.client.listDevices.mockResolvedValue([{ platform: 'ios', devices: ['s1', 's2', 's3'].map((id) => ({ sessionId: id, id: `dev-${id}`, status: 'booted' })) }] as never)
    await h.json('connect_device', { sessionId: 's2' })
    expect(h.client.bootDevice).not.toHaveBeenCalled()
    await h.json('connect_device', { sessionId: 's3' })
    expect(h.client.bootDevice).toHaveBeenCalledWith('s3', 'dev-s3')
    answer()
    await verifying
  })

  it('stops waiting for the boot after 30 s, and still connects', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const h = harness()
      joined(h, false)
      h.client.listDevices.mockResolvedValue(listed('booted') as never)
      h.client.bootDevice.mockImplementation(() => new Promise(() => {}))
      const res = h.json('connect_device', { sessionId: 's1' })
      await vi.waitFor(() => expect(h.client.bootDevice).toHaveBeenCalled())
      await vi.advanceTimersByTimeAsync(29_000)
      let done = false
      void res.then(() => { done = true })
      await Promise.resolve()
      expect(done).toBe(false)
      await vi.advanceTimersByTimeAsync(1_000)
      const { body } = await res
      expect(body['connected']).toBe(true)
      expect(body['watchNote']).toMatch(/taking longer than 30 s/)
    } finally {
      vi.useRealTimers()
    }
  })

  it('fails the connect when the session went while the boot ran (CodeRabbit, #1411)', async () => {
    const h = harness()
    joined(h, false)
    h.client.listDevices.mockResolvedValue(listed('booted') as never)
    h.client.bootDevice.mockRejectedValue(new Error('This client left session s1 while the request was in flight.'))
    h.client.holds.mockReturnValue(false)
    const res = await h.call('connect_device', { sessionId: 's1' })
    expect(res.isError).toBe(true)
  })

  it('does not boot a device whose Verify started while the listing was read (CodeRabbit, #1411)', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    joined(h, false)
    let list!: () => void
    h.client.listDevices.mockImplementationOnce(() => new Promise((r) => { list = () => r(listed('booted').map((a) => ({ ...a, devices: [{ ...a.devices[0]!, sessionId: 's2', id: 'dev-2' }] }))) }) as never)
    const connecting = h.json('connect_device', { sessionId: 's2' })
    await vi.waitFor(() => expect(list).toBeDefined())
    let answer!: () => void
    h.client.lookupBuild.mockImplementationOnce(() => new Promise((r) => { answer = () => r({ kind: 'found', bundleId: 'com.app', platform: 'ios' }) }) as never)
    const verifying = h.call('capture_flow', { sessionId: 's2', name: 'l' })
    await vi.waitFor(() => expect(answer).toBeDefined())
    list()
    expect((await connecting).body['watchNote']).toBeDefined()
    expect(h.client.bootDevice).not.toHaveBeenCalled()
    answer()
    await verifying
  })

  it('fails the connect when the session was left while the listing was read (CodeRabbit, #1411)', async () => {
    const h = harness()
    joined(h, false)
    h.client.listDevices.mockResolvedValue(listed('booted') as never)
    h.client.holds.mockReturnValue(false)
    expect((await h.call('connect_device', { sessionId: 's1' })).isError).toBe(true)
    expect(h.client.bootDevice).not.toHaveBeenCalled()
  })

  it('does not boot for a capture refused because a Verify runs elsewhere (CodeRabbit, #1411)', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    let answer!: () => void
    h.client.lookupBuild.mockImplementationOnce(() => new Promise((r) => { answer = () => r({ kind: 'found', bundleId: 'com.app', platform: 'ios' }) }) as never)
    const verifying = h.call('capture_flow', { sessionId: 's1', name: 'l' })
    await vi.waitFor(() => expect(answer).toBeDefined())
    joined(h, false)
    h.client.listDevices.mockResolvedValue([{ platform: 'ios', devices: [{ sessionId: 's2', id: 'dev-2', status: 'booted' }] }] as never)
    expect((await h.call('connect_device', { sessionId: 's2', capture: true })).isError).toBe(true)
    expect(h.client.bootDevice).not.toHaveBeenCalled()
    answer()
    await verifying
  })

  it('fails the connect when the listing was lost with the session (CodeRabbit, #1411)', async () => {
    const h = harness()
    joined(h, false)
    h.client.listDevices.mockRejectedValue(new Error('WebSocket closed'))
    h.client.holds.mockReturnValue(false)
    expect((await h.call('connect_device', { sessionId: 's1' })).isError).toBe(true)
  })

  it('sends one boot when two connects start the same device\'s screen (CodeRabbit, #1411)', async () => {
    const h = harness()
    joined(h, false)
    h.client.listDevices.mockResolvedValue(listed('booted') as never)
    let booted!: () => void
    h.client.bootDevice.mockImplementation(() => new Promise<void>((r) => { booted = r }))
    const first = h.json('connect_device', { sessionId: 's1' })
    await vi.waitFor(() => expect(booted).toBeDefined())
    const second = h.json('connect_device', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 5))
    booted()
    expect((await first).body['watchNote']).toBeUndefined()
    expect((await second).body['watchNote']).toBeUndefined()
    expect(h.client.bootDevice).toHaveBeenCalledTimes(1)
  })

  it('fails the connect when the session was left during a listing that shows the device off (CodeRabbit, #1411)', async () => {
    const h = harness()
    joined(h, false)
    h.client.listDevices.mockResolvedValue(listed('shutdown') as never)
    h.client.holds.mockReturnValue(false)
    expect((await h.call('connect_device', { sessionId: 's1' })).isError).toBe(true)
  })

  it('fails the connect with the relay\'s reason when it ended the session during the listing (CodeRabbit, #1411)', async () => {
    const h = harness()
    joined(h, false)
    h.client.listDevices.mockResolvedValue([] as never)
    h.client.holds.mockReturnValue(false)
    h.client.notHeld.mockReturnValue(new Error('The relay ended session s1 (agent-disconnected).'))
    const r = await h.call('connect_device', { sessionId: 's1' })
    expect(r.isError).toBe(true)
    expect(JSON.stringify(r.content)).toContain('agent-disconnected')
  })

  it('does not boot on a rejoin when a capture opened on the device during the listing (CodeRabbit, #1411)', async () => {
    const h = harness()
    joined(h, false)
    let answer!: (v: unknown) => void
    h.client.listDevices.mockImplementationOnce(() => new Promise((r) => { answer = r }) as never)
    const rejoin = h.json('connect_device', { sessionId: 's1' })
    await vi.waitFor(() => expect(answer).toBeDefined())
    joined(h, true)
    await h.call('connect_device', { sessionId: 's1', capture: true })
    answer(listed('booted'))
    expect((await rejoin).body['watchNote']).toBeDefined()
    expect(h.client.bootDevice).not.toHaveBeenCalled()
  })

  it('makes a Verify wait for a boot that is starting its device\'s screen', async () => {
    const h = harness()
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    joined(h, false)
    h.client.listDevices.mockResolvedValue([{ platform: 'ios', devices: [{ sessionId: 's2', id: 'dev-2', status: 'booted' }] }] as never)
    let booted!: () => void
    h.client.bootDevice.mockImplementation(() => new Promise<void>((r) => { booted = r }))
    const connecting = h.json('connect_device', { sessionId: 's2' })
    await vi.waitFor(() => expect(booted).toBeDefined())
    const verifying = h.call('capture_flow', { sessionId: 's2', name: 'l' })
    await new Promise((r) => setTimeout(r, 5))
    expect(h.client.runReset).not.toHaveBeenCalled()
    booted()
    await connecting
    expect(JSON.parse((await verifying).content[0]!.text!)['verified']).toBe(true)
    // The Verify and the replay of its names, both after the boot.
    expect(h.client.runReset).toHaveBeenCalledTimes(2)
  })

  it('boots nothing it cannot find, and says why the watch page waits', async () => {
    const h = harness()
    joined(h, false)
    h.client.listDevices.mockRejectedValue(new Error('Request timed out'))
    expect((await h.json('connect_device', { sessionId: 's1' })).body['watchNote']).toMatch(/call boot_device/)
    // A session whose agent is away is left out of the listing, and the relay would refuse a boot there.
    h.client.listDevices.mockResolvedValue([{ platform: 'ios', devices: [] }] as never)
    expect((await h.json('connect_device', { sessionId: 's1' })).body['watchNote']).toMatch(/agent is not connected/)
    expect(h.client.bootDevice).not.toHaveBeenCalled()
  })
})

// #1496: a client that asked for progress (`progressToken`) hears the call is alive, and the steps of a replay.
describe('progress notifications', () => {
  type Sent = { method: string; params: { progressToken: string | number; progress: number; message?: string } }
  const progressClient = (token: string | number | null = 'p1') => {
    const sent: Sent[] = []
    return { sent, extra: { ...(token !== null ? { _meta: { progressToken: token } } : {}), sendNotification: vi.fn(async (n: Sent) => { sent.push(n) }) } }
  }
  const manualHeartbeat = () => {
    const ticks: Array<() => void> = []
    let stopped = 0
    return { ticks, stopped: () => stopped, heartbeat: (tick: () => void) => { ticks.push(tick); return () => { stopped++ } } }
  }

  it('beats while a call runs, then names each step of a run_flow, and stops when the call returns', async () => {
    const beat = manualHeartbeat()
    const h = harness({ progressHeartbeat: beat.heartbeat })
    let installed!: () => void
    h.client.installApp.mockImplementation(() => new Promise<void>((r) => { installed = r }))
    await h.call('connect_device', { sessionId: 's1' })
    const p = progressClient()
    const running = h.call('run_flow', { sessionId: 's1', buildId: 7, flow: 'steps:\n  - launchApp\n  - tapOn: { id: login }\n' }, p.extra)
    await vi.waitFor(() => expect(beat.ticks).toHaveLength(1))
    beat.ticks[0]!()
    beat.ticks[0]!()
    await vi.waitFor(() => expect(h.client.installApp).toHaveBeenCalled())
    installed()
    const res = await running
    expect(res.isError).toBeFalsy()
    expect(p.sent.map((n) => [n.method, n.params.progressToken, n.params.progress, n.params.message])).toEqual([
      ['notifications/progress', 'p1', 1, undefined],
      ['notifications/progress', 'p1', 2, undefined],
      ['notifications/progress', 'p1', 3, 'step 1: launchApp'],
      ['notifications/progress', 'p1', 4, 'step 2: tapOn(id="login")'],
    ])
    expect(p.sent.every((n) => !('total' in n.params))).toBe(true)
    expect(beat.stopped()).toBe(1)
    // A beat after the last step repeats the line it is on, so a client showing the message does not go blank.
    beat.ticks[0]!()
    expect(p.sent.at(-1)!.params).toEqual({ progressToken: 'p1', progress: 5, message: 'step 2: tapOn(id="login")' })
  })

  // CodeRabbit, #1508: the reconnect's handshake can take its whole 10 s, and a beat started after it would come 20 s in.
  it('beats while the socket reconnects, before the tool runs, and stops when a released session ends the call', async () => {
    const beat = manualHeartbeat()
    const h = harness({ progressHeartbeat: beat.heartbeat })
    let reconnected!: () => void
    h.client.reconnectIfClosed.mockImplementation(() => new Promise<void>((r) => { reconnected = r }))
    h.client.releasedByReconnect.mockImplementation(() => 'the relay released it')
    const p = progressClient()
    const running = h.call('tap', { sessionId: 's1', element: { id: 'login' } }, p.extra)
    await vi.waitFor(() => expect(beat.ticks).toHaveLength(1))
    beat.ticks[0]!()
    expect(p.sent).toHaveLength(1)
    reconnected()
    const res = await running
    expect(res.isError).toBe(true)
    expect(beat.stopped()).toBe(1)
  })

  it('sends nothing, and starts no heartbeat, for a client that did not ask', async () => {
    const beat = manualHeartbeat()
    const h = harness({ progressHeartbeat: beat.heartbeat })
    await h.call('connect_device', { sessionId: 's1' })
    const p = progressClient(null)
    const res = await h.call('run_flow', { sessionId: 's1', flow: 'steps:\n  - tapOn: { id: login }\n' }, p.extra)
    expect(res.isError).toBeFalsy()
    expect(beat.ticks).toHaveLength(0)
    expect(p.extra.sendNotification).not.toHaveBeenCalled()
  })

  it('stops the heartbeat when the tool throws, and a client that went away does not fail the call', async () => {
    const beat = manualHeartbeat()
    const h = harness({ progressHeartbeat: beat.heartbeat })
    await h.call('connect_device', { sessionId: 's1' })
    // A plain function, not vi.fn: a spy settles the promise it returns, which would hide an unhandled rejection.
    let tried = 0
    const extra = { _meta: { progressToken: 7 }, sendNotification: () => { tried++; return Promise.reject(new Error('transport closed')) } }
    // Every tool turns its own failures into a result, so a handler that rejects is reached only by input it cannot
    // even destructure: what an unexpected throw inside any tool looks like to the wrapper.
    await expect(h.call('run_flow', null as never, extra)).rejects.toThrow()
    expect(beat.stopped()).toBe(1)
    beat.ticks[0]!()
    await new Promise((r) => setTimeout(r, 0))
    expect(tried).toBe(1)
  })

  it('names which replay of a Verify each step is in, without what is typed', async () => {
    const h = harness({ progressHeartbeat: () => () => {} })
    await h.call('connect_device', { sessionId: 's1', capture: true })
    await h.call('launch_app', { sessionId: 's1', buildId: 7 })
    await h.call('tap', { sessionId: 's1', element: { id: 'login' } })
    h.show([LOGIN, field({ identifier: 'email', secure: false })])
    await h.call('type_text', { sessionId: 's1', text: 'qa@example.com' })
    const p = progressClient()
    const res = await h.call('capture_flow', { sessionId: 's1', name: 'l' }, p.extra)
    expect(JSON.parse(res.content[0]!.text!)['verified']).toBe(true)
    expect(p.sent.map((n) => n.params.message)).toEqual([
      'Verify replay 1, step 1: clearState',
      'Verify replay 1, step 2: launchApp',
      'Verify replay 1, step 3: tapOn(id="login")',
      'Verify replay 1, step 4: inputText (14 chars)',
      'Verify replay 2, step 1: clearState',
      'Verify replay 2, step 2: launchApp',
      'Verify replay 2, step 3: tapOn("Log in")',
      'Verify replay 2, step 4: inputText (14 chars)',
    ])
    expect(p.sent.map((n) => n.params.progress)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(JSON.stringify(p.sent)).not.toContain('qa@example.com')
  })
})
