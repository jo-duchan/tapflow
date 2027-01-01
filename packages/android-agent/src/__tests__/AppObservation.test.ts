import { beforeEach, describe, expect, it, vi } from 'vitest'

// Which device has a touch watch and what the watch is given. The watch is made up: `TouchWatch.test.ts` holds what it does.

type Made = { deps: TouchWatchDeps; serial: string; app: () => string | undefined; stop: ReturnType<typeof vi.fn> }
const made = vi.hoisted(() => [] as Made[])
vi.mock('../TouchWatch', () => ({
  TouchWatch: vi.fn(function (deps: TouchWatchDeps, serial: string, app: () => string | undefined) {
    const it = { deps, serial, app, stop: vi.fn() }
    made.push(it)
    return it
  }),
}))

import { AppObservation, type AppObservationDeps } from '../AppObservation'
import type { TouchWatchDeps } from '../TouchWatch'

function setup() {
  const world = { serials: { d1: 'emulator-5554', d2: 'emulator-5556' } as Record<string, string | undefined>, landings: true, missed: true, app: 'com.a' }
  const adb = {
    getSerial: (id: string) => world.serials[id],
    hitTest: vi.fn(async () => ({ answer: 'hit', writtenAt: 1 })), framestats: vi.fn(async () => 'frames'), pingFocusedServer: vi.fn(async () => {}),
    holdConnection: vi.fn(async () => {}), homePackage: vi.fn(async () => 'com.home'),
  }
  const send = vi.fn()
  const observation = new AppObservation({
    adb, send, app: { current: (id) => `${world.app} on ${id}` }, relayTakes: () => ({ landings: world.landings, missed: world.missed }),
  } satisfies AppObservationDeps)
  return { world, adb, send, observation }
}

describe('AppObservation', () => {
  beforeEach(() => { made.length = 0 })

  it('a boot that is observed starts a watch of the device, and always a new one', () => {
    const { observation } = setup()
    observation.boot('d1', true)
    expect(observation.watchOf('d1')).toBe(made[0])
    expect(made[0]!.serial).toBe('emulator-5554')
    observation.boot('d1', true)
    expect(made[0]!.stop).toHaveBeenCalledTimes(1)
    expect(observation.watchOf('d1')).toBe(made[1])
  })

  it('a boot that is not observed ends the watch', () => {
    const { observation } = setup()
    observation.boot('d1', true)
    observation.boot('d1', false)
    expect(made[0]!.stop).toHaveBeenCalledTimes(1)
    expect(observation.watchOf('d1')).toBeUndefined()
    expect(made).toHaveLength(1)
  })

  it('arming keeps the watch already there, and disarming ends it', () => {
    const { observation } = setup()
    observation.arm('d1', true)
    observation.arm('d1', true)
    expect(made).toHaveLength(1)
    expect(made[0]!.stop).not.toHaveBeenCalled()
    observation.arm('d1', false)
    expect(made[0]!.stop).toHaveBeenCalledTimes(1)
    expect(observation.watchOf('d1')).toBeUndefined()
    observation.arm('d1', true)
    expect(observation.watchOf('d1')).toBe(made[1])
  })

  it('stopping ends that device\'s watch once, and no other\'s', () => {
    const { observation } = setup()
    observation.arm('d1', true)
    observation.arm('d2', true)
    observation.stop('d1')
    observation.stop('d1')
    expect(made.map((m) => m.stop.mock.calls.length)).toEqual([1, 0])
    expect(observation.watchOf('d2')).toBe(made[1])
  })

  it('a device adb does not know gets no watch, and a boot still ends the one before', () => {
    const { world, observation } = setup()
    observation.arm('d1', true)
    world.serials.d1 = undefined
    observation.boot('d1', true)
    expect(made[0]!.stop).toHaveBeenCalledTimes(1)
    observation.arm('d1', true)
    expect(made).toHaveLength(1)
    expect(observation.watchOf('d1')).toBeUndefined()
  })

  it('gives the watch the device\'s own reads, the app under test as it is now, and the relay to tell', async () => {
    const { world, adb, send, observation } = setup()
    observation.arm('d1', true)
    const { deps, app } = made[0]!
    expect(await deps.hit('s', 0.1, 0.2)).toEqual({ answer: 'hit', writtenAt: 1 })
    expect(adb.hitTest).toHaveBeenCalledWith('s', 0.1, 0.2)
    expect(await deps.framestats('s', 'com.a')).toBe('frames')
    expect(adb.framestats).toHaveBeenCalledWith('s', 'com.a')
    await deps.ping('s')
    expect(adb.pingFocusedServer).toHaveBeenCalledWith('s')
    await deps.hold('s', true)
    expect(adb.holdConnection).toHaveBeenCalledWith('s', true)
    expect(await deps.landings!.home('s')).toBe('com.home')
    expect(adb.homePackage).toHaveBeenCalledWith('s')
    expect(app()).toBe('com.a on d1')
    world.app = 'com.b'
    expect(app()).toBe('com.b on d1')
    deps.send('touched' as never)
    deps.landings!.send('landed' as never)
    deps.missed!('missed' as never)
    expect(send.mock.calls.flat()).toEqual(['touched', 'landed', 'missed'])
  })

  it.each([[true, false], [false, true], [false, false]])('tells a relay that takes landings: %s and missed: %s only those', (landings, missed) => {
    const { world, observation } = setup()
    Object.assign(world, { landings, missed })
    observation.arm('d1', true)
    expect(['landings' in made[0]!.deps, 'missed' in made[0]!.deps]).toEqual([landings, missed])
  })
})
