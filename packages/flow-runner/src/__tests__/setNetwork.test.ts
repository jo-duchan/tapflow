import { describe, it, expect } from 'vitest'
import type { BrowserToRelay, NetworkStatePayload, UIElement } from '@tapflowio/protocol'
import { runFlow, type EngineOptions, type FlowDriver } from '../engine.js'
import { SocketFlowDriver, type SessionDevice } from '../SocketFlowDriver.js'
import { SessionChannel, type RelayMsg } from '../sessionChannel.js'
import { parseFlow } from '../schema.js'
import { positionOf, switchNetwork } from '../network.js'
import { NetworkUnsupportedError } from '../errors.js'
import { flowToYaml } from '../capture/yaml.js'
import { stepHoldsSecret } from '../capture/secrets.js'

const save: UIElement = { role: 'button', label: 'Save', frame: { x: 0.25, y: 0.5, width: 0.5, height: 0.1 }, enabled: true }

const ONLINE: NetworkStatePayload = { offline: false, available: true }
const OFFLINE: NetworkStatePayload = { offline: true, available: true }
const WAITING: NetworkStatePayload = { offline: true, available: false, reason: 'awaiting-app' }

/** A device whose network answers come from `answer`; `calls` holds everything it was asked, in order. */
function device(answer: (offline: boolean, nth: number) => NetworkStatePayload | Error = (o) => (o ? OFFLINE : ONLINE)) {
  const calls: string[] = []
  let asked = 0
  let time = 0
  const d = {
    calls, lost: 0,
    clock: { now: () => time, sleep: async (ms: number) => { time += ms } },
    onLaunch: undefined as undefined | (() => void), onTap: undefined as undefined | (() => void),
  }
  const driver: FlowDriver = {
    queryUITree: async () => { time += 10; return [save] },
    tap: async () => { calls.push('tap'); d.onTap?.() },
    swipe: async () => {}, inputText: async () => {}, pressKey: async () => {}, openUrl: async () => {},
    launchApp: async () => { calls.push('launch'); d.onLaunch?.() },
    clearState: async () => { calls.push('clear') },
    screenshot: async () => { calls.push('screenshot'); return new Uint8Array([1]) },
    pressButton: async () => {}, longPress: async () => {}, pinch: async () => {}, setOrientation: async () => {}, setPosture: async () => {},
    setNetwork: async (offline) => {
      calls.push(offline ? 'offline' : 'online')
      const a = answer(offline, ++asked)
      if (a instanceof Error) throw a
      return a
    },
    networkLost: () => d.lost,
  }
  const run = (steps: string, opts: EngineOptions = {}) =>
    runFlow(parseFlow(`name: f\nappId: com.x\nsteps:\n${steps}`, 'f.yaml'), driver, { defaultTimeoutMs: 1000, clock: d.clock, ...opts })
  return Object.assign(d, { driver, run })
}

describe('setNetwork — the format', () => {
  it('takes offline or online and nothing else, and is written back as it was read', () => {
    const flow = parseFlow('steps:\n  - setNetwork: offline\n  - setNetwork: online\n', 'f.yaml')
    expect(flow.steps).toEqual([{ type: 'setNetwork', network: 'offline' }, { type: 'setNetwork', network: 'online' }])
    expect(parseFlow(flowToYaml(flow), 'g.yaml').steps).toEqual(flow.steps)
    for (const bad of ['off', 'true', '{ offline: true }']) {
      expect(() => parseFlow(`steps:\n  - setNetwork: ${bad}\n`, 'f.yaml')).toThrow(/"setNetwork" must be offline or online/)
    }
  })

  it('never reads as holding a typed secret', () => {
    expect(stepHoldsSecret({ type: 'setNetwork', network: 'online' }, ['online'])).toBe(false)
  })
})

describe('setNetwork — putting it back', () => {
  it('brings the device online after a pass, once the last screen is taken', async () => {
    const d = device()
    const r = await d.run('  - setNetwork: offline\n  - tapOn: Save\n', { captureLastScreen: true })
    expect(r.status).toBe('passed')
    expect(d.calls).toEqual(['offline', 'tap', 'screenshot', 'online'])
    expect(r.networkRestored).toBe('online')
  })

  it('brings it online after a failure too, once the failure is pictured', async () => {
    const d = device()
    const r = await d.run('  - setNetwork: offline\n  - assertVisible: { label: Gone, timeout: 1 }\n')
    expect(r).toMatchObject({ status: 'failed', failureKind: 'product', networkRestored: 'online' })
    expect(d.calls).toEqual(['offline', 'screenshot', 'online'])
  })

  it('puts back a switch that was never answered, since it may have landed', async () => {
    const d = device((o) => (o ? new Error('timed out') : ONLINE))
    const r = await d.run('  - setNetwork: offline\n')
    expect(r.status).toBe('failed')
    expect(d.calls.at(-1)).toBe('online')
  })

  it('sends nothing for a flow that switched nothing, or that ended online itself', async () => {
    const none = device()
    expect(await none.run('  - tapOn: Save\n')).not.toHaveProperty('networkRestored')
    expect(none.calls).toEqual(['tap'])
    const own = device()
    expect(await own.run('  - setNetwork: offline\n  - setNetwork: online\n')).not.toHaveProperty('networkRestored')
    expect(own.calls).toEqual(['offline', 'online'])
  })

  it('leaves it offline for a caller that had it offline, after a flow that only went online too', async () => {
    const d = device()
    const r = await d.run('  - setNetwork: online\n', { networkAfter: 'offline' })
    expect(d.calls).toEqual(['online', 'offline'])
    expect(r.networkRestored).toBe('offline')
    const same = device()
    await same.run('  - setNetwork: offline\n', { networkAfter: 'offline' })
    expect(same.calls).toEqual(['offline'])
  })

  it('says so when it could not, and leaves the flow as it ended', async () => {
    const d = device((o) => (o ? OFFLINE : { offline: true, available: false, reason: 'state-unconfirmed' }))
    const r = await d.run('  - setNetwork: offline\n  - tapOn: Save\n')
    expect(r.status).toBe('passed')
    expect(r.networkNotRestored).toBe('the device did not confirm the change')
    expect(d.calls.filter((c) => c === 'online').length).toBeGreaterThan(2)
    const dead = device((o) => (o ? OFFLINE : new Error('relay closed')))
    expect((await dead.run('  - setNetwork: offline\n')).networkNotRestored).toBe('relay closed')
  })

  it('does not take an unconfirmed online for the device being back', async () => {
    const guess: NetworkStatePayload = { offline: false, available: false, reason: 'state-unconfirmed' }
    const stuck = await device((o) => (o ? OFFLINE : guess)).run('  - setNetwork: offline\n')
    expect(stuck.networkNotRestored).toBe('the device did not confirm the change')
    expect(stuck).not.toHaveProperty('networkRestored')
    const late = await device((o, n) => (o ? OFFLINE : n < 5 ? guess : ONLINE)).run('  - setNetwork: offline\n')
    expect(late.networkRestored).toBe('online')
    const step = await device(() => guess).run('  - setNetwork: online\n')
    expect(step).toMatchObject({ status: 'failed', failureKind: 'environment' })
  })

  it('does not call a device left offline that never took the switch', async () => {
    // An image with no airplane-mode command: neither the read nor the write works. Or only the write does not.
    for (const says of [{ available: false, reason: 'state-unconfirmed' }, { offline: false, available: false, reason: 'state-unconfirmed' }] as NetworkStatePayload[]) {
      const d = device(() => says)
      const r = await d.run('  - setNetwork: offline\n')
      expect(r).toMatchObject({ status: 'failed', failureKind: 'environment' })
      expect(r).not.toHaveProperty('networkNotRestored')
      expect(d.calls.filter((c) => c === 'online')).toHaveLength(1)
    }
    // One answer that it went, or none at all, and it is owed.
    const went = await device((o, n) => (o && n === 1 ? { offline: true, available: false, reason: 'state-unconfirmed' } : { available: false, reason: 'state-unconfirmed' })).run('  - setNetwork: offline\n')
    expect(went).toHaveProperty('networkNotRestored')
    const silent = await device((o) => (o ? new Error('timed out') : { available: false, reason: 'state-unconfirmed' })).run('  - setNetwork: offline\n')
    expect(silent).toHaveProperty('networkNotRestored')
  })

  // An agent without `network-control`, which the relay answers for: nothing went to the device.
  it('puts nothing back on a device whose agent does not take the switch, and keeps the device', async () => {
    const d = device(() => new NetworkUnsupportedError('the agent cannot switch the network'))
    const result = await d.run('  - launchApp\n  - setNetwork: offline\n')
    expect(result).toMatchObject({ status: 'failed', failureKind: 'environment', deviceLacks: true })
    expect(result.networkNotRestored).toBeUndefined()
  })

  // The agent was replaced by one without the switch while the flow had the device offline.
  it('still owes an earlier switch the device took when a later one is refused', async () => {
    const d = device((_o, nth) => (nth === 1 ? OFFLINE : new NetworkUnsupportedError('the agent cannot switch the network')))
    expect((await d.run('  - setNetwork: offline\n  - setNetwork: online\n')).networkNotRestored).toBeDefined()
    expect(d.calls.filter((c) => c !== 'screenshot')).toEqual(['offline', 'online', 'online'])
  })

  it('owes a switch the device may have taken before it was asked again and refused', async () => {
    const d = device((_o, nth) => (nth === 1 ? { offline: true, available: false, reason: 'state-unconfirmed' } : new NetworkUnsupportedError('the agent cannot switch the network')))
    expect((await d.run('  - setNetwork: offline\n')).networkNotRestored).toBeDefined()
  })

  it('owes nothing for a refused switch after one it already undid', async () => {
    const d = device((o, nth) => (nth <= 2 ? (o ? OFFLINE : ONLINE) : new NetworkUnsupportedError('the agent cannot switch the network')))
    const result = await d.run('  - setNetwork: offline\n  - setNetwork: online\n  - setNetwork: offline\n')
    expect(result).toMatchObject({ status: 'failed', deviceLacks: true })
    expect(result.networkNotRestored).toBeUndefined()
    expect(d.calls.filter((c) => c !== 'screenshot')).toEqual(['offline', 'online', 'offline'])
  })

  it('puts it back when the run itself throws', async () => {
    const d = device()
    await expect(d.run('  - setNetwork: offline\n  - tapOn: Save\n', { onStep: (m) => { if (m.index === 1) throw new Error('host') } })).rejects.toThrow('host')
    expect(d.calls).toEqual(['offline', 'online'])
  })
})

describe('setNetwork — right after a touch', () => {
  // Watching a touch waits its screen out, and a short upload is over by then.
  it('goes straight on to the switch after a touch it is told not to watch', async () => {
    const flow = parseFlow('steps:\n  - tapOn: Save\n  - setNetwork: offline\n  - tapOn: Save\n', 'f.yaml')
    const d = device()
    const at: number[] = []
    d.onTap = () => { at.push(d.clock.now()) }
    const took: number[] = []
    const driver = { ...d.driver, setNetwork: async (offline: boolean) => { took.push(d.clock.now()); return d.driver.setNetwork!(offline) } }
    const run = await runFlow(flow, driver, { defaultTimeoutMs: 1000, clock: d.clock, observeEffects: true, notObserved: new Set([flow.steps[0]!]) })
    expect(run.steps.map((s) => 'observed' in s)).toEqual([false, false, true])
    expect(took[0]! - at[0]!).toBeLessThan(100)
  })
})

describe('setNetwork — when it is done', () => {
  it('waits for a running app to take it', async () => {
    const d = device((o, n) => (!o ? ONLINE : n < 3 ? WAITING : OFFLINE))
    expect((await d.run('  - setNetwork: offline\n')).status).toBe('passed')
    expect(d.calls).toEqual(['offline', 'offline', 'offline', 'online'])
  })

  it('fails as the environment\'s when no app ever takes it', async () => {
    const d = device((o) => (o ? WAITING : ONLINE))
    const r = await d.run('  - setNetwork: offline\n')
    expect(r).toMatchObject({ status: 'failed', failureKind: 'environment' })
    expect(r.failureMessage).toContain('no app launched through tapflow took the switch')
    // Past the 10 s an iOS app has to say so, and no longer than a few more.
    expect(d.clock.now()).toBeGreaterThan(10_000)
    expect(d.clock.now()).toBeLessThan(15_000)
  })

  it('goes offline before the app starts, and checks the app once it has', async () => {
    let up = false
    const d = device((o) => (!o ? ONLINE : up ? OFFLINE : WAITING))
    d.onLaunch = () => { up = true }
    const r = await d.run('  - setNetwork: offline\n  - clearState\n  - launchApp\n  - tapOn: Save\n')
    expect(r.status).toBe('passed')
    expect(d.calls).toEqual(['offline', 'clear', 'launch', 'offline', 'tap', 'online'])
  })

  it('does not start the app on an offline the device did not confirm', async () => {
    const guess: NetworkStatePayload = { offline: true, available: false, reason: 'state-unconfirmed' }
    const late = device((o, n) => (!o ? ONLINE : n < 3 ? guess : OFFLINE))
    await late.run('  - setNetwork: offline\n  - launchApp\n')
    expect(late.calls).toEqual(['offline', 'offline', 'offline', 'launch', 'offline', 'online'])
    const never = device((o) => (o ? guess : ONLINE))
    expect(await never.run('  - setNetwork: offline\n  - launchApp\n')).toMatchObject({ status: 'failed', failureKind: 'environment' })
    expect(never.calls).not.toContain('launch')
  })

  it('fails the launch when the app started while offline did not take it', async () => {
    const d = device((o, n) => (!o ? ONLINE : n === 1 ? WAITING : { offline: true, available: false, reason: 'hooks-not-installed' }))
    const r = await d.run('  - setNetwork: offline\n  - launchApp\n')
    expect(r).toMatchObject({ status: 'failed', failureKind: 'environment' })
    expect(r.failureMessage).toMatch(/^launchApp: the app was started offline, and the switch did not reach the app/)
  })

  it('asks nothing after a launch made online', async () => {
    const d = device()
    await d.run('  - launchApp\n  - setNetwork: offline\n  - setNetwork: online\n  - launchApp\n')
    expect(d.calls).toEqual(['launch', 'offline', 'online', 'launch'])
  })

  it('refuses a Mac with no filter, before a launch too, without blaming the device', async () => {
    for (const next of ['', '  - launchApp\n']) {
      for (const offline of [false, true]) {
        const d = device((o) => (o ? { offline, available: false, reason: 'filter-unavailable' } : ONLINE))
        const r = await d.run(`  - setNetwork: offline\n${next}`)
        expect(r).toMatchObject({ status: 'failed', failureKind: 'environment', deviceLacks: true })
        expect(d.calls).not.toContain('launch')
      }
    }
  })

  it('never goes on when the device stayed online', async () => {
    const d = device((o) => (o ? { offline: false, available: false, reason: 'unsupported-device' } : ONLINE))
    const r = await d.run('  - setNetwork: offline\n  - launchApp\n')
    expect(r).toMatchObject({ status: 'failed', failureKind: 'environment' })
    expect(r).not.toHaveProperty('deviceLacks')
    expect(d.calls).toEqual(['offline', 'screenshot', 'online'])
  })

  it('takes online on a device that cannot be steered, and not on one still offline', async () => {
    const ok = device(() => ({ offline: false, available: false, reason: 'filter-unavailable' }))
    expect((await ok.run('  - setNetwork: online\n')).status).toBe('passed')
    const no = device(() => ({ offline: true, available: false, reason: 'filter-unavailable' }))
    expect((await no.run('  - setNetwork: online\n')).status).toBe('failed')
    const unseen = device(() => ({ available: false, reason: 'state-unconfirmed' }))
    expect((await unseen.run('  - setNetwork: online\n')).status).toBe('failed')
  })

  it('fails as the environment\'s on a host that cannot switch', async () => {
    const d = device()
    delete d.driver.setNetwork
    const r = await d.run('  - setNetwork: offline\n')
    expect(r).toMatchObject({ status: 'failed', failureKind: 'environment' })
    // Nothing was switched, so nothing is owed: the device is good for the next flow.
    expect(r).not.toHaveProperty('networkNotRestored')
  })
})

describe('setNetwork — a device that came back online by itself', () => {
  it('fails the step it happened in, even one that passed', async () => {
    const d = device()
    d.onTap = () => { d.lost = 1 }
    const r = await d.run('  - setNetwork: offline\n  - tapOn: Save\n')
    expect(r).toMatchObject({ status: 'failed', failureKind: 'environment' })
    expect(r.failureMessage).toMatch(/^tapOn\("Save"\): the device came back online by itself/)
  })

  it('makes a check that failed under it the environment\'s, keeping what it said', async () => {
    const d = device()
    const query = d.driver.queryUITree
    d.driver.queryUITree = async (s) => { d.lost = 1; return query(s) }
    const r = await d.run('  - setNetwork: offline\n  - assertVisible: { label: No connection, timeout: 1 }\n')
    expect(r.failureKind).toBe('environment')
    expect(r.failureMessage).toMatch(/No connection.*came back online by itself/s)
  })

  it('takes it offline again for a caller that had it so', async () => {
    const d = device()
    d.onTap = () => { d.lost = 1 }
    const r = await d.run('  - setNetwork: offline\n  - tapOn: Save\n', { networkAfter: 'offline' })
    expect(r).toMatchObject({ status: 'failed', networkRestored: 'offline' })
    expect(d.calls).toEqual(['offline', 'tap', 'screenshot', 'offline'])
  })

  it('is not forgotten by the switch a launch sends again', async () => {
    const d = device()
    d.onLaunch = () => { d.lost = 1 }
    const r = await d.run('  - setNetwork: offline\n  - launchApp\n')
    expect(r.status).toBe('failed')
    expect(d.calls).toEqual(['offline', 'launch', 'screenshot', 'online'])
  })

  it('says nothing of one before the flow went offline', async () => {
    const d = device()
    d.lost = 3
    expect((await d.run('  - setNetwork: offline\n  - tapOn: Save\n')).status).toBe('passed')
  })
})

class Channel extends SessionChannel {
  readonly sent: BrowserToRelay[] = []
  protected send(msg: BrowserToRelay): void { this.sent.push(msg) }
  receive(msg: RelayMsg): void { this.dispatch(msg) }
  answer(payload: unknown, type = 'network:state', extra: Record<string, unknown> = {}): void {
    const { requestId } = this.sent.at(-1) as { requestId: string }
    this.receive({ type, sessionId: 's1', requestId, payload, ...extra })
  }
}
const sentOf = (ch: Channel) => ch.sent.map((m) => (m.type === 'network:set' ? `set ${m.payload.offline}` : m.type))

describe('SessionChannel.setNetwork', () => {
  it('resolves to the answer to its own request, an unavailable one too', async () => {
    const ch = new Channel()
    const p = ch.setNetwork('s1', true)
    ch.receive({ type: 'network:state', sessionId: 's1', payload: ONLINE })
    ch.answer(WAITING)
    await expect(p).resolves.toEqual(WAITING)
  })

  it('rejects as the environment\'s when the relay refused it or the answer says nothing', async () => {
    const run = async (reply: (ch: Channel) => void) => {
      const ch = new Channel()
      const driver = new SocketFlowDriver(ch as unknown as SessionDevice, 's1')
      const p = runFlow(parseFlow('steps:\n  - setNetwork: online\n', 'f.yaml'), driver, { defaultTimeoutMs: 20, networkAfter: 'online' })
      await Promise.resolve()
      reply(ch)
      await new Promise((r) => setTimeout(r, 5))
      reply(ch)
      return p
    }
    const refused = await run((ch) => ch.answer(undefined, 'network:error', { message: 'No booted device' }))
    expect(refused).toMatchObject({ failureKind: 'environment', failureMessage: expect.stringContaining('No booted device') })
    const odd = await run((ch) => ch.answer({ nonsense: 1 }))
    expect(odd).toMatchObject({ failureKind: 'environment', failureMessage: expect.stringContaining('could not be read') })
  })

  it('has nothing to undo when the relay says the agent does not take the switch', async () => {
    const ch = new Channel()
    const p = runFlow(parseFlow('steps:\n  - setNetwork: offline\n', 'f.yaml'), new SocketFlowDriver(ch as unknown as SessionDevice, 's1'), { defaultTimeoutMs: 20 })
    await Promise.resolve()
    ch.answer(undefined, 'network:error', { message: 'cannot switch', reason: 'unsupported' })
    const result = await p
    expect(result).toMatchObject({ deviceLacks: true, failureMessage: expect.stringContaining('cannot switch') })
    expect(result.networkNotRestored).toBeUndefined()
    ch.leaveSession('s1')
    expect(sentOf(ch)).toEqual(['set true', 'session:leave'])
  })

  it('brings the device online before it leaves, answered or not, and only a device it took offline', async () => {
    const answered = new Channel()
    const p = answered.setNetwork('s1', true)
    answered.answer(OFFLINE)
    await p
    answered.leaveSession('s1')
    expect(sentOf(answered)).toEqual(['set true', 'set false', 'session:leave'])

    const waiting = new Channel()
    const q = waiting.setNetwork('s1', true).catch((e: unknown) => e)
    waiting.leaveSession('s1')
    await q
    expect(sentOf(waiting)).toEqual(['set true', 'set false', 'session:leave'])

    const back = new Channel()
    const r = back.setNetwork('s1', true)
    back.answer(OFFLINE)
    await r
    const s = back.setNetwork('s1', false)
    back.answer(ONLINE)
    await s
    back.leaveSession('s1')
    expect(sentOf(back)).toEqual(['set true', 'set false', 'session:leave'])

    const guess = new Channel()
    for (const [offline, says] of [[true, OFFLINE], [false, { offline: false, available: false, reason: 'state-unconfirmed' }]] as const) {
      const t = guess.setNetwork('s1', offline)
      guess.answer(says)
      await t
    }
    guess.leaveSession('s1')
    expect(sentOf(guess)).toEqual(['set true', 'set false', 'set false', 'session:leave'])

    // An online answered only after a later offline was sent says nothing of that one.
    const crossed = new Channel()
    const on = crossed.setNetwork('s1', false)
    const { requestId } = crossed.sent.at(-1) as { requestId: string }
    const off = crossed.setNetwork('s1', true)
    crossed.receive({ type: 'network:state', sessionId: 's1', requestId, payload: ONLINE })
    crossed.answer(OFFLINE)
    await Promise.all([on, off])
    crossed.leaveSession('s1')
    expect(sentOf(crossed)).toEqual(['set false', 'set true', 'set false', 'session:leave'])

    const never = new Channel()
    never.leaveSession('s1')
    expect(sentOf(never)).toEqual(['session:leave'])
  })

  it('counts each time the device came back by itself, per session', () => {
    const ch = new Channel()
    const lost = { offline: false, available: false, reason: 'enforcement-lost' }
    ch.receive({ type: 'network:state', sessionId: 's1', payload: lost })
    ch.receive({ type: 'network:state', sessionId: 's1', payload: ONLINE })
    ch.receive({ type: 'network:state', sessionId: 's1', payload: lost })
    ch.receive({ type: 'network:state', sessionId: 's2', payload: ONLINE })
    expect([ch.networkLost('s1'), ch.networkLost('s2')]).toEqual([2, 0])
  })
})

describe('switchNetwork — one switch outside a flow', () => {
  const go = (d: ReturnType<typeof device>, to: 'offline' | 'online') => switchNetwork(d.driver.setNetwork!, d.clock, to)

  it('is done once the device says it is there', async () => {
    const d = device()
    expect(await go(d, 'offline')).toEqual({ done: true })
    expect(await go(d, 'online')).toEqual({ done: true })
    expect(d.calls).toEqual(['offline', 'online'])
  })

  it('asks a running app again, and gives up soon on one that is not there', async () => {
    expect(await go(device((_o, n) => (n < 3 ? WAITING : OFFLINE)), 'offline')).toEqual({ done: true })
    const none = device(() => WAITING)
    expect(await go(none, 'offline')).toMatchObject({ done: true, why: expect.stringContaining('no app') })
    expect(none.clock.now()).toBeLessThanOrEqual(2_000)
  })

  it('is not done on an unconfirmed answer, asked for longer, nor on a refusal, asked once', async () => {
    const unsure = device((offline) => ({ offline, available: false, reason: 'state-unconfirmed' }))
    expect(await go(unsure, 'offline')).toMatchObject({ done: false })
    expect(unsure.clock.now()).toBeGreaterThan(10_000)
    const refused = device(() => ({ offline: true, available: false, reason: 'filter-unavailable' }))
    expect(await go(refused, 'offline')).toMatchObject({ done: false, why: expect.stringContaining('network filter') })
    expect(refused.calls).toEqual(['offline'])
  })

  it('reads a position only from an answer that has one', () => {
    expect([OFFLINE, ONLINE, WAITING].map(positionOf)).toEqual(['offline', 'online', 'offline'])
    expect(positionOf({ offline: true, available: false, reason: 'state-unconfirmed' })).toBeUndefined()
    expect(positionOf({ available: false, reason: 'state-unconfirmed' })).toBeUndefined()
  })
})
