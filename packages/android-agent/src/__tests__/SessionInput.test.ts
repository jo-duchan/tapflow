import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { noSessionAnswer, SessionInput } from '../SessionInput'

// A session's input against made-up backends: what each is sent, and what the viewer is answered. Over the relay, and with
// the real ones: `AndroidAgent.test.ts`.

type Gate = { wait: Promise<void>; go: () => void; fail: (e: unknown) => void }
const park = (): Gate => {
  let go!: () => void, fail!: (e: unknown) => void
  const wait = new Promise<void>((resolve, reject) => { go = resolve; fail = reject })
  return { wait, go, fail }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

function setup({ on = 'channel' as 'channel' | 'helper' | 'nothing', booted = true } = {}) {
  const log: string[] = []
  const fails: Record<string, unknown> = {}
  const holds: Record<string, Promise<void>> = {}
  /** A pointer channel; `queue` gives it gRPC's `holdUntil`. */
  const channel = (name: string, queue = true) => {
    const write = (what: string) => (...args: unknown[]) => {
      log.push([`${name}.${what}`, ...args].join(' '))
      if (`${name}.${what}` in fails) return Promise.reject(fails[`${name}.${what}`])
      return holds[`${name}.${what}`]
    }
    return {
      name, ready: true, isReady() { return this.ready },
      touchDown: write('down'), touchMove: write('move'), touchUp: write('up'), touchCancel: write('cancel'),
      pinchStart: write('pinchStart'), pinchMove: write('pinchMove'), pinchEnd: write('pinchEnd'),
      ...(queue ? { holdUntil: (gate: Promise<unknown>) => { log.push(`${name}.hold`); void gate } } : {}),
    }
  }
  const helper = (name: string) => {
    const says = (what: string) => (...args: unknown[]) => { log.push([`${name}.${what}`, ...args].join(' ')) }
    return {
      name, touchStart: says('start'), touchMove: says('move'), touchCancel: says('cancel'), pinchStart: says('pinchStart'), pinchMove: says('pinchMove'),
      touchEnd: async () => { says('end')(); await holds[`${name}.end`]; if (`${name}.end` in fails) throw fails[`${name}.end`]; return 'delivered' as const },
      pinchEnd: () => { says('pinchEnd')(); return 'unsupported' as const },
      pressButton: async (button: string) => { says('button')(button); if (`${name}.button` in fails) throw fails[`${name}.button`]; return button === 'home' ? 'delivered' as const : 'unsupported' as const },
    }
  }
  const backend = {
    pointer: (on === 'channel' ? channel('grpc') : null) as ReturnType<typeof channel> | null,
    touchHelper: (on === 'nothing' ? null : helper('adb')) as ReturnType<typeof helper> | null,
  }
  const screen = {
    sized: true,
    fromFrame: (x: number, y: number, space?: string) => (space === 'frame' ? { x: y, y: x } : { x, y }),
    toDevicePx: (x: number, y: number) => ({ px: x * 1000, py: y * 2000 }),
    toNatural: (x: number, y: number) => ({ x: 1 - x, y: 1 - y }),
  }
  const seq = { now: 0 }
  const boots = { booted, staleAfterRestart: () => { const at = seq.now; return () => seq.now !== at } }
  const held = { gate: undefined as Promise<void> | undefined }
  const watch = {
    down: vi.fn((..._args: unknown[]) => { log.push('watch.down') }), move: vi.fn((_x: number, _y: number) => {}),
    heldUp: vi.fn(() => held.gate), up: vi.fn((..._args: unknown[]) => {}), cancel: vi.fn(() => {}),
  }
  const watching = { now: true }
  const sent: Array<Record<string, unknown>> = []
  const adbSays = { booted: true }
  const isBooted = vi.fn(async (_deviceId: string) => adbSays.booted)
  const press = vi.fn(async (_serial: string, _code: string, _modifiers: number): Promise<'delivered' | 'unsupported'> => 'delivered')
  const getSerial = vi.fn((_deviceId: string): string | undefined => 'emulator-5554')
  const input = new SessionInput(
    { sessionId: 's1', deviceId: 'avd:Pixel', boots, backend: backend as never, screen: screen as never },
    { adb: { getSerial }, keys: { press }, observation: { watchOf: (id) => (watching.now && id === 'avd:Pixel' ? watch as never : undefined) }, isBooted, send: (m) => { sent.push(m as never) } },
  )
  return { input, log, fails, holds, channel, helper, backend, screen, seq, boots, held, watch, watching, sent, adbSays, isBooted, press, getSerial }
}
const AT = { x: 0.25, y: 0.5 }, TO = { x: 0.5, y: 0.75 }
const FINGERS = { f0: { x: 0.25, y: 0.5 }, f1: { x: 0.75, y: 0.125 } }
const done = (requestId = 'r1') => ({ type: 'input:done', sessionId: 's1', requestId })
const refused = (reason: string, requestId = 'r1') => expect.objectContaining({ type: 'input:error', sessionId: 's1', requestId, reason })

describe('SessionInput', () => {
  let errors: string[]
  beforeEach(() => { errors = []; vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errors.push(a.join(' ')) }) })
  afterEach(() => { vi.restoreAllMocks() })

  describe('a touch', () => {
    it('goes to the pointer channel in device pixels, and ends where it last was', async () => {
      const s = setup()
      s.input.touchStart(AT)
      s.input.touchMove(TO)
      s.input.touchEnd('r1', false)
      expect(s.log).toEqual(['grpc.down 0 250 1000', 'watch.down', 'grpc.move 0 500 1500', 'grpc.up 0 500 1500'])
      await tick()
      expect(s.sent).toEqual([done()])
    })

    it('goes to the adb helper as fractions, and is answered with what it reports', async () => {
      const s = setup({ on: 'helper' })
      s.input.touchStart(AT)
      s.input.touchMove(TO)
      s.input.touchEnd('r1', true)
      expect(s.log).toEqual(['adb.start 0.25 0.5', 'adb.move 0.5 0.75', 'adb.end'])
      await tick()
      expect(s.sent).toEqual([done()])
    })

    it('goes to the helper while the size to place it with is unknown', () => {
      const s = setup()
      s.screen.sized = false
      s.input.touchStart(AT)
      expect(s.log).toEqual(['adb.start 0.25 0.5'])
    })

    it('measured on the frame is turned to the screen first', () => {
      const s = setup()
      s.input.touchStart({ ...AT, space: 'frame' })
      s.input.touchMove({ ...TO, space: 'frame' })
      expect(s.log).toEqual(['grpc.down 0 500 500', 'watch.down', 'grpc.move 0 750 1000'])
      expect(s.watch.down).toHaveBeenCalledWith(0.5, 0.25, { x: 0.5, y: 0.75 }, undefined)
      expect(s.watch.move).toHaveBeenCalledWith(0.75, 0.5)
    })

    it('that the channel refuses, or cannot take, is answered as that', async () => {
      const s = setup()
      s.fails['grpc.up'] = new Error('deadline')
      s.input.touchStart(AT)
      s.input.touchEnd('r1', false)
      await tick()
      s.input.touchStart(AT)
      s.backend.pointer!.ready = false
      s.log.length = 0
      s.input.touchEnd('r2', false)
      await tick()
      expect(s.sent).toEqual([refused('dispatch-failed'), refused('channel-unavailable', 'r2')])
      expect(s.log).toEqual([])
      expect(errors.filter((l) => l.includes('pointer dispatch failed: deadline'))).toHaveLength(1)
    })

    it('whose down or move the channel refuses says nothing of it', async () => {
      const s = setup()
      s.fails['grpc.down'] = s.fails['grpc.move'] = new Error('deadline')
      s.input.touchStart(AT)
      s.input.touchMove(TO)
      await tick()
      expect(s.sent).toEqual([])
      expect(errors).toEqual([])
    })

    it('is answered once its up is written, and the next one need not wait for that', async () => {
      const s = setup()
      const { wait, go } = park()
      s.holds['grpc.up'] = wait
      s.input.touchStart(AT)
      s.input.touchEnd('r1', false)
      s.input.touchStart(TO)
      await tick()
      expect(s.sent).toEqual([])
      delete s.holds['grpc.up']
      s.input.touchEnd('r2', false)
      await tick()
      expect(s.sent).toEqual([done('r2')])
      go()
      await tick()
      expect(s.sent).toEqual([done('r2'), done('r1')])
    })
  })

  describe('a gesture belongs to the backend that opened it', () => {
    it('with none open, a move is dropped and an end completes nothing', async () => {
      const s = setup()
      s.input.touchMove(AT)
      s.input.pinchMove(FINGERS)
      s.input.touchEnd('r1', false)
      s.input.pinchEnd('r2')
      await tick()
      expect(s.log).toEqual([])
      expect(s.watch.move).not.toHaveBeenCalled()
      expect(s.sent).toEqual([refused('no-gesture'), refused('no-gesture', 'r2')])
    })

    it.each(['nothing', 'helper', 'channel'] as const)('with none open, the channel is what is missing only when nothing serves (%s)', async (on) => {
      const s = setup({ on })
      if (on === 'channel') s.backend.touchHelper = null
      s.input.touchStart(AT)
      s.input.forgetGesture()
      s.input.touchEnd('r1', false)
      await tick()
      expect(s.sent).toEqual([refused(on === 'nothing' ? 'channel-unavailable' : 'no-gesture')])
    })

    it('a second end finds the first one took it', async () => {
      const s = setup()
      s.input.touchStart(AT)
      s.input.touchEnd('r1', false)
      s.input.touchEnd('r2', false)
      await tick()
      expect(s.sent).toContainEqual(done())
      expect(s.sent).toContainEqual(refused('no-gesture', 'r2'))
    })

    it('an end of the other kind leaves it open', async () => {
      const s = setup()
      s.input.pinchStart(FINGERS)
      s.input.touchMove(TO)
      s.input.touchEnd('r1', false)
      s.input.pinchEnd('r2')
      await tick()
      expect(s.sent).toContainEqual(refused('no-gesture'))
      expect(s.sent).toContainEqual(done('r2'))
      expect(s.log).toEqual(['grpc.pinchStart 250 1000 750 250', 'grpc.pinchEnd'])
    })

    it('a channel replaced under a touch gets its release, no more, and the end is not called delivered', async () => {
      const s = setup()
      s.input.touchStart(AT)
      s.backend.pointer = s.channel('next')
      s.input.touchMove(TO)
      s.input.touchEnd('r1', false)
      await tick()
      expect(s.log).toEqual(['grpc.down 0 250 1000', 'watch.down', 'next.up 0 250 1000'])
      expect(s.watch.move).not.toHaveBeenCalled()
      expect(s.sent).toEqual([refused('no-gesture')])
    })

    it('a pinch, or a touch being cancelled, is released as that on the channel that replaced its own', async () => {
      const s = setup()
      s.input.pinchStart(FINGERS)
      s.backend.pointer = s.channel('next')
      s.fails['next.pinchEnd'] = new Error('deadline')
      s.input.pinchEnd('r1')
      s.input.touchStart(AT)
      s.backend.pointer = s.channel('last')
      s.input.touchCancel()
      await tick()
      expect(s.log).toEqual(['grpc.pinchStart 250 1000 750 250', 'next.pinchEnd', 'next.down 0 250 1000', 'watch.down', 'last.cancel 0 250 1000'])
      expect(errors).toEqual([])
    })

    it('a channel gone under it has nothing released, and is still no gesture', async () => {
      const s = setup()
      s.input.touchStart(AT)
      Object.assign(s.backend, { pointer: null, touchHelper: null })
      s.input.touchEnd('r1', false)
      await tick()
      expect(s.log).toEqual(['grpc.down 0 250 1000', 'watch.down'])
      expect(s.sent).toEqual([refused('no-gesture')])
    })

    it('a helper replaced under it, or joined by a channel, is told apart', async () => {
      const s = setup({ on: 'helper' })
      s.input.touchStart(AT)
      s.backend.pointer = s.channel('grpc')
      s.input.touchMove(TO)
      s.input.touchEnd('r1', false)
      s.input.touchStart(AT)
      await tick()
      s.backend.pointer = null
      s.input.touchStart(AT)
      s.backend.touchHelper = s.helper('next')
      s.input.touchMove(TO)
      s.input.touchEnd('r2', false)
      await tick()
      expect(s.log).toEqual(['adb.start 0.25 0.5', 'adb.move 0.5 0.75', 'adb.end', 'grpc.down 0 250 1000', 'watch.down', 'adb.start 0.25 0.5'])
      expect(s.sent).toEqual([done(), refused('no-gesture', 'r2')])
    })

    it('a helper replaced under it has nothing to let go on the channel serving by then', async () => {
      const s = setup({ on: 'helper' })
      s.input.touchStart(AT)
      Object.assign(s.backend, { pointer: s.channel('grpc'), touchHelper: s.helper('next') })
      s.input.touchEnd('r1', false)
      await tick()
      expect(s.log).toEqual(['adb.start 0.25 0.5'])
      expect(s.sent).toEqual([refused('no-gesture')])
    })

    it('one forgotten is not completed, nor released', async () => {
      const s = setup()
      s.input.touchStart(AT)
      s.input.forgetGesture()
      s.input.touchEnd('r1', false)
      await tick()
      expect(s.log).toEqual(['grpc.down 0 250 1000', 'watch.down'])
      expect(s.sent).toEqual([refused('no-gesture')])
    })

    it('one opened with nothing to serve it forgets the one before', async () => {
      const s = setup()
      s.input.touchStart(AT)
      const was = s.backend.pointer
      Object.assign(s.backend, { pointer: null, touchHelper: null })
      s.input.touchStart(AT)
      s.backend.pointer = was
      s.input.touchEnd('r1', false)
      await tick()
      expect(s.sent).toEqual([refused('no-gesture')])
    })
  })

  describe('a cancel', () => {
    it('lifts the touch where it last was without completing it, unanswered, and its end finds nothing', async () => {
      const s = setup()
      s.fails['grpc.cancel'] = new Error('deadline')
      s.input.touchStart(AT)
      s.input.touchMove(TO)
      s.input.touchCancel()
      expect(s.log.slice(-1)).toEqual(['grpc.cancel 0 500 1500'])
      expect(s.watch.cancel).toHaveBeenCalledTimes(1)
      await tick()
      expect(s.sent).toEqual([])
      s.input.touchEnd('r1', false)
      await tick()
      expect(s.sent).toEqual([refused('no-gesture')])
    })

    it('goes to the helper that has the touch, and nowhere without one', () => {
      const s = setup({ on: 'helper' })
      s.input.touchCancel()
      expect(s.log).toEqual([])
      s.input.touchStart(AT)
      s.input.touchCancel()
      expect(s.log).toEqual(['adb.start 0.25 0.5', 'adb.cancel'])
    })
  })

  describe('a pinch', () => {
    it('goes to the channel in device pixels', async () => {
      const s = setup()
      s.input.pinchStart(FINGERS)
      s.input.pinchMove({ ...FINGERS, space: 'frame' })
      s.input.pinchEnd('r1')
      await tick()
      expect(s.log).toEqual(['grpc.pinchStart 250 1000 750 250', 'grpc.pinchMove 500 500 125 1500', 'grpc.pinchEnd'])
      expect(s.sent).toEqual([done()])
      expect(s.watch.down).not.toHaveBeenCalled()
    })

    it('is turned first when measured on the frame, and refused by the helper', async () => {
      const s = setup({ on: 'helper' })
      s.input.pinchStart({ ...FINGERS, space: 'frame' })
      s.input.pinchMove(FINGERS)
      s.input.pinchEnd('r1')
      await tick()
      expect(s.log).toEqual(['adb.pinchStart 0.5 0.25 0.125 0.75', 'adb.pinchMove 0.25 0.5 0.75 0.125', 'adb.pinchEnd'])
      expect(s.sent).toEqual([refused('unsupported')])
    })

    it('that the channel refuses is answered as that, and its other frames are not', async () => {
      const s = setup()
      for (const what of ['pinchStart', 'pinchMove', 'pinchEnd']) s.fails[`grpc.${what}`] = new Error('deadline')
      s.input.pinchStart(FINGERS)
      s.input.pinchMove(FINGERS)
      s.input.pinchEnd('r1')
      await tick()
      expect(s.sent).toEqual([refused('dispatch-failed')])
      expect(errors).toHaveLength(1)
    })
  })

  describe('what is observed of a touch', () => {
    it('is its down on the channel, once sent, and its up with the request', () => {
      const s = setup()
      const { wait } = park()
      s.holds['grpc.down'] = wait
      s.input.touchStart(AT)
      expect(s.log).toEqual(['grpc.down 0 250 1000', 'watch.down'])
      expect(s.watch.down).toHaveBeenCalledWith(0.25, 0.5, { x: 0.75, y: 0.5 }, wait)
      s.input.touchEnd('r1', false)
      expect(s.watch.up).toHaveBeenCalledWith('s1', 'r1', undefined)
      expect(s.watch.heldUp).not.toHaveBeenCalled()
      expect(s.watch.cancel).not.toHaveBeenCalled()
    })

    it('is not the down of one the helper plays at its end, and is let go when an end completes nothing', () => {
      const s = setup({ on: 'helper' })
      s.input.touchStart(AT)
      s.input.touchMove(TO)
      expect(s.watch.down).not.toHaveBeenCalled()
      expect(s.watch.move).toHaveBeenCalledWith(0.5, 0.75)
      s.input.touchEnd('r1', true)
      expect(s.watch.up).toHaveBeenCalledWith('s1', 'r1', undefined)
      expect(s.watch.heldUp).not.toHaveBeenCalled()
      s.input.touchEnd('r2', true)
      expect(s.watch.up).toHaveBeenCalledTimes(1)
      expect(s.watch.cancel).toHaveBeenCalledTimes(1)
    })

    it('is nothing on a device not observed', async () => {
      const s = setup()
      s.watching.now = false
      s.input.touchStart(AT)
      s.input.touchMove(TO)
      s.input.touchEnd('r1', true)
      s.input.touchStart(AT)
      s.input.touchCancel()
      await tick()
      expect(s.sent).toEqual([done()])
      expect(s.log).not.toContain('grpc.hold')
    })

    it("holds a machine's up in the channel's queue, just ahead of it", async () => {
      const s = setup()
      s.held.gate = park().wait
      s.input.touchStart(AT)
      s.input.touchEnd('r1', true)
      expect(s.log.slice(-2)).toEqual(['grpc.hold', 'grpc.up 0 250 1000'])
      expect(s.watch.up).toHaveBeenCalledWith('s1', 'r1', s.held.gate)
      await tick()
      expect(s.log.at(-2)).toBe('grpc.hold')
      expect(s.sent).toEqual([done()])
    })

    it('holds nothing on a channel with no queue', () => {
      const s = setup()
      s.backend.pointer = s.channel('scrcpy', false)
      s.held.gate = park().wait
      s.input.touchStart(AT)
      s.input.touchEnd('r1', true)
      expect(s.watch.heldUp).not.toHaveBeenCalled()
      expect(s.log.at(-1)).toBe('scrcpy.up 0 250 1000')
    })

    it.each([true, false])('lets a held pointer go on the channel that replaced its own meanwhile (%s)', async (machine) => {
      const s = setup()
      const { wait, go } = park()
      s.held.gate = park().wait
      s.holds['grpc.up'] = wait
      s.input.touchStart(AT)
      s.input.touchEnd('r1', machine)
      s.backend.pointer = s.channel('next')
      s.fails['next.up'] = new Error('deadline')
      go()
      await tick()
      expect(s.log.filter((l) => l.startsWith('next'))).toEqual(machine ? ['next.up 0 250 1000'] : [])
      expect(s.sent).toEqual([done()])
    })
  })

  describe('a key and a button', () => {
    it.each([[{ code: 'Enter' }, 'Enter', 0], [{ code: 'KeyA', modifiers: 2 }, 'KeyA', 2]] as const)('%j is pressed over adb', async (press, code, modifiers) => {
      const s = setup()
      s.press.mockResolvedValueOnce('unsupported')
      s.input.key('r1', press)
      s.input.key('r2', press)
      await tick()
      expect(s.press.mock.calls).toEqual([['emulator-5554', code, modifiers], ['emulator-5554', code, modifiers]])
      expect(s.sent).toContainEqual(refused('unsupported'))
      expect(s.sent).toContainEqual(done('r2'))
    })

    it('a button is pressed by the helper whatever serves touches', async () => {
      const s = setup()
      s.input.button('r1', { name: 'home' })
      s.input.button('r2', { name: 'nope' } as never)
      await tick()
      expect(s.log).toEqual(['adb.button home', 'adb.button nope'])
      expect(s.sent).toContainEqual(done())
      expect(s.sent).toContainEqual(refused('unsupported', 'r2'))
    })

    it.each([[undefined], [{}]])('with %j for a payload is malformed', async (press) => {
      const s = setup()
      s.input.key('r1', press)
      s.input.button('r2', press)
      await tick()
      expect(s.sent).toEqual([refused('malformed'), refused('malformed', 'r2')])
      expect(s.press).not.toHaveBeenCalled()
    })

    it('with no device on adb, and no helper, has no channel', async () => {
      const s = setup({ on: 'nothing' })
      s.getSerial.mockReturnValue(undefined)
      s.input.key('r1', { code: 'Enter' })
      s.input.button('r2', { name: 'home' })
      s.input.key('r3', undefined)
      await tick()
      expect(s.getSerial).toHaveBeenCalledWith('avd:Pixel')
      expect(s.sent).toEqual([refused('channel-unavailable'), refused('channel-unavailable', 'r2'), refused('channel-unavailable', 'r3')])
    })
  })

  describe('the answer', () => {
    it('asks adb whether the device is up only until it is known to be', async () => {
      const s = setup({ booted: false })
      for (const id of ['r1', 'r2']) { s.input.button(id, { name: 'home' }); await tick() }
      expect(s.isBooted.mock.calls).toEqual([['avd:Pixel']])
      expect(s.boots.booted).toBe(true)
      expect(s.sent).toEqual([done(), done('r2')])
    })

    it('is that the device is not up when adb says so, and does not ask for an input that failed anyway', async () => {
      const s = setup({ booted: false })
      s.adbSays.booted = false
      s.input.button('r1', { name: 'nope' } as never)
      await tick()
      expect(s.isBooted).not.toHaveBeenCalled()
      s.input.button('r2', { name: 'home' })
      await tick()
      expect(s.sent).toEqual([refused('unsupported'), refused('not-booted', 'r2')])
      expect(s.boots.booted).toBe(false)
    })

    it.each([
      ['a touch', (s: ReturnType<typeof setup>) => { s.input.touchStart(AT); s.input.touchEnd('r1', false) }],
      ['a pinch', (s: ReturnType<typeof setup>) => { s.input.pinchStart(FINGERS); s.input.pinchEnd('r1') }],
      ['a key', (s: ReturnType<typeof setup>) => { s.input.key('r1', { code: 'Enter' }) }],
      ['a button', (s: ReturnType<typeof setup>) => { s.input.button('r1', { name: 'home' }) }],
    ])('to %s does not call a device up that a boot took since', async (_what, go) => {
      const s = setup({ booted: false })
      go(s)
      s.seq.now++
      await tick()
      expect(s.sent).toEqual([done()])
      expect(s.boots.booted).toBe(false)
    })

    it('that cannot be made is logged', async () => {
      const s = setup({ on: 'helper' })
      s.fails['adb.end'] = s.fails['adb.button'] = new Error('broken')
      s.press.mockRejectedValue(new Error('broken'))
      s.input.touchStart(AT)
      s.input.touchEnd('r1', false)
      s.input.button('r2', { name: 'home' })
      s.input.key('r3', { code: 'Enter' })
      await tick()
      expect(s.sent).toEqual([])
      for (const what of ['touch:end', 'button', 'key']) expect(errors.filter((l) => l.includes(`input:${what} ack failed:`))).toHaveLength(1)
    })

    it('to a pinch, that cannot be made, is logged', async () => {
      const s = setup({ booted: false })
      s.isBooted.mockRejectedValue(new Error('broken'))
      s.input.pinchStart(FINGERS)
      s.input.pinchEnd('r1')
      await tick()
      expect(s.sent).toEqual([])
      expect(errors.filter((l) => l.includes('input:pinch:end ack failed:'))).toHaveLength(1)
    })
  })

  it('has an answer for a session nobody holds', () => {
    expect(noSessionAnswer('gone', 'r1')).toEqual({
      type: 'input:error', sessionId: 'gone', requestId: 'r1', reason: 'channel-unavailable', message: 'no active session for this device on this agent',
    })
  })
})
