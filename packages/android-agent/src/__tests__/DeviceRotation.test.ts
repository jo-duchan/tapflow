import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DeviceRotation, type RotatedDevice } from '../DeviceRotation'

// Every turn against a made-up device: what it is asked, in which order, and where its session is left. Over the relay,
// and with a real screen: `AndroidAgent.test.ts`.

const EMULATOR = 'emulator-5554'
const PHONE = 'R58M1234567'
type Degrees = 0 | 90 | 180 | 270

interface Body { at: Degrees | null; stuck?: boolean; goesQuiet?: boolean; overshoots?: boolean }

function setup({ grpc = true, freed = true } = {}) {
  const log: string[] = []
  const body: Body = { at: 0 }
  const clock = { now: 0 }
  const fails: Record<string, unknown> = {}
  /** Calls held until let go, by name. */
  const holds: Record<string, Promise<void>> = {}
  const call = async <T>(name: string, value: () => T, ...args: unknown[]): Promise<T> => {
    log.push([name, ...args].join(' '))
    await holds[name]
    if (name in fails) throw fails[name]
    return value()
  }
  const userRotation = { mode: 'lock', rotation: 0 }
  const adb = {
    freeRotation: (serial: string) => call('free', () => {}, serial),
    getUserRotation: (serial: string) => call('lock?', () => userRotation, serial),
    readBodyRotation: (_serial: string) => call('body?', () => body.at),
    rotateBodyClockwise: (_serial: string) => call('quarter', () => { if (body.goesQuiet) body.at = null; else if (!body.stuck && body.at !== null) body.at = ((body.at + (body.overshoots ? 180 : 90)) % 360) as Degrees }),
    setRotation: (serial: string, rotation: number) => call('set', () => {}, serial, rotation),
  }
  const lock = {
    freed: vi.fn((_avd: string) => freed), markFreed: vi.fn((_avd: string) => {}), forget: vi.fn((_avd: string) => {}),
  }
  const device = (deviceId = 'avd:Pixel') => ({
    deviceId, backend: { grpcClient: grpc ? {} : null },
    screen: { body: null as Degrees | null, landscape: false, refresh: vi.fn(async (serial: string) => { log.push(`refresh ${serial}`) }) },
  })
  const time = { now: () => clock.now, sleep: async (ms: number) => { clock.now += ms } }
  const rotation = new DeviceRotation({ adb: adb as never, lock }, time)
  const held = device()
  const turn = (request?: object, serial = EMULATOR, current: object = held) =>
    rotation.turn('avd:Pixel', serial, request, () => current as unknown as RotatedDevice)
  const as = (d: object) => d as unknown as RotatedDevice
  return { rotation, log, body, clock, fails, holds, userRotation, lock, device, held, turn, as }
}
const park = () => { let go!: () => void; const wait = new Promise<void>((r) => { go = r }); return { wait, go } }
const quarters = (log: string[]) => log.filter((l) => l === 'quarter').length

describe('DeviceRotation', () => {
  let said: string[]
  beforeEach(() => {
    said = []
    for (const level of ['log', 'info', 'warn'] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => { said.push(a.join(' ')) })
  })
  afterEach(() => { vi.restoreAllMocks() })
  const warned = (text: string) => said.filter((l) => l.includes(text)).length

  describe("a viewer's turn of an emulator's body", () => {
    it.each([
      ['clockwise', { direction: 'clockwise' }, 270, 0], ['clockwise', { direction: 'clockwise' }, 0, 90],
      ['counterclockwise', { direction: 'counterclockwise' }, 0, 270], ['counterclockwise', { direction: 'counterclockwise' }, 90, 0],
      ['to portrait', { orientation: 'portrait' }, 180, 0], ['to portrait', { orientation: 'portrait' }, 0, 0],
      ['to landscape', { orientation: 'landscape' }, 0, 90], ['to landscape', { orientation: 'landscape' }, 180, 90],
      ['to landscape', { orientation: 'landscape' }, 270, 270], ['to landscape', { orientation: 'landscape' }, 90, 90],
      ['for a toggle', undefined, 0, 90], ['for a toggle', undefined, 270, 0], ['for a toggle', {}, 180, 90], ['for a toggle', {}, 90, 0],
    ] as const)('%s (%j) from %i ends at %i', async (_what, request, from, to) => {
      const s = setup()
      s.body.at = from
      await s.turn(request)
      expect(s.body.at).toBe(to)
      expect(quarters(s.log)).toBe(((to - from + 360) % 360) / 90)
      // Each quarter is read back once, 50 ms after it, and that is all it waits.
      expect(s.clock.now).toBe(quarters(s.log) * 50)
      expect(s.held.screen.body).toBe(from === to ? null : to)
      expect(s.held.screen.landscape).toBe(false)
      expect(s.log.at(-1)).toBe(`refresh ${EMULATOR}`)
      expect(s.log.join()).not.toContain('set ')
    })

    it('goes from where the session last had the body when it cannot be read, and then finds it cannot turn it', async () => {
      const s = setup()
      s.body.at = null
      s.held.screen.body = 90
      await s.turn({ direction: 'clockwise' })
      expect(s.log).toEqual(['body?', 'body?', `refresh ${EMULATOR}`])
      expect(s.held.screen.body).toBe(90)
      expect(warned('could not read where the body is')).toBe(1)
    })

    it.each([[null], [new Error('offline')]])('does nothing when nobody knows where the body is (%s)', async (failure) => {
      const s = setup()
      s.body.at = null
      if (failure) s.fails['body?'] = failure
      await s.turn({ direction: 'clockwise' })
      expect(s.log).toEqual(['body?'])
      expect(warned('not turning')).toBe(1)
    })

    it('turns the body for a direction with no gRPC stream', async () => {
      const s = setup({ grpc: false })
      await s.turn({ direction: 'clockwise' })
      expect([s.body.at, s.held.screen.body]).toEqual([90, 90])
    })

    it('ignores a direction for a device with no body', async () => {
      const s = setup({ grpc: false })
      await s.turn({ direction: 'clockwise' }, PHONE)
      expect(s.log).toEqual([])
      expect(warned('no body to turn')).toBe(1)
    })

    it('gives a step two seconds to land, and keeps the body where it reads', async () => {
      const s = setup()
      Object.assign(s.body, { at: 180, stuck: true })
      await s.turn({ orientation: 'portrait' })
      expect(s.clock.now).toBe(2000)
      // Once to choose the turn, once to start it, and then every 50 ms.
      expect(s.log.filter((l) => l === 'body?')).toHaveLength(2 + 40)
      expect(quarters(s.log)).toBe(1)
      expect(s.held.screen.body).toBe(180)
      expect(warned('asked for 270, body reads 180')).toBe(1)
    })

    it('keeps the body where it reads when a step takes it somewhere else', async () => {
      const s = setup()
      s.body.overshoots = true
      await s.turn({ direction: 'clockwise' })
      expect([s.body.at, s.held.screen.body, quarters(s.log)]).toEqual([180, 180, 1])
    })

    it('keeps the last place it knew when the body stops answering mid-turn', async () => {
      const s = setup()
      s.body.goesQuiet = true
      await s.turn({ direction: 'clockwise' })
      expect(s.held.screen.body).toBe(0)
      expect(warned('body reads unreadable')).toBe(1)
    })
  })

  describe("a viewer's turn by a rotation lock", () => {
    it.each([
      [{ orientation: 'landscape' }, false, 3, true], [{ orientation: 'landscape' }, true, 3, true],
      [{ orientation: 'portrait' }, true, 0, false], [undefined, false, 3, true], [{}, true, 0, false],
    ] as const)('%j from landscape %s sets %i', async (request, from, to, landscape) => {
      for (const serial of [EMULATOR, PHONE]) {
        const s = setup({ grpc: false })
        s.held.screen.landscape = from
        await s.turn(request, serial)
        expect(s.log).toEqual([`set ${serial} ${to}`, `refresh ${serial}`])
        expect(s.held.screen.landscape).toBe(landscape)
        expect(s.held.screen.body).toBeNull()
        expect(s.lock.forget.mock.calls).toEqual(serial === EMULATOR ? [['Pixel']] : [])
      }
    })

    it('leaves the memory, and the freed AVD, as they were when the device does not take it', async () => {
      const s = setup({ grpc: false })
      s.fails['set'] = new Error('offline')
      await s.turn()
      expect(s.held.screen.landscape).toBe(false)
      expect(s.lock.forget).not.toHaveBeenCalled()
      expect(s.held.screen.refresh).not.toHaveBeenCalled()
      expect(warned('rotate failed: offline')).toBe(1)
    })

    it('still counts as taken when the AVD cannot be forgotten', async () => {
      const s = setup({ grpc: false })
      s.lock.forget.mockImplementation(() => { throw new Error('EROFS') })
      await s.turn()
      expect(s.held.screen.landscape).toBe(true)
      expect(s.held.screen.refresh).toHaveBeenCalled()
      expect(warned("could not forget freeing avd:Pixel's rotation lock: EROFS")).toBe(1)
    })
  })

  describe('the queue', () => {
    it('runs one turn of a device at a time, each from where the last one left it', async () => {
      const s = setup({ grpc: false })
      const { wait, go } = park()
      s.holds['set'] = wait
      const turns = [s.turn(), s.turn(), s.turn()]
      await new Promise((r) => setTimeout(r, 0))
      expect(s.log).toEqual([`set ${EMULATOR} 3`])
      go()
      await Promise.all(turns)
      expect(s.log.filter((l) => l.startsWith('set'))).toEqual([`set ${EMULATOR} 3`, `set ${EMULATOR} 0`, `set ${EMULATOR} 3`])
    })

    it('keeps a turn behind the ones still waiting when an earlier one is done', async () => {
      const s = setup({ grpc: false })
      const { wait, go } = park()
      const first = s.turn()
      s.held.screen.refresh.mockImplementationOnce(async () => { s.holds['set'] = wait })
      const second = s.turn()
      await first
      await new Promise((r) => setTimeout(r, 0))
      const third = s.turn()
      await new Promise((r) => setTimeout(r, 0))
      expect(s.log).toEqual([`set ${EMULATOR} 3`, `set ${EMULATOR} 0`])
      go()
      await Promise.all([second, third])
      expect(s.held.screen.landscape).toBe(true)
    })

    it('does not hold another device, or the turns behind one that failed', async () => {
      const s = setup({ grpc: false })
      const { wait, go } = park()
      s.holds['set'] = wait
      const first = s.turn()
      await s.rotation.standUp(s.as(s.device('avd:Other')), 'emulator-5556')
      expect(s.log).toEqual([`set ${EMULATOR} 3`, 'body?'])
      s.fails['set'] = new Error('offline')
      const second = s.rotation.standUp(s.as(s.held), EMULATOR)
      go()
      await Promise.all([first, second])
      expect(s.log).toEqual([`set ${EMULATOR} 3`, 'body?', 'body?'])
    })

    it('turns the session there when its turn comes', async () => {
      const s = setup({ grpc: false })
      const { wait, go } = park(), replaced = s.device()
      s.holds['set'] = wait
      const now = { current: s.held }
      const turns = [1, 2].map(() => s.rotation.turn('avd:Pixel', EMULATOR, undefined, () => s.as(now.current)))
      await new Promise((r) => setTimeout(r, 0))
      now.current = replaced
      go()
      await Promise.all(turns)
      expect([s.held.screen.landscape, replaced.screen.landscape]).toEqual([true, true])
    })

    it('does not wait for the screen to be read again, and says when it could not be', async () => {
      const s = setup()
      s.held.screen.refresh.mockReturnValueOnce(new Promise(() => {}))
      await s.turn({ direction: 'clockwise' })
      s.held.screen.refresh.mockRejectedValueOnce(new Error('offline'))
      await s.turn({ direction: 'clockwise' })
      await new Promise((r) => setTimeout(r, 0))
      expect(warned('rotate: could not re-read the screen: offline')).toBe(1)
    })

    it('forgets a device once its turns are done', async () => {
      const s = setup()
      const queues = (s.rotation as unknown as { queues: Map<string, unknown> }).queues
      const turns = [s.turn(), s.turn()]
      expect(queues.size).toBe(1)
      await Promise.all(turns)
      await new Promise((r) => setTimeout(r, 0))
      expect(queues.size).toBe(0)
    })
  })

  describe("before a stream's first frame", () => {
    it.each([true, false])("stands an emulator's body up when asked (%s), and otherwise only reads it", async (upright) => {
      const s = setup()
      s.body.at = 270
      await s.rotation.beforeFirstFrame(s.as(s.held), EMULATOR, upright)
      expect(s.body.at).toBe(upright ? 0 : 270)
      expect(s.held.screen.body).toBe(upright ? 0 : 270)
      expect(s.lock.freed).toHaveBeenCalledWith('Pixel')
      expect(s.log).not.toContain(`free ${EMULATOR}`)
      expect(s.held.screen.refresh).not.toHaveBeenCalled()
    })

    it('does not know the body when it cannot be read', async () => {
      const s = setup()
      s.held.screen.body = 90
      s.fails['body?'] = new Error('offline')
      await s.rotation.beforeFirstFrame(s.as(s.held), EMULATOR, false)
      expect(s.held.screen.body).toBeNull()
      expect(said).toEqual([])
    })

    it('frees an AVD not freed yet, before the body is touched, and remembers it', async () => {
      const s = setup({ freed: false })
      await s.rotation.beforeFirstFrame(s.as(s.held), EMULATOR, false)
      expect(s.log).toEqual([`free ${EMULATOR}`, 'body?'])
      expect(s.lock.markFreed.mock.calls).toEqual([['Pixel']])
    })

    it('goes on, unremembered, when the lock cannot be freed', async () => {
      const s = setup({ freed: false })
      s.fails['free'] = new Error('offline')
      await s.rotation.beforeFirstFrame(s.as(s.held), EMULATOR, false)
      expect(s.lock.markFreed).not.toHaveBeenCalled()
      expect(s.held.screen.body).toBe(0)
      expect(warned('could not free the rotation lock on Pixel: offline')).toBe(1)
    })

    it('goes on when the freed AVD cannot be remembered, and does not call it unfreed', async () => {
      const s = setup({ freed: false })
      s.lock.markFreed.mockImplementation(() => { throw new Error('EROFS') })
      await s.rotation.beforeFirstFrame(s.as(s.held), EMULATOR, false)
      expect(s.held.screen.body).toBe(0)
      expect(warned('could not remember it beside the AVD: EROFS')).toBe(1)
      expect(warned('could not free')).toBe(0)
    })

    it.each([
      ['lock', 3, true], ['lock', 2, true], ['lock', 0, false], ['free', 3, false], ['unknown', 1, false],
    ] as const)('stands a real device up only from a lock (%s %i)', async (mode, rotation, stood) => {
      const s = setup()
      Object.assign(s.userRotation, { mode, rotation })
      await s.rotation.beforeFirstFrame(s.as(s.held), PHONE, true)
      expect(s.log).toEqual([`lock? ${PHONE}`, ...(stood ? [`set ${PHONE} 0`] : [])])
      expect(s.lock.freed).not.toHaveBeenCalled()
    })
  })

  describe('standing a body up', () => {
    it('turns it from wherever it is held', async () => {
      const s = setup()
      s.body.at = 90
      await s.rotation.standUp(s.as(s.held), EMULATOR)
      expect([s.body.at, quarters(s.log), s.held.screen.body]).toEqual([0, 3, 0])
      expect(s.held.screen.refresh).not.toHaveBeenCalled()
    })

    it('for a run, tells the viewer without waiting for that, and says when it fails', async () => {
      const s = setup()
      s.held.screen.refresh.mockReturnValueOnce(new Promise(() => {}))
      await s.rotation.standUpHeld(s.as(s.held), EMULATOR, () => false)
      s.body.at = 270
      s.held.screen.refresh.mockRejectedValueOnce(new Error('offline'))
      await s.rotation.standUpHeld(s.as(s.held), EMULATOR, () => false)
      await new Promise((r) => setTimeout(r, 0))
      expect(s.body.at).toBe(0)
      expect(s.held.screen.refresh).toHaveBeenCalledWith(EMULATOR)
      expect(warned('run reset: could not re-read the screen: offline')).toBe(1)
    })

    it('for a run, does nothing once the run is no longer waiting for it', async () => {
      const s = setup()
      const { wait, go } = park()
      s.holds['body?'] = wait
      let stale = false
      const first = s.turn({ direction: 'clockwise' })
      const run = s.rotation.standUpHeld(s.as(s.held), EMULATOR, () => stale)
      stale = true
      go()
      await Promise.all([first, run])
      expect(s.body.at).toBe(90)
    })

    it.each([
      ['cannot be read', (s: ReturnType<typeof setup>) => { s.body.at = null }, 'the body could not be read or did not turn upright'],
      ['does not turn', (s: ReturnType<typeof setup>) => { Object.assign(s.body, { at: 90, stuck: true }) }, 'the body could not be read or did not turn upright'],
      ['cannot be asked', (s: ReturnType<typeof setup>) => { s.body.at = 90; s.fails['quarter'] = new Error('offline') }, 'offline'],
    ])('for a run, fails when the body %s', async (_what, given, message) => {
      const s = setup()
      given(s)
      await expect(s.rotation.standUpHeld(s.as(s.held), EMULATOR, () => false)).rejects.toThrow(message)
      expect(s.held.screen.refresh).not.toHaveBeenCalled()
      expect(warned('rotate failed')).toBe(0)
    })
  })

  it('forgets a freed emulator whose lock tapflow wrote, and has no AVD to forget for a real device', () => {
    const s = setup()
    s.rotation.lockWritten('avd:Fold', EMULATOR)
    s.rotation.lockWritten(PHONE, PHONE)
    expect(s.lock.forget.mock.calls).toEqual([['Fold']])
  })
})
