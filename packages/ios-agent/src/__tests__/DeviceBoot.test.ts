import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootAbandonMessage, BOOT_NO_SESSION_STATE, BOOT_OTHER_DEVICE, type Device } from '@tapflowio/agent-core'
import { DeviceBoot, type BootRequest } from '../DeviceBoot'
import { SessionBoots } from '../SessionBoots'

// The steps of a boot, in order, and where one that was overtaken gives up. `IOSAgent.test.ts` and
// `IOSAgent.stateResets.test.ts` hold the rest through the relay.

type Status = Device['status']

function setup(status: Status = 'shutdown') {
  const did: string[] = []
  const sent: Array<{ type: string }> = []
  const world = {
    connected: true, retier: false, folds: false, held: true, helperReady: Promise.resolve(true),
    fail: {} as Record<string, Error>, at: {} as Record<string, () => void>,
  }
  // Every step is noted, then whatever the test hung on it happens: the step fails, or something overtakes the boot.
  const step = (what: string) => { did.push(what); world.at[what]?.(); if (world.fail[what]) throw world.fail[what] }
  const note = (what: string) => () => { step(what) }
  const later = (what: string) => async () => { step(what) }
  const device = { id: 'a', name: 'iPhone', platform: 'ios', status, osVersion: 'iOS 26.5' } as Device
  const boots = new SessionBoots()
  const streamWs = { close: note('stream closed') }
  const state = {
    deviceId: 'a', sessionId: 's', boots, frame: { chrome: {} } as never,
    appLogs: { stop: note('stop logs'), resumeWatch: note('watch logs') },
    stream: { forViewer: note('viewer'), stopCapture: note('stop capture'), closeSocket: note('close socket'), open: async () => { step('open stream'); return streamWs as never }, start: note('start stream') },
    audio: { start: note('start audio'), stop: note('stop audio') },
    input: { restart: note('input'), stop: note('stop input'), awaitReady: later('touch ready'), softKeyboardVisible: true },
  }
  const boot = new DeviceBoot({
    simctl: {
      listDevices: async () => { step('list'); return [device] }, boot: later('boot'), shutdown: later('shutdown'), erase: later('erase'),
      waitUntilBooted: async () => { step('booted'); return { ...device, status: 'booted' } },
    },
    devices: { isMultiPanel: () => world.folds },
    foldables: { helper: () => ({ whenReady: () => world.helperReady, unavailableReason: () => null }) as never },
    physical: { last: () => 'portrait' },
    tiers: { needsRestart: () => world.retier, prepare: note('tier'), noteLeftRunning: note('tier as it is'), reported: () => 'lean' as never },
    app: { forget: note('forget app') },
    runner: { stopIfDevice: note('stop runner'), warm: note('warm tree'), unkeep: note('unkeep tree') },
    captures: { markEnded: note('capture ended'), freshRunner: async () => { step('fresh runner'); return true as never }, markBooted: note('capture booted') },
    runReset: { reset: async () => { step('run reset'); return { done: [], failed: [] } } },
    network: { arm: later('arm network') as never },
    appObserver: { prepare: later('prepare observer') as never },
    inApp: { forget: note('forget in-app'), arm: note('arm in-app'), allowTrees: (_id, on) => { step(`in-app trees ${on}`) } },
    observation: { boot: async () => { step('observation'); return true } },
    rotation: { beforeFirstFrame: later('turn') as never, standUp: later('stand up') as never, standUpFoldable: later('stand up folding') as never },
    frames: { sendFirst: async (_state, _device, isStale) => { step('frame'); return !isStale() } },
    networkRequests: { report: later('report network') },
    postures: { report: later('report posture') },
    keyboards: { afterBoot: note('keyboards') },
    session: () => (world.held ? state : undefined),
    connected: () => world.connected,
    stopGuest: note('stop helper'), showLitPanel: note('lit panel'), own: note('own'),
    runnerWaitMs: 30, helperReadyMs: 20,
    send: (m) => { sent.push(m); step(m.type) },
  })
  const run = (over: Partial<BootRequest> = {}, on: typeof state | null = state) => boot.boot(on ?? undefined, { sessionId: 's', deviceId: 'a', requestId: 'r', ...over })
  return { run, did, sent, state, boots, world }
}

const TAKEN_DOWN = ['viewer', 'stop logs', 'stop capture', 'stop audio', 'stop input', 'close socket', 'device:booting', 'list']
const PREPARED = ['forget in-app', 'arm network', 'prepare observer', 'arm in-app', 'in-app trees true', 'observation', 'capture booted']
const SHOWN = ['turn', 'input', 'session:deviceInfo', 'frame', 'touch ready', 'open stream', 'start stream', 'start audio']
const READY = ['own', 'device:ready', 'watch logs', 'report network', 'unkeep tree', 'keyboards']
const error = (message: string, requestId: string | undefined = 'r') => ({ type: 'device:boot-error', sessionId: 's', requestId, message })

afterEach(() => { vi.restoreAllMocks() })

describe('DeviceBoot', () => {
  it('brings a device up, prepares it before any app runs, and shows it', async () => {
    const s = setup()
    await s.run()
    expect(s.did).toEqual([...TAKEN_DOWN, 'stop helper', 'tier', 'boot', 'booted', ...PREPARED, ...SHOWN, ...READY])
    expect(s.sent.at(-1)).toEqual({ type: 'device:ready', sessionId: 's', requestId: 'r', payload: { deviceId: 'a', cold: true, serviceTier: 'lean' } })
    expect([s.boots.booted, s.boots.booting, s.state.input.softKeyboardVisible]).toEqual([true, false, false])
  })

  it('starts a running device over without restarting it, and keeps its keyboard and its helper', async () => {
    const s = setup('booted')
    await s.run({ warmTree: true, runReset: { clear: [] } as never })
    expect(s.did).toEqual([...TAKEN_DOWN, 'tier as it is', 'boot', 'booted', 'capture ended', 'fresh runner', 'run reset', ...PREPARED, ...SHOWN, ...READY.map((x) => (x === 'unkeep tree' ? 'warm tree' : x))])
    expect(s.sent.at(-1)).toMatchObject({ payload: { cold: false, runReset: { done: [], failed: [] } } })
    expect(s.state.input.softKeyboardVisible).toBe(true)
  })

  it('looks for no tree runner left from a capture on a device it starts', async () => {
    const s = setup()
    await s.run({ runReset: { clear: [] } as never })
    expect(s.did).toContain('run reset')
    expect(s.did).not.toContain('fresh runner')
  })

  it('leaves a capture running that this boot goes on observing', async () => {
    const s = setup('booted')
    await s.run({ observed: true })
    expect(s.did).not.toContain('capture ended')
  })

  it('erases a device only once it is off, and boots a failed erase back as it found it', async () => {
    const s = setup('booted')
    await s.run({ fullErase: true })
    expect(s.did.slice(TAKEN_DOWN.length, s.did.indexOf('booted'))).toEqual(['stop helper', 'forget app', 'stop runner', 'shutdown', 'erase', 'tier', 'boot'])
    const f = setup('booted')
    f.world.fail.erase = new Error('disk')
    await f.run({ fullErase: true })
    expect(f.did.slice(f.did.indexOf('erase'))).toEqual(['erase', 'boot', 'device:boot-error'])
    expect(f.sent.at(-1)).toEqual(error('disk'))
  })

  it('restarts a device on another tier than the run asks for', async () => {
    const s = setup('booted')
    s.world.retier = true
    await s.run({ serviceTier: { name: 'lean' } as never })
    expect(s.did.slice(TAKEN_DOWN.length, s.did.indexOf('booted'))).toEqual(['stop helper', 'forget app', 'stop runner', 'shutdown', 'tier', 'boot'])
  })

  it('erases a device whose data is gone and boots it once more, and no other', async () => {
    const s = setup()
    let first = true
    s.world.at.boot = () => { if (first) { first = false; throw new Error('Unable to boot device because its data is no longer present on disk') } }
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await s.run()
    expect(s.did.slice(s.did.indexOf('tier'), s.did.indexOf('booted'))).toEqual(['tier', 'boot', 'erase', 'boot'])
    const other = setup()
    other.world.fail.boot = new Error('busy')
    await other.run()
    expect(other.did).not.toContain('erase')
    expect(other.sent.at(-1)).toEqual(error('busy'))
  })

  // The step after it, which must not run.
  it.each([
    ['list', 'stop helper'], ['boot', 'booted'], ['booted', 'forget in-app'], ['prepare observer', 'arm in-app'], ['observation', 'capture booted'],
    ['turn', 'input'], ['frame', 'touch ready'], ['touch ready', 'start stream'], ['open stream', 'start stream'],
  ])('gives up when a newer boot starts at "%s", before "%s", and answers it once', async (at, next) => {
    const s = setup()
    let newer: { end(): void } | undefined
    s.world.at[at] = () => { newer ??= s.boots.begin() }
    await s.run()
    expect(newer).toBeDefined()
    expect(s.did).not.toContain(next)
    expect(s.sent.filter((m) => m.type === 'device:ready' || m.type === 'device:boot-error')).toEqual([error(bootAbandonMessage('superseded'))])
    // A socket that opened for it is closed.
    expect(s.did.filter((x) => x === 'stream closed')).toHaveLength(s.did.includes('open stream') ? 1 : 0)
  })

  it.each(['an erase', 'a change of tier'])('leaves the device to a newer boot that starts while it is taken down for %s', async (what) => {
    const s = setup('booted')
    s.world.retier = what === 'a change of tier'
    s.world.at.shutdown = () => { s.boots.begin() }
    await s.run({ fullErase: what === 'an erase', serviceTier: { name: 'lean' } as never })
    expect(s.did.slice(s.did.indexOf('shutdown'))).toEqual(['shutdown', 'device:boot-error'])
    expect(s.sent.at(-1)).toEqual(error(bootAbandonMessage('superseded')))
  })

  it('leaves in-app reads off for a boot overtaken while they were prepared', async () => {
    const s = setup()
    s.world.at['prepare observer'] = () => { s.boots.begin() }
    await s.run()
    expect(s.did).not.toContain('arm in-app')
  })

  it('says nothing for a boot nobody asked for, or whose session was dropped', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const s = setup()
    s.world.at.boot = () => { s.boots.begin() }
    await s.run({ requestId: undefined })
    const d = setup()
    d.world.at.boot = () => { d.boots.begin(); d.world.held = false }
    await d.run()
    for (const { sent } of [s, d]) expect(sent.map((m) => m.type)).toEqual(['device:booting'])
  })

  it('refuses another device, and no session, without touching anything', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const s = setup()
    await s.run({ deviceId: 'b' }); await s.run({ deviceId: 'b', requestId: undefined })
    await s.run({}, null); await s.run({ requestId: undefined }, null)
    expect(s.sent).toEqual([error(BOOT_OTHER_DEVICE), error(BOOT_NO_SESSION_STATE)])
    expect(s.did).toEqual(['device:boot-error', 'device:boot-error'])
    s.world.connected = false
    await s.run()
    expect(s.did).toHaveLength(2)
  })

  it('fails a folding device\'s boot when its helper never comes up, and puts one it started back off', async () => {
    const s = setup()
    s.world.folds = true
    s.world.helperReady = new Promise(() => {})
    await s.run()
    expect(s.sent.at(-1)).toEqual(error('iPhone cannot be used on this Mac: the input helper was not ready within 0.02s'))
    expect(s.did.slice(s.did.indexOf('frame'))).toEqual(['frame', 'stop helper', 'forget app', 'stop runner', 'shutdown', 'device:boot-error'])
    const running = setup('booted')
    running.world.folds = true
    running.world.helperReady = Promise.resolve(false)
    await running.run()
    expect(running.did.slice(running.did.indexOf('frame'))).toEqual(['frame', 'stop helper', 'device:boot-error'])
  })

  it('leaves the device to a newer boot that starts while its helper comes up, ready or not', async () => {
    for (const ready of [true, false]) {
      const s = setup()
      s.world.folds = true
      s.world.helperReady = new Promise((resolve) => { s.world.at.frame = () => { setTimeout(() => { s.boots.begin(); resolve(ready) }, 0) } })
      await s.run()
      expect(s.did.slice(s.did.indexOf('frame'))).toEqual(['frame', 'device:boot-error'])
      expect(s.sent.at(-1)).toEqual(error(bootAbandonMessage('superseded')))
    }
  })

  it('stands a folding device up for a run once its helper is up, and reports its posture', async () => {
    const s = setup()
    s.world.folds = true
    await s.run({ runReset: { clear: [] } as never })
    expect(s.did.slice(s.did.indexOf('frame'), s.did.indexOf('open stream'))).toEqual(['frame', 'stand up folding', 'lit panel'])
    expect(s.did).toContain('report posture')
    expect(s.did).not.toContain('turn')
  })
})
