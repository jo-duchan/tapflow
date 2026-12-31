import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Device } from '@tapflowio/agent-core'
import type { FormFactor } from '@tapflowio/protocol'
import { OfferedDevices } from '../OfferedDevices'

// What the list says and what is remembered from one to the next. `IOSAgent.deviceList.test.ts` holds that the register
// and the re-read both use it, against a relay.

const device = (id: string, typeId?: string, over: Partial<Device> = {}): Device =>
  ({ id, name: `${id} name`, platform: 'ios', status: 'shutdown', osVersion: 'iOS 27.1', typeId, ...over })
const PHONE = device('phone', 't-phone')
const PAD = device('pad', 't-pad', { status: 'booted' })
const DUO = device('duo', 't-duo')
const WATCH = device('watch', 't-watch')

function setup(filter?: string) {
  const simctl = {
    formFactorsByType: vi.fn(async () => new Map<string, FormFactor>([['t-phone', 'phone'], ['t-pad', 'tablet'], ['t-duo', 'phone']])),
    integratedPanelCounts: vi.fn(async (types: string[]) => new Map(types.map((t) => [t, t === 't-duo' ? 2 : 1]))),
  }
  const guest = { unavailableReason: vi.fn(async (): Promise<string | null> => null) }
  const tiers = { reported: vi.fn((d: Device) => ({ name: d.id === 'pad' ? 'lean' as const : 'stock' as const, keep: [] })) }
  const offered = new OfferedDevices({ filter, simctl, guest, tiers })
  const ids = async (devices: Device[], refresh: boolean) => (await offered.offer(devices, refresh)).map((d) => d.id)
  const forms = async (devices: Device[], refresh: boolean) => (await offered.offer(devices, refresh)).map((d) => d.formFactor)
  return { simctl, guest, offered, ids, forms }
}

describe('OfferedDevices', () => {
  let warn: ReturnType<typeof vi.spyOn>
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}) })
  afterEach(() => { warn.mockRestore() })
  const warned = () => warn.mock.calls.map((c: unknown[]) => c.join(' '))

  it('says what each device is, and that one with two panels folds', async () => {
    const { offered } = setup()
    expect(await offered.offer([PAD, DUO], true)).toEqual([
      { id: 'pad', name: 'pad name', platform: 'ios', status: 'booted', osVersion: 'iOS 27.1', formFactor: 'tablet', serviceTier: { name: 'lean', keep: [] } },
      { id: 'duo', name: 'duo name', platform: 'ios', status: 'shutdown', osVersion: 'iOS 27.1', formFactor: 'foldable', serviceTier: { name: 'stock', keep: [] } },
    ])
    expect([offered.isMultiPanel('duo'), offered.isMultiPanel('pad'), offered.isMultiPanel('never')]).toEqual([true, false, false])
    expect([offered.typeOf('duo'), offered.typeOf('never')]).toEqual(['t-duo', undefined])
  })

  it('keeps to the filter, by name or by id, and still knows the others', async () => {
    for (const filter of ['phone', 'phone name']) {
      const { offered, ids } = setup(filter)
      expect(await ids([PHONE, PAD, DUO], true)).toEqual(['phone'])
      expect(offered.isMultiPanel('duo')).toBe(true)
      expect(offered.typeOf('pad')).toBe('t-pad')
    }
  })

  it('does not ask what drives a device with two panels unless one is offered', async () => {
    const { guest, ids } = setup('phone')
    await ids([PHONE, DUO], true)
    expect(guest.unavailableReason).not.toHaveBeenCalled()
  })

  it.each([
    ['says why', async () => 'needs Xcode 27'],
    ['cannot say', async () => { throw new Error('needs Xcode 27') }],
  ])('leaves out a device with two panels when what drives it %s, and says so once for each', async (_what, answer) => {
    const { guest, offered, ids } = setup()
    guest.unavailableReason.mockImplementation(answer)
    const second = device('duo-2', 't-duo')
    expect(await ids([PHONE, DUO], true)).toEqual(['phone'])
    expect(await ids([PHONE, DUO], false)).toEqual(['phone'])
    expect(await ids([PHONE, DUO, second], false)).toEqual(['phone'])
    expect(warned()).toEqual([
      expect.stringMatching(/not offering duo name: .*needs Xcode 27/), expect.stringMatching(/not offering duo-2 name: .*needs Xcode 27/),
    ])
    expect(offered.isMultiPanel('duo')).toBe(true)
    guest.unavailableReason.mockResolvedValue(null)
    expect(await ids([PHONE, DUO], false)).toEqual(['phone', 'duo'])
  })

  it('asks a re-read only about types no lookup has answered for, whatever the answer was', async () => {
    const { simctl, ids } = setup()
    await ids([PHONE, WATCH], true)
    await ids([PHONE, WATCH], false)
    expect([simctl.formFactorsByType.mock.calls.length, simctl.integratedPanelCounts.mock.calls]).toEqual([1, [[['t-phone', 't-watch']]]])
    await ids([PHONE, WATCH, device('tv', 't-tv')], false)
    await ids([PHONE, WATCH, device('tv', 't-tv')], false)
    expect([simctl.formFactorsByType.mock.calls.length, simctl.integratedPanelCounts.mock.calls[1]]).toEqual([2, [['t-tv']]])
    // A connect asks about all of them again, each type once.
    await ids([PHONE, device('phone-2', 't-phone')], true)
    expect([simctl.formFactorsByType.mock.calls.length, simctl.integratedPanelCounts.mock.calls[2]]).toEqual([3, [['t-phone']]])
  })

  it('knows a device a re-read is the first to hold, without asking again what the lookup already answered', async () => {
    const { simctl, offered, forms } = setup()
    await forms([PHONE], true)
    expect(await forms([PHONE, PAD, DUO], false)).toEqual(['phone', 'tablet', 'foldable'])
    expect(simctl.formFactorsByType).toHaveBeenCalledOnce()
    expect([offered.typeOf('pad'), offered.typeOf('duo'), offered.isMultiPanel('duo')]).toEqual(['t-pad', 't-duo', true])
  })

  it('asks nothing for devices with no type', async () => {
    const { simctl, forms } = setup()
    expect(await forms([device('bare')], false)).toEqual([undefined])
    expect([simctl.formFactorsByType.mock.calls.length, simctl.integratedPanelCounts.mock.calls.length]).toEqual([0, 0])
  })

  it('keeps what it knew when a lookup fails, and says so', async () => {
    const { simctl, offered, forms } = setup()
    await forms([PHONE, DUO], true)
    simctl.formFactorsByType.mockRejectedValueOnce(new Error('service slow'))
    simctl.integratedPanelCounts.mockImplementationOnce(() => { throw new Error('no such method') })
    expect(await forms([PHONE, DUO], true)).toEqual(['phone', 'foldable'])
    expect(offered.isMultiPanel('duo')).toBe(true)
    expect(warned()).toEqual([expect.stringContaining('last known form factors: service slow'), expect.stringContaining('keeping the last answer: no such method')])
  })

  it('asks again about a type whose lookup failed', async () => {
    const { simctl, forms } = setup()
    simctl.formFactorsByType.mockRejectedValueOnce(new Error('service slow'))
    simctl.integratedPanelCounts.mockRejectedValueOnce(new Error('service slow'))
    expect(await forms([PAD, DUO], true)).toEqual([undefined, undefined])
    expect(await forms([PAD, DUO], false)).toEqual(['tablet', 'foldable'])
  })

  it('forgets a device that is gone at a connect, and not at a re-read', async () => {
    const { offered, ids } = setup()
    const known = () => [offered.isMultiPanel('duo'), offered.typeOf('duo')]
    await ids([PHONE, DUO], true)
    await ids([PHONE], false)
    expect(known()).toEqual([true, 't-duo'])
    await ids([PHONE], true)
    expect(known()).toEqual([false, undefined])
  })
})
