import { describe, expect, it, vi } from 'vitest'
import type { Device } from '@tapflowio/agent-core'
import { OfferedDevices } from '../OfferedDevices'

const avd = (name: string, over: Partial<Device> = {}): Device => ({ id: `avd:${name}`, name, platform: 'android', status: 'shutdown', ...over })

function setup(filter?: string) {
  const formFactorOf = vi.fn((name: string) => (name === 'Ghost' ? undefined : name.includes('Tab') ? 'tablet' as const : 'phone' as const))
  const osVersionOf = vi.fn((name: string): string | undefined => (name === 'Ghost' ? undefined : 'Android 14'))
  return { formFactorOf, osVersionOf, offered: new OfferedDevices({ filter, formFactorOf, osVersionOf }) }
}

describe('OfferedDevices', () => {
  it('offers each AVD with what its config says', () => {
    const { offered } = setup()
    expect(offered.offer([avd('P8'), avd('Tab', { status: 'booted' })], true)).toEqual([
      { id: 'avd:P8', name: 'P8', platform: 'android', status: 'shutdown', osVersion: 'Android 14', formFactor: 'phone' },
      { id: 'avd:Tab', name: 'Tab', platform: 'android', status: 'booted', osVersion: 'Android 14', formFactor: 'tablet' },
    ])
  })

  it('takes a running emulator\'s own version over its config\'s', () => {
    const { offered } = setup()
    expect(offered.offer([avd('P8', { status: 'booted', osVersion: 'Android 15' })], true)[0]!.osVersion).toBe('Android 15')
    expect(offered.offer([avd('P8')], false)[0]!.osVersion).toBe('Android 14')
  })

  it.each([['P8'], ['avd:P8']])('with a filter of %s offers that device alone, and reads no other config', (filter) => {
    const { offered, formFactorOf } = setup(filter)
    expect(offered.offer([avd('P8'), avd('Tab')], true).map((d) => d.id)).toEqual(['avd:P8'])
    expect(formFactorOf.mock.calls).toEqual([['P8']])
  })

  it('reads a config once, a config with no answer included, until it is told to read again', () => {
    const { offered, formFactorOf, osVersionOf } = setup()
    const names = () => [formFactorOf, osVersionOf].map((f) => f.mock.calls.flat())
    offered.offer([avd('P8'), avd('Ghost')], true)
    offered.offer([avd('P8'), avd('Ghost'), avd('Tab')], false)
    expect(names()).toEqual([['P8', 'Ghost', 'Tab'], ['P8', 'Ghost', 'Tab']])
    osVersionOf.mockReturnValue('Android 16')
    expect(offered.offer([avd('P8')], false)[0]!.osVersion).toBe('Android 14')
    expect(offered.offer([avd('P8')], true)[0]!.osVersion).toBe('Android 16')
  })
})
