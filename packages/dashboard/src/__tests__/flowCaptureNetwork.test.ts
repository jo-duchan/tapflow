import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { CapturedStep, RawStep } from '@tapflowio/flow-runner/browser'
import type { CaptureSnapshot } from '@tapflowio/protocol/capture'
import type { NetworkStatePayload } from '@tapflowio/protocol'
import type { BrowserInbound } from '@/lib/types'

// Network switches in Match and Verify (#1552): made on the device by the engine's own rules, and the device's network
// left as the person had it. The matching and the judging are the engine's, unstubbed; only the settle wait is.
const log: string[] = []
/** A settle takes this long, as it does on a device: what a switch right after a tap must not wait for. */
const SETTLES_MS = 1_500
let time = 0
const clock = { now: () => time, sleep: async (ms: number) => { log.push(`sleep ${ms}`); time += ms } }
const ran: { options?: { notObserved?: ReadonlySet<unknown> } } = {}
vi.mock('@tapflowio/flow-runner/browser', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tapflowio/flow-runner/browser')>()),
  waitForStableScreen: async () => { log.push('settle'); time += SETTLES_MS; return { elements: [] } },
  replayStep: async (_c: unknown, _s: string, raw: RawStep) => { log.push(raw.kind); time += 100 },
  runFlow: async (_f: unknown, _d: unknown, options: { notObserved?: ReadonlySet<unknown> }) => { log.push('run'); ran.options = options; return { status: 'passed', steps: [], ...result } },
}))

const { endReplay, loadSnapshot, matchRange, networkOf, PauseLease, verifyFlow } = await import('@/lib/flowCapture/runner')
const { DashboardSessionChannel } = await import('@/lib/flowCapture/channel')
const { toFlowSteps, flowSteps } = await import('@tapflowio/flow-runner/browser')
type Tap = ConstructorParameters<typeof PauseLease>[0]
type Channel = Parameters<typeof matchRange>[1]

const tap = { sessionId: 's1', platform: 'ios', buildId: 7, postures: () => ({ postures: [] }), chrome: () => null } as unknown as Tap
let answer: (offline: boolean) => unknown
let reset: { done: string[]; failed: string[] } | undefined
let lost = 0
let result: object = {}
const channel = () => ({
  runReset: async () => { log.push('reset'); return reset },
  clearState: async () => {},
  setKeyboard: async () => 'done',
  setOrientation: async () => {},
  launchApp: async () => { log.push('launch app') },
  queryUITreeWithTurn: async () => ({ elements: [] }),
  screenshot: async () => { throw new Error('none') },
  chrome: async () => null,
  setNetwork: async (_s: string, offline: boolean) => {
    log.push(offline ? 'offline' : 'online')
    const a = answer(offline)
    if (a instanceof Error) throw a
    return a
  },
  networkLost: () => lost,
}) as unknown as Channel

const at = (t: number, step: object, end = t) => ({ at: t, endAt: end, outcome: 'landed', messages: [], ...step }) as unknown as RawStep
const press = (t: number, over = {}) => at(t, { kind: 'tap', point: [0.5, 0.5], ...over }, t + 50)
const launch = (t: number, over = {}) => at(t, { kind: 'launch', buildId: 7, messages: [{ at: t, msg: { type: 'app:launch' } }], ...over })
const net = (t: number, offline: boolean, over = {}) => at(t, { kind: 'network', offline, messages: [{ at: t, msg: { type: 'network:set' } }], ...over })

async function match(steps: RawStep[], opts: { after?: 'online' | 'offline'; signal?: AbortSignal; on?: Channel; observed?: (index: number, seen: unknown) => void } = {}): Promise<CapturedStep[]> {
  const lease = new PauseLease(tap)
  try {
    return await matchRange(tap, opts.on ?? channel(), lease, steps, { start: 0, end: steps.length }, null,
      { onStep: vi.fn(), clock, signal: opts.signal ?? new AbortController().signal, ...(opts.observed ? { onObserved: opts.observed } : {}) }, undefined, opts.after)
  } finally { await lease.stop() }
}
const said = (steps: CapturedStep[]) => flowSteps(toFlowSteps(steps)).map((s) => (s.type === 'setNetwork' ? s.network : s.type))
const sent = () => log.filter((l) => !/^(settle|sleep|reset|observed)/.test(l))

beforeEach(() => {
  log.length = 0
  time = 0
  lost = 0
  result = {}
  answer = (offline) => ({ offline, available: true })
  reset = { done: ['network'], failed: [] }
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ttlMs: 30_000 }))))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('a switch in the range', () => {
  it('is made on the device and written as setNetwork, and the device is put back online', async () => {
    const steps = await match([launch(0), net(60_000, true), press(120_000), net(180_000, false), press(240_000)])
    expect(sent()).toEqual(['launch', 'offline', 'tap', 'online', 'tap'])
    expect(said(steps)).toEqual(['launchApp', 'offline', 'tapOn', 'online', 'tapOn'].map((s) => (s === 'tapOn' ? 'tapPoint' : s)))
    log.length = 0
    await match([launch(0), net(60_000, true)])
    expect(sent()).toEqual(['launch', 'offline', 'online'])
  })

  // A short upload is over within the settle: the switch is there to cut it.
  it('right after a tap is made at its recorded pace, with no read between', async () => {
    await match([launch(0), press(10_000), net(10_850, true), press(60_000)], { observed: (i, seen) => log.push(`observed ${i} ${seen}`) })
    const from = log.indexOf('tap')
    // Said to have brought nothing, once: the screen after the switch is not the tap's.
    expect(log.slice(from, from + 4)).toEqual(['tap', 'observed 1 null', 'sleep 800', 'offline'])
    expect(log.filter((l) => l.startsWith('observed 1'))).toHaveLength(1)
  })

  // A Send key settles before the next step like typing does, unless a switch is there to cut what it sent.
  it('right after a key that sends is not kept waiting for the screen either', async () => {
    await match([launch(0), at(10_000, { kind: 'imeAction' }), net(10_900, true), at(60_000, { kind: 'imeAction' }), net(90_000, false)])
    const from = log.indexOf('imeAction')
    expect(log.slice(from, from + 3)).toEqual(['imeAction', 'sleep 900', 'offline'])
    const later = log.lastIndexOf('imeAction')
    expect(log.slice(later, later + 2)).toEqual(['imeAction', 'settle'])
  })

  it('made later waits for the screen the tap brought', async () => {
    await match([launch(0), press(10_000), net(20_000, true)])
    const from = log.indexOf('tap')
    expect(log.slice(from, from + 3)).toEqual(['tap', 'settle', 'offline'])
  })

  it('the device refused is not made', async () => {
    const steps = await match([launch(0), net(60_000, true, { outcome: 'refused' })])
    expect(sent()).toEqual(['launch'])
    expect(steps[1]).toMatchObject({ step: null, skipped: 'refused' })
  })

  it('stops the replay when the device does not take it, and puts it back', async () => {
    answer = (offline) => (offline ? { offline: false, available: false, reason: 'filter-unavailable' } : { offline: false, available: true })
    await expect(match([launch(0), net(60_000, true), press(90_000)])).rejects.toThrow(/network filter/)
    expect(sent()).not.toContain('tap')
  })

  it('stops the replay when the device came back online by itself', async () => {
    const on = channel()
    const going = match([launch(0), net(60_000, true), press(90_000)], { on })
    answer = (offline) => { if (offline) queueMicrotask(() => { lost = 1 }); return { offline, available: true } }
    await expect(going).rejects.toThrow(/came back online by itself/)
    expect(sent()).not.toContain('tap')
  })
})

describe('a range that began offline', () => {
  it('starts the app offline when the range has the launch', async () => {
    // An iOS app that has not started cannot take it: enough here, and asked again after the launch.
    let up = false
    answer = (offline) => { const a = !offline || up ? { offline, available: true } : { offline, available: false, reason: 'awaiting-app' }; up = true; return a }
    const steps = await match([launch(0, { whileOffline: true }), press(9_000, { whileOffline: true })])
    expect(sent()).toEqual(['offline', 'launch', 'offline', 'tap', 'online'])
    expect(said(steps)).toEqual(['offline', 'launchApp', 'tapPoint'])
  })

  it('goes offline after the launch the flow adds', async () => {
    const steps = await match([press(9_000, { whileOffline: true })])
    expect(sent()).toEqual(['launch app', 'offline', 'tap', 'online'])
    // Loaded first, as the flow's `launchApp` lets it.
    expect(log.slice(log.indexOf('launch app'), log.indexOf('offline'))).toContain('settle')
    expect(said(steps)).toEqual(['launchApp', 'offline', 'tapPoint'])
  })

  it('does not say it twice when the range goes offline first, nor start the app before it', async () => {
    const steps = await match([net(0, true, { whileOffline: true }), launch(5_000, { whileOffline: true })])
    expect(sent()).toEqual(['offline', 'launch', 'offline', 'online'])
    expect(said(steps)).toEqual(['offline', 'launchApp'])
  })

  // Written before the launch, the turn hid it, and the flow started the app online ahead of it.
  it('held sideways still starts with its own launch', async () => {
    const chrome = { framePng: 'x', streamRotation: 90 }
    const steps = await match([net(0, true, { chrome }), launch(5_000, { chrome }), press(9_000, { chrome })])
    expect(said(steps)).toEqual(['offline', 'launchApp', 'setOrientation', 'tapPoint'])
  })

  it('held sideways and cleared first, still starts with its own launch, with no read of the stopped app', async () => {
    const chrome = { framePng: 'x', streamRotation: 90 }
    const clear = at(0, { kind: 'clearState', bundleId: 'com.x', chrome })
    const steps = await match([clear, net(4_000, true, { chrome }), launch(9_000, { chrome }), press(12_000, { chrome })])
    expect(said(steps)).toEqual(['clearState', 'offline', 'launchApp', 'setOrientation', 'tapPoint'])
    expect(log.slice(log.indexOf('clearState'), log.indexOf('offline'))).not.toContain('settle')
  })

  it('goes offline first when the range brings it back', async () => {
    const steps = await match([net(0, false, { whileOffline: true }), press(5_000)])
    expect(said(steps)).toEqual(['launchApp', 'offline', 'online', 'tapPoint'])
  })
})

describe('the network the person had', () => {
  it('is put back after a Match and a Verify that switched nothing, since the reset brought it online', async () => {
    await match([launch(0)], { after: 'offline' })
    expect(sent()).toEqual(['launch', 'offline'])
    log.length = 0
    const lease = new PauseLease(tap)
    await verifyFlow(tap, channel(), lease, { name: 'f', steps: [] }, {}, () => {}, undefined, undefined, undefined, { after: 'offline' })
    await lease.stop()
    expect(sent()).toEqual(['run', 'offline'])
  })

  it('is taken online first where the reset could not', async () => {
    reset = { done: [], failed: ['network'] }
    await match([launch(0)], { after: 'offline' })
    expect(sent()).toEqual(['online', 'launch', 'offline'])
  })

  it('is put back when the replay is stopped, before the next one begins', async () => {
    const stop = new AbortController()
    const on = channel()
    answer = (offline) => { if (offline) stop.abort(); return { offline, available: true } }
    const first = match([launch(0), net(60_000, true), press(90_000)], { signal: stop.signal, on }).catch(() => log.push('stopped'))
    const second = match([launch(0)], { on })
    await Promise.all([first, second])
    expect(log.filter((l) => /^(offline|online|reset)$/.test(l))).toEqual(['reset', 'offline', 'online', 'reset'])
  })

  it('is read from the last report in the capture', () => {
    const snapshot = (...offline: boolean[]) => ({ entries: offline.map((o, i) => ({ at: i, kind: 'network', offline: o })) }) as unknown as CaptureSnapshot
    expect(networkOf(snapshot())).toBe('online')
    expect(networkOf(snapshot(false, true))).toBe('offline')
    expect(networkOf(snapshot(true, false))).toBe('online')
  })

  it('is where a switch not answered yet was to take it, unless the device refused', () => {
    const set = { at: 1, kind: 'input', msg: { type: 'network:set', requestId: 'a', payload: { offline: true } } }
    const of = (...entries: object[]) => networkOf({ entries: [{ at: 0, kind: 'network', offline: false }, ...entries] } as unknown as CaptureSnapshot)
    expect(of(set)).toBe('offline')
    expect(of(set, { at: 2, kind: 'ack', requestId: 'a', ok: false })).toBe('online')
    expect(of(set, { at: 2, kind: 'network', offline: false })).toBe('online')
  })

  it('is said when it could not be put back, by a Match and by the engine in a Verify', async () => {
    const left = vi.fn()
    answer = (offline) => ({ offline: !offline, available: true })
    const lease = new PauseLease(tap)
    await matchRange(tap, channel(), lease, [launch(0)], { start: 0, end: 1 }, null, { onStep: vi.fn(), clock, signal: new AbortController().signal, onNetworkLeft: left }, undefined, 'offline')
    expect(left).toHaveBeenCalledTimes(1)
    result = { networkNotRestored: 'still off' }
    await verifyFlow(tap, channel(), lease, { name: 'f', steps: [] }, {}, () => {}, undefined, undefined, undefined, { onNetworkLeft: left })
    await lease.stop()
    expect(left).toHaveBeenLastCalledWith('still off')
  })
})

describe('Verify', () => {
  it('does not watch a tap a switch cuts short', async () => {
    const steps = await match([launch(0), press(10_000), net(10_800, true), press(60_000), net(90_000, false)])
    const flow = { name: 'f', steps: flowSteps(toFlowSteps(steps)) }
    const lease = new PauseLease(tap)
    await verifyFlow(tap, channel(), lease, flow, {}, () => {}, undefined, undefined, undefined, { captured: toFlowSteps(steps).steps })
    await lease.stop()
    expect(flow.steps.map((s) => ran.options!.notObserved!.has(s))).toEqual([false, true, false, false, false])
  })
})

describe('a dialog closed under a replay', () => {
  const opened = () => {
    const out: Array<{ type: string; payload?: unknown }> = []
    const heard = new Set<(m: BrowserInbound) => void>()
    let dropped = false
    const viewer = { sessionId: 's1', chrome: () => null, postures: () => ({ postures: [] }), subscribe: (f: (m: BrowserInbound) => void) => { heard.add(f); return () => { heard.delete(f) } }, onConnectionLost: () => () => {},
      send: (m: { type: string }) => { if (dropped) return false; out.push(m); return true } } as unknown as Tap
    return { out, heard, drop: () => { dropped = true }, hear: (m: BrowserInbound) => { for (const f of [...heard]) f(m) }, channel: new DashboardSessionChannel(viewer) }
  }

  it('puts the network back at once, and only once', async () => {
    const { out, channel } = opened()
    channel.networkAfter = 'online'
    void channel.close()
    await channel.setNetwork('s1', false).catch(() => {})
    expect(out).toEqual([expect.objectContaining({ type: 'network:set', payload: { offline: false } })])
  })

  // Verify's engine takes no signal: a tap it sent after the close was recorded as the person's.
  it('touches the device no more, but lifts a finger still down', async () => {
    const { out, channel } = opened()
    const swipe = channel.swipe('s1', [0.5, 0.8], [0.5, 0.2], 40).catch(() => {})
    await Promise.resolve()
    channel.networkAfter = 'online'
    void channel.close()
    await swipe
    await channel.tap('s1', 0.5, 0.5).catch(() => {})
    const sent = out.map((m) => m.type)
    expect(sent[0]).toBe('input:touch:start')
    expect(sent.slice(-3)).toEqual(['input:touch:cancel', 'input:touch:end', 'network:set'])
  })

  it('asks again while the device cannot say where it is', async () => {
    const { out, channel, hear } = opened()
    const say = (n: number, payload: NetworkStatePayload) => hear({ type: 'network:state', sessionId: 's1', requestId: (out[n] as unknown as { requestId: string }).requestId, payload })
    channel.networkAfter = 'offline'
    const ended = channel.close()
    say(0, { offline: true, available: false, reason: 'state-unconfirmed' })
    await vi.waitFor(() => expect(out).toHaveLength(2))
    say(1, { offline: true, available: true })
    await ended
    expect(out).toHaveLength(2)
  })

  // The reset's own network step can come after the person's switch, and undoes it.
  it.each([true, false])('leaves the network where the person put it while it waited for the reset (offline: %s)', async (offline) => {
    const { out, channel, hear } = opened()
    const id = (n: number) => (out[n] as unknown as { requestId: string }).requestId
    channel.networkAfter = 'offline'
    void channel.runReset('s1', []).catch(() => {})
    const ended = channel.close()
    hear({ type: 'network:state', sessionId: 's1', requestId: 'the toolbar', payload: { offline: !offline, available: true } })
    hear({ type: 'network:state', sessionId: 's1', requestId: 'the toolbar', payload: { offline, available: true } })
    // The reset's own report names no request.
    hear({ type: 'network:state', sessionId: 's1', payload: { offline: false, available: true } })
    expect(out).toHaveLength(1)
    hear({ type: 'device:run-reset-done', sessionId: 's1', requestId: id(0), report: { done: [], failed: [] } })
    await vi.waitFor(() => expect(out).toHaveLength(2))
    expect(out[1]).toMatchObject({ type: 'network:set', payload: { offline } })
    hear({ type: 'network:state', sessionId: 's1', requestId: id(1), payload: { offline, available: true } })
    await ended
  })

  it('ends at once when the socket is gone, with a finger down', async () => {
    const { channel, drop } = opened()
    const swipe = channel.swipe('s1', [0.5, 0.8], [0.5, 0.2], 40).catch(() => {})
    await Promise.resolve()
    channel.networkAfter = 'offline'
    drop()
    await channel.close()
    await swipe
  })

  // Read before the answer, the network is where the replay left it, and the pause would end under the next replay.
  it('holds the pause, and the next opening\'s snapshot, until the device has answered', async () => {
    const { out, channel, hear } = opened()
    const done: string[] = []
    channel.networkAfter = 'offline'
    endReplay('s1', channel, { stop: async () => { done.push('unpaused') } })
    vi.stubGlobal('fetch', vi.fn(async () => { done.push('snapshot'); return new Response(null, { status: 404 }) }))
    const next = loadSnapshot(tap)
    await new Promise((r) => setTimeout(r, 0))
    expect(done).toEqual([])
    hear({ type: 'network:state', sessionId: 's1', requestId: (out[0] as unknown as { requestId: string }).requestId, payload: { offline: true, available: true } })
    await next
    expect(done).toEqual(['unpaused', 'snapshot'])
  })

  // The reset still running brings the device online after whatever is sent before it ends.
  it('waits for a reset still running before it takes the device offline again', async () => {
    const { out, channel, hear, heard } = opened()
    channel.networkAfter = 'offline'
    const reset = channel.runReset('s1', []).catch(() => {})
    const later = channel.close()
    await reset
    expect(out.map((m) => m.type)).toEqual(['device:run-reset'])
    const id = (n: number) => (out[n] as unknown as { requestId: string }).requestId
    hear({ type: 'device:run-reset-done', sessionId: 's1', requestId: id(0), report: { done: [], failed: [] } })
    await vi.waitFor(() => expect(out).toHaveLength(2))
    hear({ type: 'network:state', sessionId: 's1', requestId: id(1), payload: { offline: true, available: true } })
    await later
    expect(out.slice(1)).toEqual([expect.objectContaining({ type: 'network:set', payload: { offline: true } })])
    expect(heard.size).toBe(0)
  })

  it('sends nothing when no replay was running', () => {
    const { out, channel } = opened()
    expect(channel.close()).toBeUndefined()
    expect(out).toEqual([])
  })
})
