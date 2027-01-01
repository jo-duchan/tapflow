import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bootAbandonMessage, BOOT_NO_SESSION_STATE, BOOT_OTHER_DEVICE } from '@tapflowio/agent-core'

const emulator = vi.hoisted(() => ({ state: 'gone', say: (_line: string) => {} }))
vi.mock('../EmulatorLauncher', async (original) => ({
  ...await original<typeof import('../EmulatorLauncher')>(),
  probeEmulator: (avd: string) => { emulator.say(`probe ${avd}`); return { state: emulator.state } },
  stopEmulatorProcess: (avd: string) => { emulator.say(`stop process ${avd}`) },
}))

import { DeviceBoot, type BootRequest } from '../DeviceBoot'
import { SessionBoots } from '../SessionBoots'
import { EMULATOR_GONE } from '../SessionStream'

// Bringing a session's emulator up and showing it: what is done, in which order, and who is told what.

const ID = 'avd:Pixel', SERIAL = 'emulator-5554'
const ASKED: BootRequest = { sessionId: 's1', deviceId: ID, requestId: 'b1' }
const RESET = { uninstall: [], clear: [] }
const SHOWN = ['list', 'send session:deviceInfo', 'open', 'stream']
const ORDERED = ['late clears', 'network', 'chrome', 'postures', 'up', 'observe false', 'send device:ready', 'resume watch', 'report ready']
const LAUNCH = ['port', 'launchedOn 18600', 'launch Pixel 18600', 'find Pixel', `wait ${SERIAL}`, `setSerial ${ID} ${SERIAL}`, `own ${ID}`, 'release 18600']
const BEGUN = ['end session', 'forViewer', 'send device:booting', 'list']

interface World { status: string; listed: boolean; serial: string | undefined; connected: boolean; held: object | undefined; on: Record<string, () => unknown> }

function setup(over: Partial<World> = {}) {
  const log: string[] = [], sent: Array<Record<string, unknown>> = []
  const now: World = { status: 'booted', listed: true, serial: SERIAL, connected: true, held: undefined, on: {}, ...over }
  /** Says a step ran, then does what the test put there: wait, throw, or retire the boot. */
  const step = (line: string): unknown => { log.push(line); return now.on[line]?.() }
  const waits = async <T>(line: string, value: T): Promise<T> => { await step(line); return value }
  emulator.say = step
  const boots = new SessionBoots()
  Object.defineProperty(boots, 'booted', { set: (up: boolean) => { step(up ? 'up' : 'down') } })
  const socket = { close: () => { step('close socket') } }
  const start = vi.fn((..._: unknown[]) => waits('stream', undefined)), forViewer = vi.fn((_tier: unknown) => { step('forViewer') })
  const state = {
    deviceId: ID, sessionId: 's1', boots, network: {}, appLogs: { resumeWatch: () => { step('resume watch') } }, screen: { sendChrome: () => { step('chrome') } },
    stream: { forViewer, launchedOn: (p: number | null) => { step(`launchedOn ${p}`) }, open: () => waits('open', socket), start },
  }
  now.held ??= state
  const launch = vi.fn((avd: string, port: number | undefined, _opts: unknown) => { step(`launch ${avd} ${port}`) })
  const reset = vi.fn((..._: unknown[]) => waits('reset', { done: [], failed: [] })), reconcile = vi.fn(async (..._: unknown[]) => {})
  const boot = new DeviceBoot({
    adb: {
      listDevices: () => waits('list', now.listed ? [{ id: ID, name: 'Pixel', platform: 'android', status: now.status, osVersion: '15' }] : []),
      getSerial: () => now.serial, setSerial: (id: string, serial: string) => { now.serial = serial; step(`setSerial ${id} ${serial}`) },
      clearSerial: (id: string) => { now.serial = undefined; step(`clearSerial ${id}`) }, shutdown: (serial: string) => waits(`kill ${serial}`, undefined),
    },
    launcher: { launch, findSerial: (avd: string) => waits(`find ${avd}`, SERIAL), waitForBoot: (serial: string) => waits(`wait ${serial}`, undefined), waitForExit: (avd: string) => waits(`exit ${avd}`, undefined) },
    grpcPorts: { reserve: () => waits('port', 18600), release: (port: number) => { step(`release ${port}`) } },
    teardown: { endSession: () => { step('end session') } }, runReset: { reset }, dataClear: { lateClears: () => waits('late clears', undefined) },
    networkRequests: { clearAtBoot: () => waits('network', undefined), reportReady: () => { step('report ready') } }, postures: { report: () => waits('postures', undefined) },
    observation: { boot: (_id: string, observed: boolean) => { step(`observe ${observed}`) } }, deviceLean: { reconcile }, session: () => now.held, connected: () => now.connected,
    own: (id: string) => { step(`own ${id}`) }, disown: (id: string) => { step(`disown ${id}`) }, send: (m: { type: string }) => { sent.push(m as never); step(`send ${m.type}`) },
  } as never)
  return { log, sent, now, state, boots, start, forViewer, launch, reset, reconcile, boot: (asked: Partial<BootRequest> = {}, of: unknown = state) => boot.boot(of as never, { ...ASKED, ...asked }) }
}
const failure = (message: unknown, requestId: string | undefined = 'b1') => ({ type: 'device:boot-error', sessionId: 's1', requestId, message })
const running = (boots: SessionBoots) => (boots as unknown as { running: Set<number> }).running.size

describe('DeviceBoot', () => {
  beforeEach(() => {
    emulator.state = 'gone'
    vi.stubEnv('TAPFLOW_ANDROID_BACKEND', undefined); vi.stubEnv('TAPFLOW_AUDIO', undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

  it('joins an emulator that is up where it is held, and says so last', async () => {
    const s = setup()
    await s.boot({ tier: { secureContext: true, external: false } })
    expect(s.log).toEqual([...BEGUN, ...SHOWN, ...ORDERED])
    expect(s.forViewer).toHaveBeenCalledWith({ secureContext: true, external: false })
    expect(s.sent[1]).toEqual({ type: 'session:deviceInfo', sessionId: 's1', payload: { deviceName: 'Pixel', osVersion: '15' } })
    expect(s.sent[2]).toEqual({ type: 'device:ready', sessionId: 's1', requestId: 'b1', payload: { deviceId: ID, cold: false } })
    expect(s.start.mock.calls[0]![2]).toEqual({ restart: false, upright: false })
    expect(s.reconcile).toHaveBeenCalledWith(ID, expect.any(Function), false)
    expect(running(s.boots)).toBe(0)
  })

  it('launches one that is down on a port of its own, stands it up and calls the boot cold', async () => {
    const s = setup({ status: 'shutdown', serial: undefined })
    await s.boot()
    expect(s.log).toEqual([...BEGUN, ...LAUNCH, ...SHOWN, ...ORDERED])
    expect(s.launch).toHaveBeenCalledWith('Pixel', 18600, { audio: true, wipeData: false })
    expect(s.start.mock.calls[0]![2]).toEqual({ restart: false, upright: true })
    expect(s.sent.at(-1)).toMatchObject({ payload: { cold: true } })
    expect(s.reconcile).toHaveBeenCalledWith(ID, expect.any(Function), true)
  })

  it('launches it without a gRPC port when scrcpy is forced, and silent when sound is off', async () => {
    vi.stubEnv('TAPFLOW_ANDROID_BACKEND', 'scrcpy'); vi.stubEnv('TAPFLOW_AUDIO', 'off')
    const s = setup({ status: 'shutdown' })
    await s.boot()
    expect(s.launch).toHaveBeenCalledWith('Pixel', undefined, { audio: false, wipeData: false })
    expect(s.log.filter((l) => /port|release|launchedOn/.test(l))).toEqual(['launchedOn null', 'report ready'])
  })

  it('stands a run\'s device up, resets it after the stream and reports that on the ready', async () => {
    const s = setup()
    await s.boot({ runReset: RESET, observeTouches: true })
    expect(s.log.slice(s.log.indexOf('stream'))).toEqual(['stream', 'reset', ...ORDERED.map((l) => l.replace('false', 'true'))])
    expect(s.start.mock.calls[0]![2]).toEqual({ restart: false, upright: true })
    expect(s.reset).toHaveBeenCalledWith(s.state, RESET, expect.any(Function))
    expect(s.sent.at(-1)).toMatchObject({ payload: { cold: false, runReset: { done: [], failed: [] } } })
  })

  it('lets its stream and its reset know once it is overtaken', async () => {
    // Noted rather than asserted where they are read: a throw in there is a boot that fails.
    const s = setup(), owned: boolean[] = [], stale: boolean[] = []
    s.now.on.stream = () => { owned.push((s.start.mock.calls[0]![1] as () => boolean)()) }
    s.now.on.reset = () => {
      const isStale = s.reset.mock.calls[0]![2] as () => boolean, owns = s.start.mock.calls[0]![1] as () => boolean
      stale.push(isStale())
      s.boots.retire('shut-down')
      stale.push(isStale())
      owned.push(owns())
    }
    await s.boot({ runReset: RESET })
    expect([owned, stale]).toEqual([[true, false], [false, true]])
    expect(s.sent.at(-1)).toEqual(failure(bootAbandonMessage('shut-down')))
  })

  describe('a Full reset', () => {
    it('launches an emulator nothing runs, wiped, whatever adb said of it', async () => {
      const s = setup()
      await s.boot({ fullErase: true })
      expect(s.log).toEqual([...BEGUN, 'probe Pixel', ...LAUNCH, ...SHOWN, ...ORDERED])
      expect(s.launch).toHaveBeenCalledWith('Pixel', 18600, { audio: true, wipeData: true })
    })

    it('stops one that runs first, also when adb refuses, and waits for it to go', async () => {
      emulator.state = 'running'
      for (const refuses of [false, true]) {
        const s = setup()
        if (refuses) s.now.on[`kill ${SERIAL}`] = () => { throw new Error('offline') }
        await s.boot({ fullErase: true })
        expect(s.log.slice(BEGUN.length, -SHOWN.length - ORDERED.length)).toEqual(['probe Pixel', `kill ${SERIAL}`, `clearSerial ${ID}`, `disown ${ID}`, 'exit Pixel', ...LAUNCH])
      }
    })

    it('stops the process of one adb has no console for', async () => {
      emulator.state = 'running'
      const s = setup({ serial: undefined })
      await s.boot({ fullErase: true })
      expect(s.log.slice(BEGUN.length, -SHOWN.length - ORDERED.length)).toEqual(['probe Pixel', 'stop process Pixel', 'exit Pixel', ...LAUNCH])
    })

    it('is not attempted when nothing can say whether it runs, nor when it will not go', async () => {
      emulator.state = 'unknown'
      const s = setup()
      await s.boot({ fullErase: true })
      expect(s.sent.at(-1)).toEqual(failure(expect.stringMatching(/"Pixel" was already running .*so Full reset was not attempted/)))
      emulator.state = 'running'
      const stuck = setup()
      stuck.now.on['exit Pixel'] = () => { throw new Error('still running') }
      await stuck.boot({ fullErase: true })
      expect(stuck.sent.at(-1)).toEqual(failure('still running'))
      expect([...s.log, ...stuck.log].filter((l) => l.startsWith('launch') || l === 'port')).toEqual([])
    })
  })

  describe('a boot that is refused', () => {
    it('is silent without a relay to answer', async () => {
      const s = setup({ connected: false })
      await s.boot()
      await s.boot({}, null)
      expect(s.log).toEqual([])
    })

    it.each<[string, unknown, Partial<BootRequest>, string]>([['has no session', null, {}, BOOT_NO_SESSION_STATE], ['names another device', undefined, { deviceId: 'avd:Other' }, BOOT_OTHER_DEVICE]])(
      'because it %s leaves everything alone, and only who asked is told', async (_what, of, asked, message) => {
        const s = setup(), overtaken = s.boots.staleAfterRestart()
        await s.boot({ ...asked, requestId: undefined }, of)
        expect(s.log).toEqual([])
        await s.boot(asked, of)
        expect(s.sent).toEqual([failure(message)])
        expect(s.log).toEqual(['send device:boot-error'])
        expect(overtaken()).toBe(false)
      })
  })

  describe('a boot that fails', () => {
    it.each<[string, Partial<World>, string, unknown]>([
      ['the device is not listed', { listed: false }, '', `Device not found: ${ID}`],
      ['the emulator is gone once it is listed again', { serial: undefined }, '', EMULATOR_GONE],
      ['the session cannot be ended', {}, 'end session', 'broke'], ['the stream does not start', {}, 'stream', 'broke'],
    ])('because %s is answered with the reason, and is over', async (_what, over, at, message) => {
      const s = setup(over)
      if (at) s.now.on[at] = () => { throw new Error('broke') }
      await s.boot()
      expect(s.sent.at(-1)).toEqual(failure(message))
      expect(s.log).not.toContain('up')
      expect(running(s.boots)).toBe(0)
      await s.boot({ requestId: undefined })
      expect(s.sent.at(-1)).toEqual({ ...failure(message), requestId: undefined })
    })

    it('because of a throw that is no Error says what was thrown', async () => {
      const s = setup()
      s.now.on.open = () => { throw 'no socket' }
      await s.boot()
      expect(s.sent.at(-1)).toEqual(failure('no socket'))
    })

    it('gives the port back when the launch does', async () => {
      const s = setup({ status: 'shutdown' })
      s.now.on['find Pixel'] = () => { throw new Error('never listed') }
      await s.boot()
      expect(s.log.slice(-4)).toEqual(['launch Pixel 18600', 'find Pixel', 'release 18600', 'send device:boot-error'])
    })
  })

  describe('a boot that is overtaken', () => {
    const WAITS = ['kill emulator-5554', 'exit Pixel', 'port', 'find Pixel', `wait ${SERIAL}`, 'open', 'stream', 'reset', 'late clears', 'network']
    it.each(WAITS)('at "%s" goes no further, holds no port, and answers', async (at) => {
      for (const fails of [false, true]) {
        emulator.state = 'running'
        const s = setup()
        s.now.on[at] = () => { s.boots.begin(); if (fails) throw new Error('broke') }
        await s.boot({ fullErase: true, runReset: RESET })
        const after = s.log.slice(s.log.indexOf(at) + 1)
        // A kill that is over is tidied up after and waited out either way, as the next boot launches the same AVD.
        const tidy = at.startsWith('kill') ? [`clearSerial ${ID}`, `disown ${ID}`, 'exit Pixel'] : at === 'open' && !fails ? ['close socket'] : []
        const held = at === 'port' ? !fails : at.startsWith('find') || at.startsWith('wait')
        expect(after).toEqual([...tidy, ...(held ? ['release 18600'] : []), 'send device:boot-error'])
        expect(s.sent.at(-1)).toEqual(failure(bootAbandonMessage('superseded')))
      }
    })

    it('while the devices are listed, either time, goes no further', async () => {
      for (const time of [1, 2]) {
        const s = setup()
        let n = 0
        s.now.on.list = () => { if (++n === time) s.boots.begin() }
        await s.boot()
        expect(s.log.slice(BEGUN.length)).toEqual([...(time === 2 ? ['list'] : []), 'send device:boot-error'])
      }
    })

    it('is not answered when nobody asked by id, nor once its session was dropped', async () => {
      for (const drop of [false, true]) {
        const s = setup()
        s.now.on.open = () => { s.boots.retire('relay-lost'); if (drop) s.now.held = {} }
        await s.boot(drop ? {} : { requestId: undefined })
        expect(s.log.slice(-2)).toEqual(['open', 'close socket'])
      }
    })
  })
})
