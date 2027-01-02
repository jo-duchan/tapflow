import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SHUTDOWN_NO_SESSION_STATE, SHUTDOWN_OTHER_DEVICE } from '@tapflowio/agent-core'

const probes = vi.hoisted(() => ({ asked: [] as string[], says: (_time: number): string => 'gone' }))
vi.mock('../EmulatorLauncher', async (original) => ({
  ...await original<typeof import('../EmulatorLauncher')>(), probeEmulator: (avd: string) => { probes.asked.push(avd); return { state: probes.says(probes.asked.length) } },
}))

import { DeviceTeardown, SHUTDOWN_SETTLE_MS } from '../DeviceTeardown'
import { SessionBoots } from '../SessionBoots'

// What ending a session and shutting a device down take away, in order, and what the one who asked is told.

const ASKED = { sessionId: 's1', deviceId: 'avd:Pixel', requestId: 'd1' }
const ENDED = [
  'appLogs.stop', 'observation.stop avd:Pixel', 'screen.stopWatching', 'backend.stopScrcpy emulator-5554', 'backend.stopVideo', 'audio.cancel', 'audio.unmuteHost', 'screen.forgetGrpc',
  'backend.closeGrpc', 'backend.stopHelper', 'down', 'stream.close', 'input.forgetGesture',
]
const FORGOTTEN = ['clearSerial avd:Pixel', 'disown avd:Pixel', 'stream.launchedOn ']

function setup(serial: string | undefined = 'emulator-5554') {
  const log: string[] = [], sent: unknown[] = []
  const part = (name: string, ...calls: string[]) => Object.fromEntries(calls.map((c) => [c, (...args: unknown[]) => { log.push([`${name}.${c}`, ...args].join(' ')) }]))
  const boots = new SessionBoots()
  Object.defineProperty(boots, 'booted', { set: (up: boolean) => { log.push(up ? 'up' : 'down') } })
  const state = {
    deviceId: 'avd:Pixel', boots, appLogs: part('appLogs', 'stop'), backend: part('backend', 'stopScrcpy', 'stopVideo', 'closeGrpc', 'stopHelper'), screen: part('screen', 'stopWatching', 'forgetGrpc'),
    stream: part('stream', 'close', 'launchedOn'), audio: part('audio', 'cancel', 'unmuteHost'), input: part('input', 'forgetGesture'),
  }
  const now = { serial: serial as string | undefined, session: state as object | undefined, kill: async () => {} }
  const teardown = new DeviceTeardown({
    adb: {
      getSerial: () => now.serial, clearSerial: (id: string) => { log.push(`clearSerial ${id}`) },
      shutdown: (s: string) => { log.push(`kill ${s}`); return now.kill() },
    },
    observation: { stop: (id: string) => { log.push(`observation.stop ${id}`) } },
    session: () => now.session, disown: (id) => { log.push(`disown ${id}`) }, settleMs: SHUTDOWN_SETTLE_MS, send: (m) => { sent.push(m) },
  })
  return { teardown, state, boots, now, log, sent, shutDown: (asked = ASKED) => teardown.shutDown(state as never, asked) }
}
const failed = (message: unknown, requestId: string | undefined = 'd1') => ({ type: 'device:shutdown-error', sessionId: 's1', requestId, message })
const DONE = { type: 'device:shutdown-done', sessionId: 's1', requestId: 'd1', payload: { deviceId: 'avd:Pixel' } }
const refusing = (s: ReturnType<typeof setup>) => { s.now.kill = async () => { throw new Error('console refused') } }

describe('DeviceTeardown', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Object.assign(probes, { asked: [], says: () => 'gone' })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('ends what a session runs, in order, and retires none of its boots', () => {
    const s = setup()
    const overtaken = s.boots.staleAfterRestart()
    s.teardown.endSession(s.state as never)
    expect(s.log).toEqual(ENDED)
    expect(overtaken()).toBe(false)
  })

  it('shuts the device down after its session, and forgets it once it is down', async () => {
    const s = setup(), boot = s.boots.begin()
    let down!: () => void
    s.now.kill = () => new Promise<void>((resolve) => { down = resolve })
    const done = s.shutDown()
    expect(s.log).toEqual([...ENDED, 'kill emulator-5554'])
    expect(s.sent).toEqual([])
    expect([boot.isStale(), boot.takeAbandonReason()]).toEqual([true, 'shut-down'])
    down()
    await done
    expect(s.log.slice(ENDED.length + 1)).toEqual(FORGOTTEN)
    expect(s.sent).toEqual([DONE])
    expect(probes.asked).toEqual([])
  })

  it('without a session answers only who asked, and touches nothing', async () => {
    const s = setup()
    await s.teardown.shutDown(undefined, { ...ASKED, requestId: undefined })
    expect([s.sent, s.log]).toEqual([[], []])
    await s.teardown.shutDown(undefined, ASKED)
    expect(s.sent).toEqual([failed(SHUTDOWN_NO_SESSION_STATE)])
    expect(s.log).toEqual([])
  })

  it.each(['d1', undefined])("refuses another device's shutdown, and says so with or without an id (%s)", async (requestId) => {
    const s = setup(), overtaken = s.boots.staleAfterRestart()
    await s.shutDown({ sessionId: 's1', deviceId: 'avd:Other', requestId: requestId as string })
    expect(s.sent).toEqual([{ ...failed(SHUTDOWN_OTHER_DEVICE), requestId }])
    expect(s.log).toEqual([])
    expect(overtaken()).toBe(false)
  })

  describe('a kill that fails', () => {
    it('is done once the emulator is seen to go, asked about four times a second', async () => {
      const s = setup()
      refusing(s)
      probes.says = (time) => (time < 4 ? 'running' : 'gone')
      const done = s.shutDown()
      await vi.advanceTimersByTimeAsync(749)
      expect(probes.asked).toEqual(['Pixel', 'Pixel', 'Pixel'])
      expect(s.sent).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      await done
      expect(s.sent).toEqual([DONE])
      expect(s.log.slice(ENDED.length + 1)).toEqual(FORGOTTEN)
    })

    it('is an error while the emulator still runs after three seconds, and the device is kept', async () => {
      const s = setup()
      refusing(s)
      probes.says = () => 'running'
      const done = s.shutDown()
      await vi.advanceTimersByTimeAsync(2999)
      expect(s.sent).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      await done
      expect(probes.asked).toHaveLength(13)
      expect(s.sent).toEqual([failed('The emulator did not shut down, and its stream has been stopped: console refused')])
      expect(s.log).toEqual([...ENDED, 'kill emulator-5554'])
    })

    it('is an error at once when nothing can say whether it runs, for who asked without an id too', async () => {
      const s = setup()
      refusing(s)
      probes.says = () => 'unknown'
      await s.shutDown({ ...ASKED, requestId: undefined as never })
      expect(probes.asked).toHaveLength(1)
      expect(s.sent).toEqual([{ ...failed(expect.stringMatching(/^Could not confirm the emulator shut down .*console refused$/)), requestId: undefined }])
    })

    it('for want of a console is judged the same way, and there is no serial to clear', async () => {
      const s = setup()
      s.now.serial = undefined
      probes.says = () => 'unknown'
      await s.shutDown()
      expect(s.sent).toEqual([failed(expect.stringContaining('adb has no console for it'))])
      probes.says = () => 'gone'
      s.log.length = 0
      await s.shutDown()
      expect(s.sent.at(-1)).toEqual(DONE)
      expect(s.log.slice(ENDED.length)).toEqual(FORGOTTEN.slice(1))
    })

    it.each<[string, (s: ReturnType<typeof setup>) => void]>([
      ['a boot started', (s) => { s.boots.begin() }], ['the session was replaced', (s) => { s.now.session = {} }],
    ])('is not done when %s before it was confirmed, which only who asked is told', async (_what, happen) => {
      for (const requestId of ['d1', undefined]) {
        const s = setup()
        refusing(s)
        probes.says = () => { happen(s); return 'gone' }
        await s.shutDown({ ...ASKED, requestId: requestId as string })
        expect(s.sent).toEqual(requestId ? [failed('A boot started before the shutdown could be confirmed, so it was not completed.')] : [])
        expect(s.log).toEqual([...ENDED, 'kill emulator-5554'])
      }
    })
  })

  it('leaves the port to a boot that started while the kill was under way', async () => {
    const s = setup()
    s.now.kill = async () => { s.boots.begin() }
    await s.shutDown()
    expect(s.log.slice(ENDED.length + 1)).toEqual(FORGOTTEN.slice(0, 2))
    expect(s.sent).toEqual([DONE])
  })
})
