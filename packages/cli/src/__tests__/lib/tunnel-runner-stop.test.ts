import { describe, it, expect, vi, afterEach } from 'vitest'
import { stopTunnelBeforeExit } from '../../lib/tunnel-runner.js'
import type { TunnelPlugin } from '../../lib/tunnel.js'

function tunnelWith(stop: () => Promise<void>): TunnelPlugin {
  return { name: 'fake', setupServer: vi.fn(), start: vi.fn(), stop }
}

describe('stopTunnelBeforeExit', () => {
  afterEach(() => { vi.useRealTimers() })

  it('resolves only after stop() has settled', async () => {
    let finishStop!: () => void
    const stop = vi.fn(() => new Promise<void>((resolve) => { finishStop = resolve }))
    let done = false
    const waiting = stopTunnelBeforeExit(tunnelWith(stop)).then(() => { done = true })
    await Promise.resolve()
    expect(stop).toHaveBeenCalledOnce()
    expect(done).toBe(false)
    finishStop()
    await waiting
    expect(done).toBe(true)
  })

  it('gives up on a stop() that hangs once the timeout passes', async () => {
    vi.useFakeTimers()
    const stop = vi.fn(() => new Promise<void>(() => {}))
    let done = false
    const waiting = stopTunnelBeforeExit(tunnelWith(stop), 5000).then(() => { done = true })
    await vi.advanceTimersByTimeAsync(4999)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await waiting
    expect(done).toBe(true)
  })

  it('swallows a stop() that rejects', async () => {
    await expect(stopTunnelBeforeExit(tunnelWith(() => Promise.reject(new Error('ssh exited with code 255'))))).resolves.toBeUndefined()
  })

  it('does nothing without a tunnel', async () => {
    await expect(stopTunnelBeforeExit(null)).resolves.toBeUndefined()
    await expect(stopTunnelBeforeExit(undefined)).resolves.toBeUndefined()
  })
})
