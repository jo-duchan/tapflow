import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const probe = vi.hoisted(() => ({ asked: [] as number[], taken: new Set<number>(), wait: undefined as Promise<void> | undefined, fail: false }))
vi.mock('../emulator/discovery', async (original) => ({
  ...await original<typeof import('../emulator/discovery')>(),
  isTcpPortFree: async (port: number) => { probe.asked.push(port); await probe.wait; if (probe.fail) throw new Error('no sockets'); return !probe.taken.has(port) },
}))

import { GrpcPorts } from '../emulator/GrpcPorts'

// Which port the next emulator is launched with.

describe('GrpcPorts', () => {
  beforeEach(() => { Object.assign(probe, { asked: [], taken: new Set(), wait: undefined, fail: false }); vi.stubEnv('TAPFLOW_ANDROID_GRPC_PORT', undefined) })
  afterEach(() => { vi.unstubAllEnvs() })

  it('is the first even port from 8554 that nothing holds, or from where the operator says', async () => {
    probe.taken = new Set([8554, 8556])
    expect(await new GrpcPorts().reserve()).toBe(8558)
    vi.stubEnv('TAPFLOW_ANDROID_GRPC_PORT', '9000')
    expect(await new GrpcPorts().reserve()).toBe(9000)
  })

  it('is never given to two emulators, even ones looked for at once, until it is released', async () => {
    const ports = new GrpcPorts()
    let answer!: () => void
    probe.wait = new Promise((resolve) => { answer = resolve })
    const both = Promise.all([ports.reserve(), ports.reserve()])
    answer()
    expect(await both).toEqual([8554, 8556])
    expect(await ports.reserve()).toBe(8558)
    ports.release(8556)
    expect(await ports.reserve()).toBe(8556)
  })

  it('found taken, or not looked at for an error, can be had later', async () => {
    const ports = new GrpcPorts()
    probe.taken = new Set([8554])
    expect(await ports.reserve()).toBe(8556)
    probe.fail = true
    await expect(ports.reserve()).rejects.toThrow('no sockets')
    Object.assign(probe, { fail: false, taken: new Set() })
    expect([await ports.reserve(), await ports.reserve()]).toEqual([8554, 8558])
  })

  it('is looked for a hundred times, and then there is none', async () => {
    probe.taken = new Set(Array.from({ length: 200 }, (_, i) => 8554 + i))
    await expect(new GrpcPorts().reserve()).rejects.toThrow('No free gRPC port available for the emulator')
    expect([probe.asked.length, probe.asked.at(-1)]).toEqual([100, 8752])
  })
})
