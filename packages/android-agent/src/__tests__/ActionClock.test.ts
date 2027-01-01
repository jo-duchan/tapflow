import { readFileSync } from 'fs'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ACTION_KINDS, ActionClock } from '../ActionClock.js'
import { AndroidAgent } from '../AndroidAgent.js'
import type { AdbWrapper } from '../AdbWrapper.js'
import { withScreen } from './screenOf'
import { serve } from './servedBy'

const kindsOf = (...wanted: string[]) => Object.entries(ACTION_KINDS).filter(([, kind]) => wanted.includes(kind)).map(([type]) => type)

describe('ActionClock', () => {
  const clock = () => { const c = { t: 1_000 }; return { c, actions: new ActionClock(() => c.t) } }

  it('counts from the reply, however long the action ran', () => {
    const { c, actions } = clock()
    expect(actions.recent('d')).toBe(false)
    actions.received('d', 'app:launch', 'r1')
    c.t += 5_000
    expect(actions.recent('d')).toBe(true)
    actions.answered('r1')
    c.t += 599
    expect(actions.recent('d')).toBe(true)
    c.t += 1
    expect(actions.recent('d')).toBe(false)
  })

  it('counts an action with no reply from when it came, and a message it does not know as one', () => {
    const { c, actions } = clock()
    for (const type of ['input:touch:move', 'device:something-new']) {
      actions.received('d', type, 'r1')
      expect(actions.recent('d')).toBe(true)
      c.t += 600
      expect(actions.recent('d')).toBe(false)
    }
  })

  it('is not moved by a read or its reply, nor by another device', () => {
    const { actions } = clock()
    for (const type of kindsOf('none')) actions.received('d', type, 'r1')
    actions.answered('r1')
    actions.received('other', 'app:launch', 'r2')
    expect(actions.recent('d')).toBe(false)
  })

  it('stays recent until the last of two actions ends', () => {
    const { c, actions } = clock()
    actions.received('d', 'app:launch', 'r1')
    actions.received('d', 'input:key', 'r2')
    actions.answered('r2')
    c.t += 5_000
    expect(actions.recent('d')).toBe(true)
  })

  it('gives up on a reply that never comes', () => {
    const { c, actions } = clock()
    actions.received('d', 'input:type', 'r1')
    c.t += 120_001
    expect(actions.recent('d')).toBe(false)
  })
})

describe('the agent and its clock', () => {
  // A new message the agent handles has to be sorted: left out, it would count as over the moment it came.
  it('names every message the agent handles, and no other', () => {
    const source = readFileSync(new URL('../AndroidAgent.ts', import.meta.url), 'utf8')
    const start = source.indexOf('private handleRelayMessage(')
    const body = source.slice(start, source.indexOf('\n  }\n', start))
    const handled = [...body.matchAll(/^ {6}case '([^']+)':/gm)].map((m) => m[1]!)
    expect(handled.length).toBeGreaterThan(30)
    expect([...handled].sort()).toEqual(Object.keys(ACTION_KINDS).sort())
  })

  beforeEach(() => {
    vi.useFakeTimers()
    for (const level of ['log', 'warn', 'error', 'info'] as const) vi.spyOn(console, level).mockImplementation(() => {})
  })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  const payloads: Record<string, object> = {
    'device:boot': { deviceId: 'avd:Pixel' }, 'device:shutdown': { deviceId: 'avd:Pixel' },
    'device:run-reset': { apps: ['com.example.app'] }, 'device:keyboard-set': { keyboard: 'en' },
    'app:install': { filePath: '/b.apk', bundleId: 'com.example.app' }, 'app:launch': { bundleId: 'com.example.app' },
    'app:clear-state': { bundleId: 'com.example.app' }, 'open-url': { url: 'https://example.com' },
    'network:set': { offline: true }, 'clipboard:read': { press: 'cut' }, 'clipboard:write': { text: 'x', press: 'paste' },
    'input:button': { name: 'home' }, 'input:type': { text: 'x' }, 'input:key': { code: 'Enter' },
    'input:rotate': { orientation: 'landscape' }, 'input:posture': { postureId: '1' },
  }

  /** An agent whose device does nothing until `open`, and then answers `undefined` or fails. */
  function stuck(fails: boolean, clipboard: boolean) {
    let open!: () => void
    const gate = new Promise<void>((resolve) => { open = resolve })
    const asked = { n: 0 }
    const call = async () => { asked.n++; await gate; if (fails) throw new Error('device failed'); return undefined }
    const setOffline = async (_serial: string, offline: boolean) => { await call(); return { confirmed: true, offline } }
    const known: Record<string, unknown> = {
      setAirplaneMode: setOffline, getSerial: () => 'emulator-5554', setSerial: () => {}, clearSerial: () => {}, then: undefined }
    const device = new Proxy({}, { get: (_t, name) => (name in known ? known[name as string] : call) })
    const agent = new AndroidAgent({}, device as unknown as AdbWrapper) as unknown as {
      deviceStates: Map<string, { boots: { booted: boolean }; backend: object }>; actions: ActionClock; ws: object; handleRelayMessage(m: object): void
      initDeviceStates(sessions: object[]): void; teardown: { settledProbe(): Promise<string> }
    }
    agent.ws = { readyState: 1, send: () => {} }
    agent.initDeviceStates([{ sessionId: 's1', deviceId: 'avd:Pixel' }])
    // The process table is the host's: a shutdown that failed is not this test's to look up.
    agent.teardown.settledProbe = async () => 'gone'
    // A press says how it went and never throws (`AndroidTouchHelper.pressButton`).
    const pressButton = async () => call().then(() => 'delivered', () => 'failed')
    const grpcClient = { getClipboard: call, setClipboard: call, close: () => {} }
    const state = agent.deviceStates.get('s1')!
    state.boots.booted = true
    serve(state.backend, { touchHelper: { pressButton, stop: () => {} }, ...(clipboard ? { grpcClient } : {}) })
    return { agent, open, asked }
  }

  for (const fails of [false, true]) {
    it.each(kindsOf('answered', 'awaited'))(`${fails ? 'a failed' : 'a done'} %s is over when it is, not when it came`, async (type) => {
      const { agent, open, asked } = stuck(fails, type.startsWith('clipboard:'))
      agent.handleRelayMessage({ type, sessionId: 's1', requestId: 'r1', payload: payloads[type] ?? {} })
      await vi.advanceTimersByTimeAsync(700)
      const recent = () => agent.actions.recent('avd:Pixel')
      // Where the handler reached the device, it is waiting there now.
      if (asked.n > 0 && !type.startsWith('input:touch') && !type.startsWith('input:pinch')) expect(recent()).toBe(true)
      open()
      const running = (agent.actions as unknown as { running: Map<string, unknown> }).running
      for (let i = 0; i < 4_000 && running.size > 0; i++) await vi.advanceTimersByTimeAsync(20)
      expect(running.size).toBe(0)
      if (asked.n > 0) {
        await vi.advanceTimersByTimeAsync(560)
        expect(recent()).toBe(true)
      }
      await vi.advanceTimersByTimeAsync(700)
      expect(recent()).toBe(false)
      reached.set(type, (reached.get(type) ?? 0) + asked.n)
    })
  }
  const reached = new Map<string, number>()
  it('held the device for each of those kinds but the ones with no gesture open', () => {
    expect(kindsOf('answered', 'awaited').filter((t) => !reached.get(t))).toEqual(['input:touch:end', 'input:pinch:end'])
  })

  it('tells a tree read whether the device was just acted on, and asks when the read runs', async () => {
    const dumpUiHierarchy = vi.fn((..._args: unknown[]) => new Promise<string>(() => {}))
    const agent = new AndroidAgent({}, { getSerial: () => 'emulator-5554', dumpUiHierarchy } as unknown as AdbWrapper) as unknown as {
      deviceStates: Map<string, object>; handleRelayMessage(m: object): void
    }
    agent.deviceStates.set('s1', withScreen({ sessionId: 's1', deviceId: 'avd:Pixel', input: { touchMove: () => {} } }))
    agent.handleRelayMessage({ type: 'ui:tree:request', sessionId: 's1', requestId: 'r1' })
    const keep = dumpUiHierarchy.mock.calls[0]![2] as { actedRecently: () => boolean }
    expect(keep.actedRecently()).toBe(false)
    agent.handleRelayMessage({ type: 'input:touch:move', sessionId: 's1', payload: { x: 0.5, y: 0.5 } })
    expect(keep.actedRecently()).toBe(true)
  })
})
