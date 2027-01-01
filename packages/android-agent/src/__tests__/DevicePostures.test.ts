import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DevicePostures, type FoldedSession } from '../DevicePostures'

// Folds against a made-up foldable: what it is asked, in which order, and when the viewer is told. Over the relay, and with
// a real screen: `AndroidAgent.test.ts`.

const EMULATOR = 'emulator-5554'
const PHONE = 'R58M1234567'
const FOLDED = { id: '1', label: 'Folded' }, UNFOLDED = { id: '2', label: 'Unfolded' }
const STATES = `DeviceState{identifier=0, name='CLOSED'}\nDeviceState{identifier=1, name='HALF_OPENED'}`
type Degrees = 0 | 90 | 180 | 270
type Keyguard = { showing: boolean; secure: boolean } | null
const UP = { showing: true, secure: false }, DOWN = { showing: false, secure: false }, SECURE = { showing: true, secure: true }

function setup({ serial = EMULATOR as string | undefined, backend = { scrcpySession: {} as object | null } } = {}) {
  const log: string[] = []
  const clock = { now: 0 }
  const device = {
    states: STATES, at: 'HALF_OPENED', rotation: 0 as Degrees, commitsAfterMs: 0,
    /** The keyguard as read, first to last; the last repeats. */
    keyguard: [DOWN] as Keyguard[],
    /** The rotation the display settles on, or null when it cannot be read. */
    settles: 0 as Degrees | null,
  }
  const fails: Record<string, unknown> = {}
  const holds: Record<string, Promise<void>> = {}
  const call = async <T>(name: string, value: () => T, ...args: unknown[]): Promise<T> => {
    log.push([name, ...args].join(' '))
    await holds[name]
    if (name in fails) throw fails[name]
    return value()
  }
  let commits = { at: 0, name: 'HALF_OPENED' }
  const adb = {
    getSerial: vi.fn((_deviceId: string) => serial),
    printDeviceStates: (_serial: string) => call('states', () => device.states),
    deviceState: (_serial: string) => call('state', () => {
      if (commits.at && clock.now >= commits.at) { device.at = commits.name; commits = { at: 0, name: '' } }
      return `Committed state: DeviceState{identifier=0, name='${device.at}'}`
    }),
    getDisplayMetrics: (_serial: string) => call('metrics', () => ({ rotation: device.rotation })),
    keyguardState: (_serial: string) => call('keyguard?', () => (device.keyguard.length > 1 ? device.keyguard.shift()! : device.keyguard[0]!)),
    dismissKeyguard: (to: string) => call('dismiss', () => {}, to),
    setPosture: (to: string, id: string) => call('posture', () => {
      const name = id === FOLDED.id ? 'CLOSED' : 'HALF_OPENED'
      if (device.commitsAfterMs) commits = { at: clock.now + device.commitsAfterMs, name }
      else device.at = name
    }, to, id),
    setRotation: (to: string, quarter: number) => call('set', () => {}, to, quarter),
  }
  const settled = { read: (_serial: string) => call('settle', () => (device.settles === null ? null : { rotation: device.settles })) }
  const rotation = { lockWritten: vi.fn((deviceId: string, to: string) => { log.push(`lock written ${deviceId} ${to}`) }) }
  const session = (name = 's1') => ({ deviceId: 'avd:Fold', sessionId: name, backend, screen: { refresh: vi.fn(async (to: string) => { log.push(`refresh ${to}`) }) } })
  const live = { now: null as object | null }
  const liveSession = vi.fn((_deviceId: string) => live.now as FoldedSession | null)
  const time = { now: () => clock.now, sleep: async (ms: number) => { clock.now += ms } }
  const sent: unknown[] = []
  const postures = new DevicePostures({ adb: adb as never, settled: settled as never, rotation, liveSession, send: (m) => { sent.push(m); log.push(`told ${m.payload.currentId}`) } }, time)
  const s1 = session()
  const fold = (id: string, on: object = s1) => postures.fold(on as FoldedSession, id)
  return { postures, adb, log, clock, device, fails, holds, rotation, session, s1, live, liveSession, sent, fold, backend }
}
type Setup = ReturnType<typeof setup>
const count = (s: Setup, line: string) => s.log.filter((l) => l === line).length
const park = () => { let go!: () => void; const wait = new Promise<void>((r) => { go = r }); return { wait, go } }
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('DevicePostures', () => {
  let said: string[]
  beforeEach(() => {
    said = []
    for (const level of ['log', 'info', 'warn'] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => { said.push(a.join(' ')) })
  })
  afterEach(() => { vi.restoreAllMocks() })
  const logged = (text: string) => said.filter((l) => l.includes(text)).length

  describe('which postures there are', () => {
    it('asks a device once, and answers from memory after that', async () => {
      const s = setup()
      expect(await s.postures.listPostures('avd:Fold')).toEqual([FOLDED, UNFOLDED])
      expect(await s.postures.listPostures('avd:Fold')).toEqual([FOLDED, UNFOLDED])
      expect(count(s, 'states')).toBe(1)
      await s.postures.listPostures('avd:Other')
      expect(count(s, 'states')).toBe(2)
    })

    it('remembers a device that could not be asked as one with none', async () => {
      const s = setup()
      s.fails['states'] = new Error('offline')
      expect(await s.postures.listPostures('avd:Fold')).toEqual([])
      delete s.fails['states']
      expect(await s.postures.listPostures('avd:Fold')).toEqual([])
    })

    it('has none for a device that is not up, and asks again once it is', async () => {
      const s = setup()
      s.adb.getSerial.mockReturnValueOnce(undefined).mockReturnValueOnce(undefined)
      expect(await s.postures.listPostures('avd:Fold')).toEqual([])
      expect(await s.postures.getPosture('avd:Fold')).toBeNull()
      expect(s.log).toEqual([])
      expect(await s.postures.listPostures('avd:Fold')).toHaveLength(2)
    })

    it.each([['CLOSED', FOLDED], ['HALF_OPENED', UNFOLDED], ['REAR_DISPLAY', null]])('is in %s', async (at, posture) => {
      const s = setup()
      s.device.at = at
      expect(await s.postures.getPosture('avd:Fold')).toEqual(posture)
    })

    it('does not know where a device is that cannot be read', async () => {
      const s = setup()
      s.fails['state'] = new Error('offline')
      expect(await s.postures.getPosture('avd:Fold')).toBeNull()
    })

    it('tells a viewer both', async () => {
      const s = setup()
      await s.postures.report(s.s1 as unknown as FoldedSession)
      s.device.at = 'REAR_DISPLAY'
      await s.postures.report(s.s1 as unknown as FoldedSession)
      const told = (currentId: string | null) => ({ type: 'device:postures', sessionId: 's1', payload: { postures: [FOLDED, UNFOLDED], currentId } })
      expect(s.sent).toEqual([told('2'), told(null)])
    })
  })

  describe("a viewer's fold", () => {
    it('is told as soon as the guest commits it, ahead of the rotation', async () => {
      const s = setup()
      Object.assign(s.device, { at: 'CLOSED', rotation: 90, settles: 0, commitsAfterMs: 100 })
      await s.fold('2')
      expect(s.log).toEqual([
        'states', 'metrics', 'keyguard?', `posture ${EMULATOR} 2`, 'state', 'state', 'state', 'keyguard?', 'state', 'told 2',
        'settle', `set ${EMULATOR} 1`, `lock written avd:Fold ${EMULATOR}`, `refresh ${EMULATOR}`,
      ])
      expect(s.clock.now).toBe(100)
      expect(logged('guest committed in 100ms')).toBe(1)
    })

    it('waits three seconds for a guest that does not commit, then tells where the device is and goes on', async () => {
      const s = setup()
      Object.assign(s.device, { rotation: 90, commitsAfterMs: 3_050 })
      await s.fold('1')
      expect(count(s, 'state')).toBe(60 + 1)
      expect(s.clock.now).toBe(3_000)
      expect(s.log).toContain('told 2')
      expect(s.log).toContain(`set ${EMULATOR} 1`)
      // Only the one read before the change: no keyguard was put up that it knows of.
      expect(count(s, 'keyguard?')).toBe(1)
      expect(logged('guest did not commit within 3000ms')).toBe(1)
    })

    it('goes on reading when one read fails', async () => {
      const s = setup()
      const real = s.adb.deviceState
      let reads = 0
      s.adb.deviceState = (to) => (reads++ === 0 ? Promise.reject(new Error('offline')) : real(to))
      await s.fold('2')
      expect(s.clock.now).toBe(50)
      expect(s.log).toContain('told 2')
    })

    it.each([
      ['is unknown', (s: Setup) => s.fold('9'), 'setPosture(9): Unknown posture "9" for avd:Fold'],
      ['is refused', (s: Setup) => { s.fails['posture'] = new Error('KO'); return s.fold('1') }, 'setPosture(1): KO'],
    ])('that %s is told where the device is, and nothing more', async (_what, go, warning) => {
      const s = setup()
      s.device.rotation = 90
      await go(s)
      expect(s.log.at(-1)).toBe('told 2')
      expect(s.log).not.toContain('settle')
      expect(logged(warning)).toBe(1)
    })

    it('for a device that is gone is told it has none', async () => {
      const s = setup({ serial: '' })
      await s.fold('1')
      expect(s.sent).toEqual([{ type: 'device:postures', sessionId: 's1', payload: { postures: [], currentId: null } }])
      expect(logged('No device for avd:Fold')).toBe(1)
    })

    it('drops a second one until the first is done, rotation and all, and takes the next', async () => {
      const s = setup()
      Object.assign(s.device, { rotation: 90 })
      const { wait, go } = park()
      s.holds['settle'] = wait
      const first = s.fold('1')
      await vi.waitFor(() => expect(s.log).toContain('settle'))
      expect(s.sent).toHaveLength(1)
      expect(s.fold('2')).toBeNull()
      expect(logged('posture 2: a change is already in flight, ignoring')).toBe(1)
      // Another session's is its own, as the one a reconnect makes is.
      expect(s.fold('2', s.session('s2'))).not.toBeNull()
      go()
      await first
      const next = s.fold('2')
      expect(next).not.toBeNull()
      await next
    })

    it('never rejects, and takes the next one, when the screen cannot be read again', async () => {
      const s = setup()
      s.device.rotation = 90
      s.s1.screen.refresh.mockRejectedValueOnce(new Error('offline'))
      await expect(s.fold('1')).resolves.toBeUndefined()
      expect(logged('posture 1: offline')).toBe(1)
      expect(s.fold('1')).not.toBeNull()
    })
  })

  describe('the keyguard a fold puts up', () => {
    /** Folds (or unfolds) with the keyguard read as `reads`, the first one before the change. */
    const change = async (id: string, ...reads: Keyguard[]) => {
      const s = setup()
      s.device.keyguard = reads
      await s.fold(id)
      return s
    }

    it('is waited for a second when folding, and taken down before the viewer is told', async () => {
      const s = await change('1', DOWN, DOWN, null, UP, UP, DOWN)
      const at = (line: string) => s.log.indexOf(line)
      expect(at(`dismiss ${EMULATOR}`)).toBeGreaterThan(at(`posture ${EMULATOR} 1`))
      expect(at('told 1')).toBeGreaterThan(s.log.lastIndexOf('keyguard?'))
      expect(s.clock.now).toBe(150)
      expect(logged('dismissed the keyguard the change put up')).toBe(1)
    })

    it('is not waited for past that second', async () => {
      const s = await change('1', DOWN)
      expect(s.clock.now).toBe(1_000)
      // Before the change, then at once and every 50 ms.
      expect(count(s, 'keyguard?')).toBe(1 + 1 + 20)
      expect(count(s, `dismiss ${EMULATOR}`)).toBe(0)
    })

    it('is looked for once when unfolding', async () => {
      const none = await change('2', DOWN)
      expect([none.clock.now, count(none, 'keyguard?')]).toEqual([0, 2])
      const up = await change('2', DOWN, UP, DOWN)
      expect(count(up, `dismiss ${EMULATOR}`)).toBe(1)
    })

    it.each([['was already up', UP, UP], ['could not be read before', null, UP]])('is left alone when it %s', async (_what, before, after) => {
      const s = await change('1', before, after)
      expect(count(s, 'keyguard?')).toBe(1)
      expect(count(s, `dismiss ${EMULATOR}`)).toBe(0)
    })

    it('does not stop a fold when it cannot be read, before the change or after', async () => {
      for (const reads of [1, 2]) {
        const s = setup()
        const real = s.adb.keyguardState
        let n = 0
        s.adb.keyguardState = (to) => (++n === reads ? Promise.reject(new Error('offline')) : real(to))
        await s.fold('1')
        expect(s.log).toContain('told 1')
        expect(logged('offline')).toBe(0)
      }
    })

    it('is left alone when it asks for a credential', async () => {
      const s = await change('1', DOWN, SECURE)
      expect(count(s, `dismiss ${EMULATOR}`)).toBe(0)
      expect(logged('left for the credential')).toBe(1)
    })

    it('is given a second to go, and its staying is said', async () => {
      const s = await change('1', DOWN, UP)
      expect(s.clock.now).toBe(1_000)
      expect(count(s, 'keyguard?')).toBe(1 + 1 + 20)
      expect(logged('still showing 1000ms after dismissing it')).toBe(1)
      expect(s.log).toContain('told 1')
    })

    it('is not taken as gone when it cannot be read, or dismissed', async () => {
      const s = setup()
      s.device.keyguard = [DOWN, UP, null, DOWN]
      s.fails['dismiss'] = new Error('offline')
      await s.fold('1')
      expect(s.clock.now).toBe(50)
      expect(logged('could not dismiss the keyguard: offline')).toBe(1)
      expect(logged('dismissed the keyguard the change put up')).toBe(1)
    })
  })

  describe('the rotation the other panel comes back in', () => {
    it.each([[0, 90, 0], [90, 0, 1], [180, 0, 2], [270, 180, 3]] as const)('is put back to %i from %i', async (before, after, quarter) => {
      const s = setup()
      Object.assign(s.device, { rotation: before, settles: after })
      await s.fold('1')
      expect(s.log.slice(-4)).toEqual(['settle', `set ${EMULATOR} ${quarter}`, `lock written avd:Fold ${EMULATOR}`, `refresh ${EMULATOR}`])
    })

    it.each([
      ['it did not move', (s: Setup) => { Object.assign(s.device, { rotation: 90, settles: 90 }) }],
      ['it cannot be read after', (s: Setup) => { Object.assign(s.device, { rotation: 90, settles: null }) }],
      ['it could not be read before', (s: Setup) => { s.fails['metrics'] = new Error('offline') }],
    ])('is left when %s', async (_what, given) => {
      const s = setup()
      given(s)
      await s.fold('1')
      expect(s.log).toContain('told 1')
      expect(said.join()).not.toContain('Cannot read')
      expect(s.log.join()).not.toContain('set ')
      expect(s.log.join()).not.toContain('refresh')
    })

    it('is not looked at on an emulator that is not on scrcpy, and is put back on a real device', async () => {
      const grpc = setup({ backend: { scrcpySession: null } })
      grpc.device.rotation = 90
      await grpc.fold('1')
      expect(grpc.log).not.toContain('settle')
      const phone = setup({ serial: PHONE, backend: { scrcpySession: null } })
      phone.device.rotation = 90
      await phone.fold('1')
      expect(phone.log).toContain(`set ${PHONE} 1`)
    })

    it('is left when scrcpy is replaced while the display settles', async () => {
      const s = setup()
      s.device.rotation = 90
      s.holds['settle'] = Promise.resolve().then(() => tick()).then(() => { s.backend.scrcpySession = null })
      await s.fold('1')
      expect(s.log).toContain('settle')
      expect(s.log.join()).not.toContain('set e')
    })

    it('has the screen read again even when it could not be put back', async () => {
      const s = setup()
      s.device.rotation = 90
      s.fails['set'] = new Error('offline')
      await s.fold('1')
      expect(s.rotation.lockWritten).not.toHaveBeenCalled()
      expect(s.log.at(-1)).toBe(`refresh ${EMULATOR}`)
      expect(logged('could not carry the rotation across: offline')).toBe(1)
    })
  })

  describe('a fold asked of a device, not by a viewer', () => {
    it('finishes for the session the device is on, asked for once the fold is made, and tells nobody', async () => {
      const s = setup()
      s.device.rotation = 90
      s.liveSession.mockImplementation((deviceId) => { s.log.push(`session of ${deviceId}`); return s.s1 as unknown as FoldedSession })
      await s.postures.setPosture('avd:Fold', '1')
      expect(s.log.slice(s.log.indexOf('session of avd:Fold'))).toEqual(
        ['session of avd:Fold', 'settle', `set ${EMULATOR} 1`, `lock written avd:Fold ${EMULATOR}`, `refresh ${EMULATOR}`])
      expect(s.sent).toEqual([])
    })

    it('with no session puts the rotation back on a real device only', async () => {
      for (const serial of [EMULATOR, PHONE]) {
        const s = setup({ serial })
        s.device.rotation = 90
        await s.postures.setPosture('avd:Fold', '1')
        expect(s.log.join().includes('set ')).toBe(serial === PHONE)
        expect(s.rotation.lockWritten).not.toHaveBeenCalled()
        expect(logged('could not carry')).toBe(0)
      }
    })

    it('rejects when it cannot be made, and is not behind a viewer\'s', async () => {
      const s = setup()
      await expect(s.postures.setPosture('avd:Fold', '9')).rejects.toThrow('Unknown posture "9" for avd:Fold')
      const { wait, go } = park()
      s.holds['metrics'] = wait
      const viewers = s.fold('1')
      const asked = s.postures.setPosture('avd:Fold', '2')
      go()
      await Promise.all([viewers, asked])
      expect(s.log).toContain(`posture ${EMULATOR} 2`)
      await expect(setup({ serial: '' }).postures.setPosture('avd:Fold', '1')).rejects.toThrow('No device for avd:Fold')
    })
  })

  describe('unfolding for a boot', () => {
    const boot = (s: Setup, owns = () => true) => s.postures.unfoldForBoot('avd:Fold', EMULATOR, owns)

    it('opens a folded device and waits for its display', async () => {
      const s = setup()
      s.device.at = 'CLOSED'
      await boot(s)
      expect(s.log).toEqual(['states', 'state', `posture ${EMULATOR} 2`, 'settle'])
    })

    it.each([['an open device', STATES, 'HALF_OPENED'], ['a device that does not fold', '', 'CLOSED']])('leaves %s', async (_what, states, at) => {
      const s = setup()
      Object.assign(s.device, { states, at })
      await boot(s)
      expect(s.log.join()).not.toContain('posture')
      expect(s.log).not.toContain('settle')
    })

    it('goes on when it cannot be opened', async () => {
      const s = setup()
      s.device.at = 'CLOSED'
      s.fails['posture'] = new Error('KO')
      await boot(s)
      expect(s.log.at(-1)).toBe('settle')
      expect(logged('could not unfold on boot: KO')).toBe(1)
    })

    it.each([['the list', 1, ['states']], ['the posture', 2, ['states', 'state']]] as const)('stops after %s when a newer boot took over', async (_what, at, log) => {
      const s = setup()
      s.device.at = 'CLOSED'
      let asked = 0
      await boot(s, () => ++asked < at)
      expect(s.log).toEqual(log)
    })
  })
})
