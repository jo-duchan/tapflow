import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InputErrorReason } from '@tapflowio/protocol'
import type { LiftHold } from '../InputChannel'
import { noSessionAnswer, SessionInput, type KeyPress } from '../SessionInput'
import type { Gesture } from '../TouchRecorder'

// What each input writes to the channel and how it is answered. `IOSAgent.test.ts` holds the same through the relay, and
// `IOSAgent.typing.test.ts` and `IOSAgent.clipboard.test.ts` the chords that go through this session's channel.

const tick = () => new Promise((r) => setTimeout(r, 0))

function setup() {
  const world = { ready: 'ready' as 'ready' | 'starting' | 'unavailable', owns: true, up: true, time: 100, app: 'com.app' as string | null, whenReady: Promise.resolve(true), hide: async () => {} }
  const did: string[] = []
  const answers: string[] = []
  const holds: Array<LiftHold | undefined> = []
  const lift = { now: async () => true }
  const gestures: Gesture[] = []
  let made = 0
  const channel = (id: string) => {
    const name = `${id}#${++made}`
    const write = (what: string) => { did.push(`${name} ${what}`); return world.ready === 'ready' }
    return {
      start: () => { did.push(`${name} start`) }, stop: () => { did.push(`${name} stop`) },
      inputState: () => world.ready, whenReady: () => world.whenReady, ownsGesture: () => world.owns,
      touchStart: (x: number, y: number) => { world.time += 1; return write(`down ${x},${y}`) }, touchMove: (x: number, y: number) => write(`move ${x},${y}`),
      touchEnd: () => write('up'), touchCancel: () => write('cancel'),
      touchEndAfterMinContact: async (hold?: LiftHold) => { holds.push(hold); const sent = await lift.now(); did.push(`${name} up`); return sent && world.ready === 'ready' },
      pinchStart: (...p: number[]) => write(`pinch ${p}`), pinchMove: (...p: number[]) => write(`pinch to ${p}`), pinchEnd: () => write('pinch up') && world.owns,
      sendKey: (u: number, m?: number) => write(`key ${u}+${m}`),
      pressButton: (p: number, u: number) => write(`press ${p}/${u}`), pressButtonDown: (p: number, u: number) => write(`press down ${p}/${u}`),
      pressButtonUp: (p: number, u: number) => write(`press up ${p}/${u}`), pressLegacyButton: (c: number) => write(`legacy ${c}`),
    }
  }
  const session = { deviceId: 'a', sessionId: 's-a', boots: { booted: true }, frame: { chrome: { buttons: [{ name: 'volume-up', usagePage: 12, usage: 233 }, { name: 'odd', usagePage: 0, usage: 5 }] } as never } }
  const asked: string[] = []
  const input = new SessionInput(session, {
    simctl: { hideSoftwareKeyboard: async () => { did.push('hide'); await world.hide() }, showSoftwareKeyboard: async () => { did.push('show') } },
    app: { current: () => world.app as never },
    appObserver: { awaitSwitch: async (...a) => { did.push(`switch ${a.slice(0, 3)}`); return 'expired' as never } },
    touches: {
      noteDown: (id, x, y, down) => { gestures.push({ x, y, down }); did.push(`noted ${id} ${x},${y} @${down}`) },
      lastGesture: () => gestures.at(-1), record: (s, id, requestId) => { did.push(`record ${s} ${id} ${requestId}`) },
    },
    openChannel: channel,
    isBooted: async (id) => { asked.push(id); return world.up },
    clock: () => world.time,
    readyWaitMs: 40,
    send: (m) => { answers.push(m.type === 'keyboard:toggled' ? `toggled ${m.sessionId} ${m.payload.visible}` : `${m.sessionId} ${m.requestId} ${m.type === 'input:done' ? 'done' : m.reason}`) },
  })
  return { input, world, session, did, answers, holds, lift, gestures, asked, taken: () => did.splice(0) }
}

afterEach(() => { vi.restoreAllMocks() })

describe('SessionInput', () => {
  it('opens its channel once, stops the old one at a restart, and has none after a stop', () => {
    const s = setup()
    s.input.ensure()
    s.input.ensure()
    s.input.restart()
    s.input.stop()
    expect(s.did).toEqual(['a#1 start', 'a#1 stop', 'a#2 start', 'a#2 stop'])
    expect(s.input.touchHelper).toBeNull()
  })

  it('notes a touch by the time before its down was written, and its lift by the time after', async () => {
    const s = setup()
    s.input.touchStart({ x: 1, y: 2 })
    expect(s.taken()).toEqual(['a#1 start', 'a#1 down 1,2', 'noted a 1,2 @100'])
    s.world.time = 150
    let up!: (sent: boolean) => void
    s.lift.now = () => new Promise((r) => { up = r })
    s.input.touchEnd('r1')
    expect(s.taken()).toEqual(['record s-a a r1'])
    s.world.time = 180
    up(true)
    await tick()
    expect(s.gestures).toEqual([{ x: 1, y: 2, down: 100, up: 180 }])
    expect(s.answers).toEqual(['s-a r1 done'])
  })

  it('holds a tap for the switch under it, and not a drag or with no app known', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const s = setup()
    s.input.touchStart({ x: 1, y: 2 })
    s.input.touchEnd('tap')
    s.input.touchStart({ x: 1, y: 2 })
    s.input.touchMove({ x: 3, y: 4 })
    s.input.touchEnd('drag')
    s.world.app = null
    s.input.touchStart({ x: 1, y: 2 })
    s.input.touchEnd('no app')
    expect(s.holds.map(Boolean)).toEqual([true, false, false])
    s.did.length = 0
    await s.holds[0]!(() => true)
    expect(s.did).toContain('switch a,com.app,100')
    expect(warn.mock.calls.flat().join(' ')).toContain('did not take hold of the switch')
  })

  it('writes nothing for a move or an end with no channel, and says it is gone', async () => {
    const s = setup()
    s.input.touchMove({ x: 1, y: 1 })
    s.input.pinchMove({ f0: { x: 1, y: 1 }, f1: { x: 2, y: 2 } })
    s.input.touchEnd('t')
    s.input.pinchEnd('p')
    await tick()
    expect(s.did).toEqual([])
    expect(s.answers.sort()).toEqual(['s-a p channel-unavailable', 's-a t channel-unavailable'])
  })

  // The channel the state holds when the lift is written, not the one the touch began on.
  it('reads why a lift was refused from the channel that is there by then', async () => {
    const s = setup()
    s.input.touchStart({ x: 1, y: 2 })
    let up!: (sent: boolean) => void
    s.lift.now = () => new Promise((r) => { up = r })
    s.input.touchEnd('r')
    s.input.stop()
    up(false)
    await tick()
    expect(s.answers).toEqual(['s-a r channel-unavailable'])
  })

  it('says an end that belongs to no gesture has none, though its channel is still starting', async () => {
    const s = setup()
    s.world.ready = 'starting'
    s.world.owns = false
    s.input.touchStart({ x: 1, y: 2 })
    s.input.touchEnd('r')
    await tick()
    expect(s.answers).toEqual(['s-a r no-gesture'])
  })

  it('pinches with two fingers, kept in the timeline of gestures', async () => {
    const s = setup()
    s.input.pinchStart({ f0: { x: 1, y: 2 }, f1: { x: 3, y: 4 } })
    s.input.pinchMove({ f0: { x: 5, y: 6 }, f1: { x: 7, y: 8 } })
    s.world.time = 170
    s.input.pinchEnd('r')
    await tick()
    expect(s.did).toEqual(['a#1 start', 'a#1 pinch 1,2,3,4', 'noted a 1,2 @100', 'a#1 pinch to 5,6,7,8', 'a#1 pinch up'])
    expect(s.gestures[0]!.up).toBe(170)
    expect(s.answers).toEqual(['s-a r done'])
  })

  it.each<[KeyPress, string | null]>([
    [{ code: 'KeyA' }, 'a#1 key 4+0'], [{ code: 'KeyA', modifiers: 8 }, 'a#1 key 4+8'], [{ code: 'ImeAction' }, 'a#1 key 40+0'],
    [{ code: 'NoSuch' }, null], [{ code: 'constructor' }, null],
  ])('presses %o', async (press, wrote) => {
    const s = setup()
    s.input.key('r', press)
    await tick()
    expect(s.did).toEqual(['a#1 start', ...(wrote ? [wrote] : [])])
    expect(s.answers).toEqual([wrote ? 's-a r done' : 's-a r unsupported'])
  })

  it('hides the software keyboard before a key, once, and presses it though hiding failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = setup()
    s.input.softKeyboardVisible = true
    s.world.hide = async () => { throw new Error('no') }
    s.input.key('r', { code: 'KeyA' })
    expect(s.answers).toEqual([])
    await tick()
    s.input.key('r2', { code: 'KeyA' })
    await tick()
    expect(s.did).toEqual(['a#1 start', 'hide', 'a#1 key 4+0', 'a#1 key 4+0'])
    expect(s.answers).toEqual(['s-a r done', 's-a r2 done'])
  })

  it.each([
    ['volume-up', 'down', 'a#1 press down 12/233'], ['volume-up', 'up', 'a#1 press up 12/233'], ['volume-up', undefined, 'a#1 press 12/233'],
    ['home', 'down', null], ['home', 'up', 'a#1 legacy 0'], ['home', undefined, 'a#1 legacy 0'], ['no-such', 'down', null], ['odd', 'down', null],
  ] as const)('button %s %s', async (name, phase, wrote) => {
    const s = setup()
    s.input.button('r', { name, phase })
    await tick()
    expect(s.did).toEqual(['a#1 start', ...(wrote ? [wrote] : [])])
    expect(s.answers).toEqual(['s-a r done'])
    s.world.ready = 'starting'
    s.input.button('r2', { name, phase })
    await tick()
    expect(s.answers.at(-1)).toBe('s-a r2 channel-starting')
  })

  it.each<[boolean, boolean, string, string[]]>([[true, false, 'done', []], [false, true, 'done', ['a']], [false, false, 'not-booted', ['a']]])(
    'a device marked up %s and up %s is answered %s', async (marked, up, answer, asked) => {
      const s = setup()
      s.session.boots.booted = marked
      s.world.up = up
      s.input.key('r', { code: 'KeyA' })
      await tick()
      expect(s.answers).toEqual([`s-a r ${answer}`])
      expect(s.asked).toEqual(asked)
      expect(s.session.boots.booted).toBe(marked || up)
    })

  it('shows and hides the software keyboard by turns, saying which once it took', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = setup()
    s.input.toggleKeyboard()
    expect(s.answers).toEqual([])
    await tick()
    s.world.hide = async () => { throw new Error('no') }
    s.input.toggleKeyboard()
    await tick()
    expect(s.input.softKeyboardVisible).toBe(true)
    s.world.hide = async () => {}
    s.input.toggleKeyboard()
    await tick()
    expect(s.did).toEqual(['show', 'hide', 'hide'])
    expect(s.answers).toEqual(['toggled s-a true', 'toggled s-a false'])
  })

  it('waits for the channel to be ready, and warns only of one that is slow', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const s = setup()
    await s.input.awaitReady()
    s.input.ensure()
    await s.input.awaitReady()
    s.world.whenReady = Promise.resolve(false)
    await s.input.awaitReady()
    expect(warn).not.toHaveBeenCalled()
    s.world.whenReady = new Promise(() => {})
    await s.input.awaitReady()
    expect(warn.mock.calls.flat().join(' ')).toContain('touch input not ready within 40ms')
  })

  it('answers for a session it does not have', () => {
    expect(noSessionAnswer('gone', 'r')).toEqual({ type: 'input:error', sessionId: 'gone', requestId: 'r', message: 'input channel not ready', reason: 'channel-unavailable' satisfies InputErrorReason })
  })
})
