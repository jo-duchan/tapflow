import { afterEach, describe, expect, it, vi } from 'vitest'
import { createKeyedSerialQueue } from '@tapflowio/agent-core'
import { SimulatorKeyboards } from '../SimulatorKeyboards'

// What a keyboard change waits for and how it is answered. `IOSAgent.test.ts` holds it through the relay, around a boot
// and a run reset.

const tick = () => new Promise((r) => setTimeout(r, 0))

function setup() {
  const did: string[] = []
  const sent: unknown[] = []
  const world = { up: 'a' as string | undefined, synced: async () => {}, chosen: async () => true, putBack: async () => {} }
  const replayPrep = createKeyedSerialQueue()
  const keyboards = new SimulatorKeyboards({
    simctl: {
      syncKeyboardsFromLanguages: async (id) => { did.push(`sync ${id}`); await world.synced() },
      setKeyboardLanguage: async (id, keyboard) => { did.push(`set ${id} ${keyboard}`); return world.chosen() },
      resetKeyboardLanguage: async (id) => { did.push(`reset ${id}`); await world.putBack() },
    },
    deviceFor: async () => world.up,
    replayPrep,
    send: (m) => { sent.push(m) },
  })
  const set = (keyboard?: string) => keyboards.set({ sessionId: 's', requestId: 'r', keyboard })
  return { keyboards, world, did, sent, replayPrep, set }
}

/** A sync that ends when told. */
function held() {
  let done!: () => void
  const wait = new Promise<void>((r) => { done = r })
  return { wait: () => wait, done }
}

const failed = (message: string) => [{ type: 'device:keyboard-set-error', reason: 'failed', message, sessionId: 's', requestId: 'r' }]
const A = { deviceId: 'a', sessionId: 's' }

afterEach(() => { vi.restoreAllMocks() })

describe('SimulatorKeyboards', () => {
  it('chooses a keyboard after the sync of the boot, and answers once it is chosen', async () => {
    const s = setup()
    const sync = held()
    s.world.synced = sync.wait
    s.keyboards.afterBoot(A)
    const set = s.set('ko')
    await tick()
    expect(s.did).toEqual(['sync a'])
    expect(s.sent).toEqual([])
    sync.done()
    await set
    expect(s.did).toEqual(['sync a', 'set a ko'])
    expect(s.sent).toEqual([{ type: 'device:keyboard-set-done', sessionId: 's', requestId: 'r' }])
  })

  it('goes behind a run reset already on the device', async () => {
    const s = setup()
    const reset = held()
    const running = s.replayPrep('a', reset.wait)
    const set = s.set('ko')
    await tick()
    expect(s.did).toEqual([])
    reset.done()
    await Promise.all([running, set])
    expect(s.did).toEqual(['set a ko'])
  })

  it('says what kept a keyboard from being chosen, without the command that failed', async () => {
    const s = setup()
    s.world.chosen = async () => false
    await s.set('xx')
    await s.set()
    s.world.chosen = async () => { throw new Error('Command failed: xcrun simctl spawn UDID defaults\nno domain') }
    await s.set('ko')
    s.world.up = undefined
    await s.set('ko')
    expect(s.sent.slice(0, 2)).toEqual([...failed('The device has no keyboard xx'), ...failed('The device lists no keyboard')])
    expect((s.sent[2] as { message: string }).message).not.toContain('UDID')
    expect(s.sent[3]).toEqual(failed('No booted device')[0])
    expect(s.did).toEqual(['set a xx', 'set a undefined', 'set a ko'])
  })

  it('puts the first language back at once on a device that is up, once its keyboards are synced', async () => {
    const s = setup()
    const sync = held()
    s.world.synced = sync.wait
    s.keyboards.afterBoot(A)
    s.keyboards.reset('s', { deviceId: 'a', boots: { booted: true } })
    await tick()
    expect(s.did).toEqual(['sync a'])
    sync.done()
    await tick()
    expect(s.did).toEqual(['sync a', 'reset a'])
  })

  it('keeps a reset asked before the boot for the boot of that session, and does it once', async () => {
    const s = setup()
    s.keyboards.reset('s', { deviceId: 'a', boots: { booted: false } })
    s.keyboards.reset('unknown', undefined)
    await tick()
    expect(s.did).toEqual([])
    s.keyboards.afterBoot({ deviceId: 'b', sessionId: 'other' })
    s.keyboards.afterBoot(A)
    await tick()
    expect(s.did).toEqual(['sync b', 'sync a', 'reset a'])
    s.keyboards.afterBoot(A)
    await tick()
    expect(s.did.slice(3)).toEqual(['sync a'])
  })

  it('goes on though a sync or a reset failed, and does not wait for the sync of a boot that is over', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = setup()
    s.world.synced = async () => { throw new Error('no') }
    s.world.putBack = async () => { throw new Error('no') }
    s.keyboards.afterBoot(A)
    s.keyboards.reset('s', { deviceId: 'a', boots: { booted: true } })
    await tick()
    expect(s.did).toEqual(['sync a', 'reset a'])
    expect(error).toHaveBeenCalledTimes(2)
    s.world.synced = () => new Promise(() => {})
    s.keyboards.afterBoot(A)
    s.keyboards.forget('a')
    await s.set('ko')
    expect(s.did.at(-1)).toBe('set a ko')
  })
})
