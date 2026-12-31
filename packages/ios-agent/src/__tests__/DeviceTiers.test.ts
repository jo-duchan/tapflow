import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Device } from '@tapflowio/agent-core'
import type { ServiceTier } from '@tapflowio/protocol'
import { DeviceTiers, leanSupported } from '../DeviceTiers'
import { labelsFor } from '../serviceTiers'

// What a tier decision is, over a store that remembers. `IOSAgent.test.ts` holds where a boot and a shutdown make each one,
// and `LeanStore.test.ts` what the store writes.

const STOCK: ServiceTier = { name: 'stock', keep: [] }
const LEAN: ServiceTier = { name: 'lean', keep: [] }
const SLIM: ServiceTier = { name: 'slim', keep: ['push'] }
const device = (over: Partial<Device> = {}): Device => ({ id: 'dev-1', name: 'iPhone 17 Pro', platform: 'ios', status: 'shutdown', osVersion: 'iOS 26.5', ...over })

function setup(lean = true, on: Record<string, ServiceTier> = {}) {
  const tiers = new Map(Object.entries(on))
  const store = {
    applied: vi.fn(() => [...tiers.keys()]),
    currentTier: vi.fn((udid: string) => tiers.get(udid) ?? STOCK),
    revert: vi.fn((udid: string) => tiers.delete(udid)),
    setTier: vi.fn((udid: string, tier: ServiceTier, _labels: readonly string[]) => { tiers.set(udid, tier) }),
  }
  return { store, tiers: new DeviceTiers(lean, store) }
}

describe('DeviceTiers', () => {
  let info: ReturnType<typeof vi.spyOn>
  let warn: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    info = vi.spyOn(console, 'log').mockImplementation(() => {})
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => { info.mockRestore(); warn.mockRestore() })
  const said = () => info.mock.calls.flat().join(' ')
  const warned = () => warn.mock.calls.flat().join(' ')

  it('supports iOS from 18.5 on, and nothing else', () => {
    const supported = ['iOS 18.5', 'iOS 18.10', 'iOS 19.0', 'iOS 27.0']
    const not = ['iOS 18.4', 'iOS 17.9', 'tvOS 26.0', 'watchOS 26.0', 'iOS', undefined]
    expect(supported.filter((v) => !leanSupported(v))).toEqual([])
    expect(not.filter((v) => leanSupported(v))).toEqual([])
  })

  it('reports what the device is on, and says when its runtime can take none', () => {
    const { tiers } = setup(true, { 'dev-1': SLIM })
    expect(tiers.reported(device())).toEqual(SLIM)
    expect(tiers.reported(device({ id: 'dev-2' }))).toEqual(STOCK)
    expect(tiers.reported(device({ osVersion: 'iOS 18.4' }))).toBe('unsupported')
  })

  it.each([
    ['a running device on another tier', {}, SLIM, true],
    ['the same tier with other services kept', {}, { name: 'lean', keep: ['push'] } as ServiceTier, true],
    ['one already on it', {}, LEAN, false],
    ['no tier asked for', {}, undefined, false],
    ['one that is off', { status: 'shutdown' }, SLIM, false],
    ['a runtime that takes none', { osVersion: 'iOS 18.4' }, SLIM, false],
  ] as Array<[string, Partial<Device>, ServiceTier | undefined, boolean]>)('restart: %s', (_what, over, asked, expected) => {
    const { tiers } = setup(true, { 'dev-1': LEAN })
    expect(tiers.needsRestart(device({ status: 'booted', ...over }), asked)).toBe(expected)
  })

  it.each([
    ['the tier asked for', true, SLIM, SLIM],
    ['Lean mode without one', true, undefined, LEAN],
    ['stock without one and Lean mode off', false, undefined, STOCK],
  ] as Array<[string, boolean, ServiceTier | undefined, ServiceTier]>)('prepares a device for %s', (_what, lean, asked, tier) => {
    const { store, tiers } = setup(lean)
    tiers.prepare(device(), asked)
    expect(store.setTier).toHaveBeenCalledExactlyOnceWith('dev-1', tier, labelsFor(tier))
  })

  it('leaves a runtime that takes none, and says so only when something was wanted', () => {
    const { store, tiers } = setup(false)
    tiers.prepare(device({ osVersion: 'iOS 18.4' }), undefined)
    expect(said()).toBe('')
    tiers.prepare(device({ osVersion: undefined }), SLIM)
    expect(said()).toContain('slim not applied to iPhone 17 Pro (unknown runtime)')
    expect(store.setTier).not.toHaveBeenCalled()
  })

  it('notes a device left running off the default tier, and only that one', () => {
    const { tiers } = setup(true, { 'dev-1': LEAN })
    tiers.noteLeftRunning(device({ status: 'booted' }))
    tiers.noteLeftRunning(device({ id: 'dev-2', osVersion: 'iOS 18.4' }))
    expect(said()).toBe('')
    tiers.noteLeftRunning(device({ id: 'dev-2', name: 'iPad' }))
    expect(said()).toContain('iPad is already running, so lean applies from its next boot')
  })

  it('goes on when the store cannot be written, put back or listed', () => {
    const { store, tiers } = setup(true, { 'dev-1': LEAN })
    const fail = () => { throw new Error('EACCES') }
    store.setTier.mockImplementation(fail)
    store.revert.mockImplementation(fail)
    tiers.prepare(device(), SLIM)
    expect(warned()).toContain('could not set iPhone 17 Pro to slim, booting it as it is: EACCES')
    tiers.revert('dev-1')
    expect(warned()).toContain('could not restore dev-1: EACCES')
    store.applied.mockImplementation(fail)
    tiers.revertLeftover([device()])
    expect(store.revert).toHaveBeenCalledTimes(1)
  })

  it('puts back every device an earlier run left that is off, and no other', () => {
    const { store, tiers } = setup(false, { off: LEAN, 'off-2': SLIM, up: LEAN, starting: LEAN, gone: LEAN })
    store.revert.mockImplementationOnce(() => { throw new Error('unreadable') })
    tiers.revertLeftover([
      device({ id: 'off' }), device({ id: 'off-2' }), device({ id: 'never' }),
      device({ id: 'up', status: 'booted' }), device({ id: 'starting', status: 'unknown' }),
    ])
    expect(store.revert.mock.calls).toEqual([['off'], ['off-2']])
  })
})
