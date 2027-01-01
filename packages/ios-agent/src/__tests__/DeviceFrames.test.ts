import { describe, expect, it } from 'vitest'
import type { ChromeData } from '../DeviceChromeLoader'
import { DeviceFrames, noFrameYet, type FrameSession } from '../DeviceFrames'
import type { IntegratedScreen } from '../panels'
import type { DeviceOrientation } from '../PhysicalOrientation'

// Which frame each session is sent, how far turned, and when it is sent again. `IOSAgent.test.ts` holds the same through
// boots, rotations and folds.

const frameOf = (name: string) => ({ width: 1, height: 1, buttons: [], name }) as unknown as ChromeData
const MODEL = frameOf('model'), COVER = frameOf('cover'), OPEN = frameOf('open')
const panel = (deviceName: string): IntegratedScreen => ({
  screenId: 1, uuid: `uuid-${deviceName}`, deviceName, width: 10, height: 20, scale: 2, chromeId: deviceName,
})
const tick = () => new Promise((r) => setTimeout(r, 0))

function setup({ multi = false } = {}) {
  const world = {
    connected: true, held: 'portrait' as DeviceOrientation | null, lit: null as IntegratedScreen | null,
    frames: { model: MODEL, cover: COVER, open: OPEN } as Record<string, ChromeData | null>, scale: 7 as number | undefined,
    loading: () => {},
  }
  const asked: string[] = []
  const sent: Array<{ to: string; frame: string; turn?: number; scale?: number }> = []
  const sessions: FrameSession[] = []
  const session = (deviceId: string, sessionId = `s-${deviceId}`): FrameSession => {
    const one = { deviceId, sessionId, boots: { booting: false }, frame: noFrameYet() }
    sessions.push(one)
    return one
  }
  const frames = new DeviceFrames({
    chromeLoader: { load: async (type, p) => {
      asked.push(`${type}${p ? ` ${p.chromeId} ${p.width}x${p.height}` : ''}`)
      world.loading()
      return world.frames[p ? p.chromeId : 'model'] ?? null
    } },
    typePanels: { scaleBasis: async () => world.scale, nativeOrientation: (_type, name) => (name === 'open' ? 270 : 0) },
    devices: { isMultiPanel: () => multi, typeOf: () => 'type-1' },
    foldables: { litPanel: () => world.lit },
    physical: { last: () => world.held },
    sessions: () => sessions,
    connected: () => world.connected,
    send: (m) => {
      const p = m.payload as unknown as { name: string; streamRotation?: number; scaleBasis?: number }
      sent.push({ to: m.sessionId, frame: p.name, ...(p.streamRotation === undefined ? {} : { turn: p.streamRotation }), ...(p.scaleBasis === undefined ? {} : { scale: p.scaleBasis }) })
    },
  })
  const first = (s: FrameSession, isStale = () => false) => frames.sendFirst(s, { id: s.deviceId, name: 'iPhone', typeId: 'type-1' }, isStale)
  return { frames, world, asked, sent, session, first, taken: () => sent.splice(0) }
}

describe('DeviceFrames', () => {
  it('sends a device its model\'s frame, turned the way it is held, and never touches the shared one', async () => {
    const s = setup()
    const a = s.session('a')
    s.world.held = 'landscapeLeft'
    expect(await s.first(a)).toBe(true)
    expect(s.sent).toEqual([{ to: 's-a', frame: 'model', turn: expect.any(Number) }])
    expect(s.asked).toEqual(['type-1'])
    expect(MODEL).not.toHaveProperty('streamRotation')
    expect(a.frame).toEqual({ chrome: MODEL, settled: true, rotation: s.sent[0]!.turn, basis: undefined })
  })

  it('asks by the device\'s name when its type is not known, and sends no turn before it is read', async () => {
    const s = setup()
    s.world.held = null
    await s.frames.sendFirst(s.session('a'), { id: 'a', name: 'iPhone 15' }, () => false)
    expect(s.asked).toEqual(['iPhone 15'])
    expect(s.sent).toEqual([{ to: 's-a', frame: 'model' }])
  })

  it('stores and sends nothing for a boot that went stale in the load, or a relay that went away', async () => {
    const s = setup()
    const a = s.session('a')
    let stale = false
    s.world.loading = () => { stale = true }
    expect(await s.first(a, () => stale)).toBe(false)
    s.world.loading = () => { s.world.connected = false }
    expect(await s.first(a)).toBe(true)
    expect(a.frame).toEqual(noFrameYet())
    expect(s.sent).toEqual([])
  })

  it('does not note as sent what a relay that is away was not sent', async () => {
    const s = setup({ multi: true })
    const a = s.session('a')
    a.frame = { chrome: OPEN, settled: true, rotation: 180, basis: 7 }
    s.world.lit = panel('cover')
    s.world.connected = false
    await s.frames.resend('a')
    s.frames.resendTurn('a')
    expect(a.frame).toEqual({ chrome: OPEN, settled: true, rotation: 180, basis: 7 })
    s.world.connected = true
    await s.frames.resend('a')
    s.world.held = 'portraitUpsideDown'
    await s.frames.resend('a')
    expect(s.sent).toEqual([{ to: 's-a', frame: 'cover', turn: 0, scale: 7 }, { to: 's-a', frame: 'cover', turn: 180, scale: 7 }])
  })

  it('replaces the model\'s frame when a panel lit up during the load, and sends the same frame once', async () => {
    const s = setup({ multi: true })
    const a = s.session('a')
    s.world.loading = () => { s.world.lit = panel('open') }
    await s.first(a)
    await tick()
    expect(s.taken()).toEqual([{ to: 's-a', frame: 'model', turn: 90, scale: 7 }, { to: 's-a', frame: 'open', turn: 90, scale: 7 }])
    await s.frames.resend('a')
    expect(s.sent).toEqual([])
    s.world.lit = panel('cover')
    s.world.loading = () => {}
    await s.frames.resend('a')
    expect(s.taken()).toEqual([{ to: 's-a', frame: 'cover', turn: 0, scale: 7 }])
    s.world.scale = 8
    await s.frames.resend('a')
    expect(s.taken()).toEqual([{ to: 's-a', frame: 'cover', turn: 0, scale: 8 }])
  })

  it('sends the lit panel\'s frame though the model\'s failed to load', async () => {
    const s = setup({ multi: true })
    s.world.frames.model = null
    s.world.loading = () => { s.world.lit = panel('cover') }
    await s.first(s.session('a'))
    await tick()
    expect(s.sent).toEqual([{ to: 's-a', frame: 'cover', turn: 0, scale: 7 }])
    // The panel's size in points, not its pixels.
    expect(s.asked).toEqual(['type-1', 'type-1 cover 5x10'])
  })

  it('gives a panel\'s frame only to the device\'s sessions that have had their first', async () => {
    const s = setup({ multi: true })
    s.world.lit = panel('cover')
    const [a, b] = [s.session('a'), s.session('b')]
    s.session('a', 'still loading')
    a.frame.settled = b.frame.settled = true
    await s.frames.resend('a')
    expect(s.sent.map((m) => m.to)).toEqual(['s-a'])
  })

  it('turns the frame a session has, but not one that is booting, has none, or is turned so already', () => {
    const s = setup()
    const [a, booting, other] = [s.session('a'), s.session('a', 'booting'), s.session('b')]
    s.session('a', 'none')
    a.frame.chrome = booting.frame.chrome = other.frame.chrome = MODEL
    booting.boots = { booting: true }
    s.frames.resendTurn('a')
    s.frames.resendTurn('a')
    expect(s.taken()).toEqual([{ to: 's-a', frame: 'model', turn: 0 }])
    s.world.held = 'portraitUpsideDown'
    s.frames.resendTurn('a')
    expect(s.sent).toEqual([{ to: 's-a', frame: 'model', turn: 180 }])
  })
})
