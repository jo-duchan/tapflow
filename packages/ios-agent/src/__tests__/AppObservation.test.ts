import { describe, expect, it, vi } from 'vitest'
import type { Device } from '@tapflowio/agent-core'
import { AppObservation } from '../AppObservation'

// What a boot and an arm turn on, in which order, and what is put back at a start. `IOSAgent.test.ts` holds the same on a
// device, driven by the relay's messages.

function setup() {
  const calls: string[] = []
  const failing = new Set<string>()
  let after = (_call: string) => {}
  const did = async (call: string) => { calls.push(call); after(call); if (failing.has(call)) throw new Error('no device') }
  const changes: Array<{ on: boolean; isStale: () => boolean; apply: () => Promise<boolean> }> = []
  const observation = new AppObservation({
    simctl: { setSimulatorEnv: (udid, name, value) => did(`env ${udid} ${name}=${value}`) },
    appAccessibility: {
      boot: (udid, on) => did(`accessible boot ${udid} ${on}`),
      want: (udid, reason, on) => did(`accessible ${reason} ${udid} ${on}`),
      forget: (udid) => { calls.push(`forget ${udid}`) },
      restore: (udid) => did(`restore ${udid}`),
      markedDevices: () => ['up', 'down'],
    },
    appObserver: { stopTouches: (udid) => did(`sweep ${udid}`) },
    touches: { watch: async (udid, on, _isStale, keep) => { calls.push(`watch ${udid} ${on}${keep ? ' keep' : ''}`); return true } },
    captures: { change: (udid, on, isStale, apply) => { calls.push(`change ${udid} ${on}`); changes.push({ on, isStale, apply }) } },
  })
  return { observation, calls, failing, changes, after: (f: (call: string) => void) => { after = f } }
}
const fresh = () => false
const boot = (over: Partial<{ observed: boolean; touchObservations: boolean; automation: boolean }>) =>
  ({ observed: false, touchObservations: false, automation: false, ...over })

describe('AppObservation', () => {
  it.each([
    ['nobody', {}, false, false],
    ['a person, on a relay that keeps reports', { observed: true, touchObservations: true }, true, true],
    ['a person, on one that does not', { observed: true }, true, false],
    ['an automation client', { automation: true, touchObservations: true }, true, false],
  ])('sets a boot for %s', async (_who, over, accessible, watched) => {
    const s = setup()
    expect(await s.observation.boot('a', boot(over), fresh)).toBe(true)
    expect(s.calls).toEqual([`accessible boot a ${accessible}`, `watch a ${watched}`])
  })

  it.each([true, false])('arms (%s) in the order of the device\'s other changes, keeping the watch and the boot\'s own reason', async (on) => {
    const s = setup()
    s.observation.arm('a', on, fresh)
    expect(s.calls).toEqual([`change a ${on}`])
    expect(s.changes[0]!.isStale).toBe(fresh)
    expect(await s.changes[0]!.apply()).toBe(true)
    expect(s.calls.slice(1)).toEqual([`accessible observe a ${on}`, `watch a ${on} keep`])
  })

  it('sets nothing once stale, and watches nothing when it turns stale during the write', async () => {
    const s = setup()
    expect(await s.observation.boot('a', boot({ observed: true }), () => true)).toBe(false)
    expect(s.calls).toEqual([])
    let stale = false
    s.after(() => { stale = true })
    expect(await s.observation.boot('a', boot({ observed: true }), () => stale)).toBe(false)
    expect(s.calls).toEqual(['accessible boot a true'])
  })

  it('watches touches though app accessibility could not be set, and says which way it failed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const s = setup()
    s.failing.add('accessible boot a true').add('accessible boot a false').add('env a TAPFLOW_OBSERVE_BUNDLE=com.app')
    expect(await s.observation.boot('a', boot({ observed: true, touchObservations: true }), fresh)).toBe(true)
    expect(await s.observation.boot('a', boot({}), fresh)).toBe(true)
    await s.observation.nameApp('a', 'com.app')
    expect(s.calls).toEqual(['accessible boot a true', 'watch a true', 'accessible boot a false', 'watch a false', 'env a TAPFLOW_OBSERVE_BUNDLE=com.app'])
    const said = warn.mock.calls.flat().join(' ')
    expect(said).toContain('could not turn on app accessibility')
    expect(said).toContain('could not restore app accessibility')
    expect(said).toContain('could not name the app to observe')
    warn.mockRestore()
  })

  it('puts back what an agent that died left on, only on devices running now', async () => {
    const s = setup()
    s.observation.restoreLeftovers([{ id: 'up', status: 'booted' }, { id: 'other', status: 'booted' }, { id: 'down', status: 'shutdown' }] as Device[])
    expect(s.calls).toEqual(['sweep up', 'sweep other', 'forget up', 'restore up'])
  })
})
