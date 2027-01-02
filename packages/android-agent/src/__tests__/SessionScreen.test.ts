import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChromePayload, SessionChrome } from '@tapflowio/protocol'
import type { DisplayMetrics } from '../displayMetrics'
import type { SkinRotation } from '../emulator/EmulatorGrpcClient'
import { SessionScreen, toNaturalPoint } from '../SessionScreen'

// The screen through its own calls: what a stream's events leave, what the viewer is told, and whose reading may be written.
// What each correction comes from, measured on devices: `AndroidAgent.test.ts` ("reconcileScreen", "toDevicePx").

const SERIAL = 'emulator-5554'
type Degrees = 0 | 90 | 180 | 270
const at = (rotation: Degrees, natural: [number, number] = [1080, 2400]): DisplayMetrics => {
  const size = { width: natural[0], height: natural[1] }
  return { natural: size, current: rotation % 180 === 0 ? size : { width: size.height, height: size.width }, rotation }
}

function setup(now: DisplayMetrics | null = at(0)) {
  const device = { now, corner: null as number | null, booted: true }
  const sent: ChromePayload[] = []
  /** Settling reads asked for and not answered yet. */
  const settling: Array<() => void> = []
  const held = { settle: false }
  const adb = {
    getDisplayMetrics: vi.fn(async (_serial: string) => { if (!device.now) throw new Error('offline'); return device.now }),
    getCornerRadius: vi.fn(async (_serial: string, _w: number, _h: number): Promise<number | null> => device.corner),
  }
  const settled = { read: vi.fn(async (_serial: string) => { if (held.settle) await new Promise<void>((r) => settling.push(r)); return device.now }) }
  const backend = { grpcClient: {} as object | null }
  const messages: SessionChrome[] = []
  const screen = new SessionScreen({
    sessionId: 's1', adb, settled, backend: backend as never, booted: () => device.booted, send: (m) => { messages.push(m); sent.push(m.payload) },
  })
  return { screen, device, adb, settled, backend, sent, messages, held, settling, frame: (skin: SkinRotation | null, owns = () => true, w = 1, h = 1) => screen.frameChanged(SERIAL, { w, h, skin }, owns) }
}
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

describe('SessionScreen', () => {
  let said: string[]
  beforeEach(() => { said = []; for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => { said.push(a.join(' ')) }) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('describes the screen with the buttons, and the body only on gRPC', () => {
    const s = setup()
    s.screen.showsNatural(1080, 2400)
    s.screen.body = 90
    s.screen.sendChrome()
    s.backend.grpcClient = null
    s.screen.sendChrome()
    const common = { streamType: 'h264', screenWidth: 1080, screenHeight: 2400, cornerRadius: 0, streamRotation: 0 }
    expect(s.messages[0]).toMatchObject({ type: 'session:chrome', sessionId: 's1' })
    expect(s.sent[0]).toEqual({ ...common, buttons: expect.any(Array), bodyRotation: 90 })
    expect(s.sent[1]).toEqual({ ...common, buttons: expect.any(Array) })
    expect(s.sent[0]!.buttons!.map((b) => (b as { name: string; keyCode: number }).keyCode)).toEqual([3, 4, 187, 24, 25, 26])
  })

  it('says the body is upright while nothing has said where it is', () => {
    const s = setup()
    s.screen.sendChrome()
    expect(s.sent[0]).toMatchObject({ bodyRotation: 0 })
  })

  it('is sized once a size is known', () => {
    const s = setup()
    expect(s.screen.sized).toBe(false)
    s.screen.showsNatural(1080, 2400)
    expect(s.screen.sized).toBe(true)
  })

  it('takes a size scrcpy changed to for touches, not for what the viewer shows', () => {
    const s = setup()
    s.backend.grpcClient = null
    s.screen.showsNatural(1080, 2400)
    expect(s.screen.resized(1080, 2400)).toBe(false)
    expect(s.screen.resized(1080, 1000)).toBe(true)
    expect(s.screen.resized(500, 1000)).toBe(true)
    expect(s.screen.toDevicePx(1, 1)).toEqual({ px: 500, py: 1000 })
    s.screen.sendChrome()
    expect(s.sent[0]).toMatchObject({ screenWidth: 1080, screenHeight: 2400 })
  })

  it('a frame is read once it settles, with its skin undone, and told', async () => {
    const s = setup(at(90))
    s.device.corner = 54
    await s.frame('REVERSE_LANDSCAPE')
    expect(s.sent).toEqual([expect.objectContaining({ screenWidth: 2400, screenHeight: 1080, cornerRadius: 54 / 2400, streamRotation: 180, bodyRotation: 90 })])
    expect(s.settled.read).toHaveBeenCalledWith(SERIAL)
    expect(s.adb.getCornerRadius).toHaveBeenCalledWith(SERIAL, 1080, 2400)
    await s.frame('REVERSE_LANDSCAPE')
    expect(s.sent).toHaveLength(1)
  })

  it.each([['PORTRAIT', 0], ['LANDSCAPE', 270], ['REVERSE_PORTRAIT', 180], ['REVERSE_LANDSCAPE', 90]] as const)('reads the body off a %s frame', async (skin, body) => {
    const s = setup()
    await s.frame(skin)
    expect(s.screen.body).toBe(body)
  })

  it('a frame with no skin, or one it does not know, corrects nothing and leaves the body', async () => {
    for (const skin of [null, 'TENT' as SkinRotation]) {
      const s = setup(at(90))
      s.screen.body = 180
      await s.frame(skin)
      expect(s.sent).toMatchObject([{ streamRotation: 0, bodyRotation: 180 }])
      expect(s.screen.frameTurn()).toBe(0)
    }
    expect(said.filter((l) => l.includes('unknown skin orientation'))).toHaveLength(1)
  })

  it("falls back to the frame's size when the device cannot be read", async () => {
    const s = setup(null)
    await s.frame('PORTRAIT', () => true, 320, 640)
    expect(s.sent).toMatchObject([{ screenWidth: 320, screenHeight: 640 }])
    expect(s.screen.toDevicePx(0.25, 0.5)).toEqual({ px: 80, py: 320 })
    expect(s.screen.toNatural(0.25, 0.75)).toEqual({ x: 0.25, y: 0.75 })
  })

  it("falls back to the newest frame's size when a turn is asked about on a device that cannot be read", async () => {
    const s = setup()
    await s.frame('PORTRAIT', () => true, 320, 640)
    s.device.now = null
    await s.screen.refresh(SERIAL)
    expect(s.sent[1]).toMatchObject({ screenWidth: 320, screenHeight: 640 })
  })

  it('takes a corner that became square, and keeps the last one while it cannot be read', async () => {
    const s = setup()
    const fold = async (width: number, corner: number | null) => { s.device.now = at(0, [width, 1000]); s.device.corner = corner; await s.frame('PORTRAIT'); return s.sent.at(-1) }
    expect(await fold(500, 50)).toMatchObject({ cornerRadius: 0.1 })
    expect(await fold(1000, null)).toMatchObject({ cornerRadius: 0.05 })
    expect(await fold(500, 0)).toMatchObject({ cornerRadius: 0 })
  })

  it('tells nobody before the boot is done', async () => {
    const s = setup()
    s.device.booted = false
    await s.frame('PORTRAIT')
    await s.screen.refresh(SERIAL)
    expect(s.sent).toEqual([])
    expect(s.screen.sized).toBe(true)
  })

  it("a stream's first reading does not wait for the display to settle, and is not sent", async () => {
    const s = setup(at(270))
    await s.screen.readOnce(SERIAL, { w: 1, h: 1, skin: 'PORTRAIT' }, () => true)
    expect(s.settled.read).not.toHaveBeenCalled()
    expect(s.sent).toEqual([])
    s.screen.sendChrome()
    expect(s.sent).toMatchObject([{ screenWidth: 2400, streamRotation: 90 }])
  })

  it.each([['before the display is read', 0], ['before the corner is read', 1]])('writes nothing more for a stream that lost the session %s', async (_when, reads) => {
    const s = setup(at(90))
    let asked = 0
    s.device.corner = 54
    await s.screen.readOnce(SERIAL, { w: 1, h: 1, skin: 'PORTRAIT' }, () => asked++ < reads)
    s.screen.sendChrome()
    expect(asked).toBe(reads + 1)
    expect(s.sent[0]).toMatchObject({ screenWidth: reads === 0 ? 0 : 2400, cornerRadius: 0, streamRotation: 0 })
  })

  it('takes the measured corner only when the device named none, along the edge the frame shows', async () => {
    for (const [skin, px] of [['PORTRAIT', 108], ['REVERSE_PORTRAIT', 108], ['LANDSCAPE', 240], ['REVERSE_LANDSCAPE', 240]] as const) {
      const s = setup()
      s.screen.showsNatural(1080, 2400)
      s.screen.cornerMeasured(0, skin)
      s.screen.sendChrome()
      s.screen.cornerMeasured(0.1, skin)
      s.screen.cornerMeasured(0.2, skin)
      s.screen.sendChrome()
      expect(s.sent).toMatchObject([{ cornerRadius: 0 }, { cornerRadius: px / 1080 }])
    }
  })

  describe('points', () => {
    it.each([[0, 0.25, 0.6], [90, 0.4, 0.25], [180, 0.75, 0.4], [270, 0.6, 0.75]] as const)('turns a point on a display at %i onto the panel', (rotation, x, y) => {
      expect(toNaturalPoint(rotation, 0.25, 0.6)).toEqual({ x, y })
    })

    it("turns a frame's point by what the skin and the display disagree on, and only a frame's", async () => {
      const s = setup(at(90))
      await s.frame('REVERSE_LANDSCAPE')
      expect(s.screen.frameTurn()).toBe(180)
      expect(s.screen.fromFrame(0.25, 0.75, 'frame')).toEqual({ x: 0.75, y: 0.25 })
      expect(s.screen.fromFrame(0.25, 0.75, undefined)).toEqual({ x: 0.25, y: 0.75 })
      expect(s.screen.toNatural(0.25, 0.75)).toEqual({ x: 0.25, y: 0.25 })
    })

    it('turns a point by the newest frame, before the reading it asked for is in', async () => {
      const s = setup()
      await s.frame('PORTRAIT')
      s.held.settle = true
      void s.frame('LANDSCAPE')
      expect(s.screen.frameTurn()).toBe(90)
      s.settling[0]!()
    })

    it("scales by the emulator's grid on gRPC and by the panel elsewhere", async () => {
      const s = setup()
      await s.frame('PORTRAIT')
      s.screen.touchesIn({ width: 100, height: 200 })
      expect(s.screen.toDevicePx(0.5, 0.5)).toEqual({ px: 50, py: 100 })
      s.screen.touchesIn(null)
      expect(s.screen.toDevicePx(0.5, 0.5)).toEqual({ px: 540, py: 1200 })
      s.screen.touchesIn({ width: 100, height: 200 })
      s.backend.grpcClient = null
      expect(s.screen.toDevicePx(0.5, 0.5)).toEqual({ px: 540, py: 1200 })
      expect(said.filter((l) => l.includes('input scale')).map((l) => l.split('input scale ')[1])).toEqual(
        ['100×200 (emulator display 0)', 'unknown — falling back to the panel size', '100×200 (emulator display 0)'])
    })

    it.each([['1', 1], [undefined, 0]])('prints a touch only when asked to (%s)', async (on, lines) => {
      const before = process.env.TAPFLOW_TOUCH_DEBUG
      if (on === undefined) delete process.env.TAPFLOW_TOUCH_DEBUG
      else process.env.TAPFLOW_TOUCH_DEBUG = on
      try {
        const s = setup(at(90))
        await s.frame('PORTRAIT')
        s.screen.touchesIn({ width: 100, height: 200 })
        s.screen.toDevicePx(0.25, 0.5)
        const printed = said.filter((l) => l.includes('touch → viewer'))
        expect(printed).toHaveLength(lines)
        if (on) expect(printed[0]).toContain('touch → viewer 0.2500,0.5000 · shown 2400×1080 rot 90 · natural 0.5000,0.2500 of 100×200 (emulator display) · px 50,50')
      } finally {
        if (before === undefined) delete process.env.TAPFLOW_TOUCH_DEBUG
        else process.env.TAPFLOW_TOUCH_DEBUG = before
      }
    })
  })

  describe('one reading at a time', () => {
    it('joins every question asked meanwhile into one more reading, of the newest frame', async () => {
      const s = setup()
      s.held.settle = true
      const first = s.frame('PORTRAIT')
      const rest = [s.screen.refresh(SERIAL), s.frame('LANDSCAPE'), s.frame('REVERSE_LANDSCAPE')]
      await flush()
      expect(s.settled.read).toHaveBeenCalledTimes(1)
      s.settling[0]!()
      await first
      await flush()
      expect(s.settled.read).toHaveBeenCalledTimes(2)
      s.settling[1]!()
      await Promise.all(rest)
      await flush()
      expect(s.settled.read).toHaveBeenCalledTimes(2)
      expect(s.screen.body).toBe(90)
      // Nothing left running: the next question is answered at once.
      void s.screen.refresh(SERIAL)
      expect(s.settled.read).toHaveBeenCalledTimes(3)
    })

    it('still makes the second reading when the first fails', async () => {
      const s = setup()
      s.settled.read.mockRejectedValueOnce(new Error('gone'))
      const first = s.frame('PORTRAIT').catch((e: Error) => e.message)
      const second = s.frame('PORTRAIT')
      expect(await first).toBe('gone')
      await second
      expect(s.sent).toHaveLength(1)
    })

    it('makes a further reading for each question that comes after the second one began', async () => {
      const s = setup()
      s.held.settle = true
      const all = [s.frame('PORTRAIT'), s.frame('PORTRAIT')]
      s.settling[0]!()
      await flush()
      all.push(s.screen.refresh(SERIAL))
      s.settling[1]!()
      await flush()
      expect(s.settled.read).toHaveBeenCalledTimes(3)
      s.settling[2]!()
      await Promise.all(all)
    })

    it('a stream that starts after the gRPC one was dropped does not wait behind its reading, nor join what waited', async () => {
      const s = setup()
      s.held.settle = true
      void s.frame('PORTRAIT', () => false)
      void s.frame('PORTRAIT', () => false)
      s.screen.forgetGrpc()
      const live = s.frame('PORTRAIT')
      expect(s.settled.read).toHaveBeenCalledTimes(2)
      const next = s.frame('LANDSCAPE')
      s.settling[1]!()
      await live
      await flush()
      s.settling[2]!()
      await next
      expect(s.sent.at(-1)).toMatchObject({ streamRotation: 90 })
    })

    it('a dropped reading that ends does not make the live one look finished', async () => {
      const s = setup()
      s.held.settle = true
      void s.frame('PORTRAIT', () => false)
      s.screen.forgetGrpc()
      void s.frame('PORTRAIT')
      s.settling[0]!()
      await flush()
      void s.screen.refresh(SERIAL)
      expect(s.settled.read).toHaveBeenCalledTimes(2)
    })
  })

  it('reads again after a turn on gRPC, and never on scrcpy', async () => {
    const s = setup()
    await s.screen.refresh(SERIAL)
    expect(s.sent).toHaveLength(1)
    s.backend.grpcClient = null
    s.device.now = at(90)
    await s.screen.refresh(SERIAL)
    expect(s.settled.read).toHaveBeenCalledTimes(1)
    expect(s.sent).toHaveLength(1)
  })

  it('drops a reading whose gRPC client was replaced while it settled', async () => {
    const s = setup(at(90))
    s.held.settle = true
    const read = s.screen.refresh(SERIAL)
    s.backend.grpcClient = {}
    s.settling[0]!()
    await read
    expect(s.sent).toEqual([])
    expect(s.screen.sized).toBe(false)
  })

  it('forgets what only gRPC writes, and keeps the sizes, the body and the orientation asked for', async () => {
    const s = setup(at(90))
    s.device.corner = 54
    s.screen.landscape = true
    s.screen.touchesIn({ width: 100, height: 200 })
    await s.frame('REVERSE_LANDSCAPE')
    s.screen.forgetGrpc()
    s.screen.sendChrome()
    expect(s.sent[1]).toMatchObject({ screenWidth: 2400, screenHeight: 1080, cornerRadius: 0, streamRotation: 0, bodyRotation: 90 })
    expect(s.screen.landscape).toBe(true)
    expect(s.screen.frameTurn()).toBe(0)
    expect(s.screen.toNatural(0.25, 0.75)).toEqual({ x: 0.25, y: 0.75 })
    expect(s.screen.toDevicePx(1, 1)).toEqual({ px: 1080, py: 2400 })
    // The skin is gone too: with no frame of the next stream yet, a turn is corrected by none.
    await s.screen.refresh(SERIAL)
    expect(s.sent[2]).toMatchObject({ screenWidth: 2400, streamRotation: 0 })
  })

  describe('the watch', () => {
    const watching = async () => {
      const s = setup()
      await s.frame('PORTRAIT')
      vi.useFakeTimers()
      for (const f of [s.adb.getDisplayMetrics, s.settled.read]) f.mockClear()
      return s
    }

    it('reads once every two seconds, and settles only when something moved', async () => {
      const s = await watching()
      s.screen.watch(SERIAL, 'PORTRAIT', () => true)
      await vi.advanceTimersByTimeAsync(1_999)
      expect(s.adb.getDisplayMetrics).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2_001)
      expect(s.adb.getDisplayMetrics.mock.calls).toEqual([[SERIAL], [SERIAL]])
      expect(s.settled.read).not.toHaveBeenCalled()
      s.device.now = at(90)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(s.sent).toHaveLength(2)
      s.screen.stopWatching()
      s.device.now = at(0)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(s.sent).toHaveLength(2)
    })

    it.each([
      ['the panel\'s width', { natural: { width: 1, height: 2400 }, current: { width: 1080, height: 2400 }, rotation: 0 }],
      ['the panel\'s height', { natural: { width: 1080, height: 1 }, current: { width: 1080, height: 2400 }, rotation: 0 }],
      ['the drawn width', { natural: { width: 1080, height: 2400 }, current: { width: 1, height: 2400 }, rotation: 0 }],
      ['the drawn height', { natural: { width: 1080, height: 2400 }, current: { width: 1080, height: 1 }, rotation: 0 }],
      ['the rotation', { natural: { width: 1080, height: 2400 }, current: { width: 1080, height: 2400 }, rotation: 180 }],
      ['nothing, but the read fails', null],
    ] as Array<[string, DisplayMetrics | null]>)('settles when %s moved', async (_what, now) => {
      const s = await watching()
      s.screen.watch(SERIAL, 'PORTRAIT', () => true)
      s.device.now = now
      await vi.advanceTimersByTimeAsync(2_000)
      expect(s.settled.read).toHaveBeenCalledTimes(1)
      s.screen.stopWatching()
    })

    it('skips a tick while a reading is under way', async () => {
      const s = await watching()
      s.screen.watch(SERIAL, 'PORTRAIT', () => true)
      s.held.settle = true
      void s.screen.refresh(SERIAL)
      await vi.advanceTimersByTimeAsync(4_000)
      expect(s.adb.getDisplayMetrics).not.toHaveBeenCalled()
      s.settling[0]!()
      await vi.advanceTimersByTimeAsync(2_000)
      expect(s.adb.getDisplayMetrics).toHaveBeenCalledTimes(1)
      s.screen.stopWatching()
    })

    it('uses the skin it was started with only while no frame has brought one', async () => {
      const s = setup()
      vi.useFakeTimers()
      s.screen.watch(SERIAL, 'REVERSE_LANDSCAPE', () => true)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(s.sent).toMatchObject([{ streamRotation: 270 }])
      s.screen.watch(SERIAL, 'PORTRAIT', () => true)
      s.device.now = at(90)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(s.sent[1]).toMatchObject({ streamRotation: 180 })
      expect(s.sent).toHaveLength(2)
      s.screen.stopWatching()
    })

    it('writes nothing for a stream that lost the session, and ends with the gRPC stream', async () => {
      const s = await watching()
      s.screen.watch(SERIAL, 'PORTRAIT', () => false)
      s.device.now = at(90)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(s.settled.read).toHaveBeenCalledTimes(1)
      expect(s.sent).toHaveLength(1)
      s.screen.forgetGrpc()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(s.settled.read).toHaveBeenCalledTimes(1)
    })
  })
})
