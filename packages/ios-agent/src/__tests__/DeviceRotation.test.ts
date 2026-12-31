import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeviceRotation } from '../DeviceRotation'
import type { DeviceOrientation } from '../PhysicalOrientation'

// Which way a device is turned, in what order, and who is told. `IOSAgent.test.ts` holds the same through boots and runs.

const tick = () => new Promise((r) => setTimeout(r, 0))
/** What Purple calls each orientation, as `rotation-helper` takes it: the landscapes are the other way round. */
const PURPLE_TO_HELD: Record<string, DeviceOrientation> = {
  portrait: 'portrait', portraitUpsideDown: 'portraitUpsideDown', landscapeLeft: 'landscapeRight', landscapeRight: 'landscapeLeft',
}

function setup({ multi = false, held = 'portrait' as DeviceOrientation, readable = true, last = null as DeviceOrientation | null } = {}) {
  const world = { held, readable, last, takes: true, settles: true, asked: null as DeviceOrientation | null }
  const did: string[] = []
  const rotation = new DeviceRotation({
    simctl: { rotate: async (id, to) => { did.push(`${id} purple ${to}`); world.asked = PURPLE_TO_HELD[to]!; if (world.takes) world.held = world.asked } },
    physical: {
      read: async () => { if (world.readable) world.last = world.held; return world.readable ? world.held : null },
      last: () => world.last,
      note: (_id, o) => { did.push(`noted ${o}`); world.last = o },
      // A turn that did not show at once: it lands now, or never does.
      await: async (_id, done) => { did.push('waited'); if (world.settles && world.asked) world.held = world.asked; return done(world.held) ? world.held : null },
    },
    devices: { isMultiPanel: () => multi },
    foldables: { turnHeld: async (id, direction, target, isStale) => {
      did.push(`${id} helper ${direction ?? target ?? 'toggle'}${isStale ? ' unless stale' : ''}`)
      if (world.takes && target === 'portrait') world.held = 'portrait'
    } },
    onFoldableTurned: (id) => { did.push(`${id} panel`) },
    onSingleTurned: (id) => { did.push(`${id} turned`) },
  })
  return { rotation, world, did, taken: () => did.splice(0) }
}

afterEach(() => { vi.restoreAllMocks() })

describe('DeviceRotation', () => {
  it('turns a single-panel device from where it is held, and tells its viewers', async () => {
    const s = setup({ held: 'landscapeRight' })
    await s.rotation.turn('a', { direction: 'clockwise' })
    expect(s.taken()).toEqual(['a purple portraitUpsideDown', 'a turned'])
    await s.rotation.turn('a', { direction: 'counterclockwise' })
    expect(s.taken()).toEqual(['a purple landscapeLeft', 'a turned'])
  })

  // An older dashboard's request: its landscape is 270 exactly, and with neither it toggles.
  it.each<[DeviceOrientation, 'portrait' | 'landscape' | undefined, string | null]>([
    ['portrait', 'portrait', null], ['landscapeRight', 'portrait', 'portrait'], ['landscapeLeft', 'landscape', null],
    ['landscapeRight', 'landscape', 'landscapeRight'], ['portrait', undefined, 'landscapeRight'], ['landscapeLeft', undefined, 'portrait'],
  ])('held %s and asked for %s', async (held, orientation, purple) => {
    const s = setup({ held })
    await s.rotation.turn('a', orientation ? { orientation } : undefined)
    expect(s.did).toEqual([...(purple ? [`a purple ${purple}`] : []), 'a turned'])
  })

  it('stands a device nobody can say the orientation of up first, and remembers what it set', async () => {
    const s = setup({ readable: false })
    await s.rotation.turn('a', { direction: 'clockwise' })
    expect(s.did).toEqual(['a purple portrait', 'noted portrait', 'a purple landscapeLeft', 'noted landscapeRight', 'a turned'])
  })

  it('waits for a turn that does not show at once, and says when it never does', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const s = setup()
    s.world.takes = false
    await s.rotation.turn('a', { direction: 'clockwise' })
    expect(s.taken()).toEqual(['a purple landscapeLeft', 'waited', 'a turned'])
    expect(warn).not.toHaveBeenCalled()
    s.world.settles = false
    await s.rotation.turn('a', { direction: 'clockwise' })
    expect(warn.mock.calls.flat().join(' ')).toContain('asked for portraitUpsideDown, still landscapeRight')
  })

  it('turns a multi-panel device through its helper only', async () => {
    const s = setup({ multi: true })
    await s.rotation.turn('a', { direction: 'clockwise' })
    await s.rotation.turn('a', { orientation: 'landscape' })
    expect(s.did).toEqual(['a helper clockwise', 'a panel', 'a helper landscape', 'a panel'])
  })

  it('stands a device up before its first frame for a run, or when nothing says how it is held', async () => {
    const known = setup({ held: 'landscapeLeft' })
    await known.rotation.beforeFirstFrame('a', false)
    expect(known.did).toEqual([])
    await known.rotation.beforeFirstFrame('a', true)
    expect(known.did).toEqual(['a purple portrait', 'noted portrait'])
    const remembered = setup({ readable: false, last: 'landscapeLeft' })
    await remembered.rotation.beforeFirstFrame('a', false)
    expect(remembered.did).toEqual([])
    const unknown = setup({ readable: false })
    await unknown.rotation.beforeFirstFrame('a', false)
    expect(unknown.did).toEqual(['a purple portrait', 'noted portrait'])
  })

  it('does one turn of a device at a time, whoever asks, and goes on after one that failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = setup()
    let fail!: () => void
    const stuck = new Promise<never>((_r, reject) => { fail = () => reject(new Error('gone')) })
    const queue = s.rotation as unknown as { enqueue(id: string, step: () => Promise<void>): Promise<void>; queues: Map<string, unknown> }
    void queue.enqueue('a', () => stuck)
    let stale = false
    const all = [s.rotation.turn('a', { direction: 'clockwise' }), s.rotation.standUp('a'), s.rotation.beforeFirstFrame('a', true),
      s.rotation.standUpHeld('a', () => false), s.rotation.standUpFoldable('a', () => stale), s.rotation.standUpHeld('a', () => stale)]
    await s.rotation.turn('b', { direction: 'clockwise' })
    expect(s.taken()).toEqual(['b purple landscapeLeft', 'b turned'])
    s.world.held = 'portrait'
    stale = true
    fail()
    await Promise.all(all)
    expect(s.did).toEqual(['a purple landscapeLeft', 'a turned', 'a purple portrait', 'noted portrait', 'a purple portrait', 'noted portrait', 'a turned'])
    await tick()
    expect(queue.queues.size).toBe(0)
  })

  it('keeps a newer turn\'s place in the queue when the one before it ends', async () => {
    const s = setup()
    const queue = s.rotation as unknown as { enqueue(id: string, step: () => Promise<void>): Promise<void> }
    let release!: () => void
    const order: string[] = []
    const first = queue.enqueue('a', async () => { order.push('first') })
    void queue.enqueue('a', () => new Promise<void>((r) => { release = r }))
    await first
    await tick()
    const third = queue.enqueue('a', async () => { order.push('third') })
    await tick()
    expect(order).toEqual(['first'])
    release()
    await third
    expect(order).toEqual(['first', 'third'])
  })

  it('hands a multi-panel stand-up its boot\'s staleness, and leaves the viewers to the boot', async () => {
    const s = setup({ multi: true })
    await s.rotation.standUpFoldable('a', () => false)
    expect(s.did).toEqual(['a helper portrait unless stale'])
  })

  it('fails a run reset\'s stand-up when the turn throws or the device stays on its side', async () => {
    const s = setup({ multi: true, held: 'landscapeLeft' })
    await s.rotation.standUpHeld('a', () => false)
    expect(s.taken()).toEqual(['a helper portrait unless stale', 'a panel'])
    s.world.takes = false
    s.world.held = 'landscapeLeft'
    await expect(s.rotation.standUpHeld('a', () => false)).rejects.toThrow('the device did not turn upright (landscapeLeft)')
    const single = setup({ held: 'landscapeLeft' })
    single.world.takes = false
    vi.spyOn(single.rotation as unknown as { turnSingle(): Promise<void> }, 'turnSingle').mockRejectedValue(new Error('purple gone'))
    await expect(single.rotation.standUpHeld('a', () => false)).rejects.toThrow('purple gone')
  })
})
