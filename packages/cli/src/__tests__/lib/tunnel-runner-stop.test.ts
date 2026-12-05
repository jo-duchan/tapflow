import { describe, it, expect, vi, afterEach } from 'vitest'
import { stopTunnelBeforeExit, tunnelExitHandlers } from '../../lib/tunnel-runner.js'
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

describe('tunnelExitHandlers', () => {
  afterEach(() => { vi.restoreAllMocks() })

  function pendingStop() {
    let finishStop!: () => void
    const stop = vi.fn(() => new Promise<void>((resolve) => { finishStop = resolve }))
    return { stop, finishStop: () => finishStop() }
  }

  it('runs cleanup, announces the stop, waits for stop() and exits with the signal code', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { stop, finishStop } = pendingStop()
    const cleanup = vi.fn()
    const handler = tunnelExitHandlers({ tunnel: () => tunnelWith(stop), cleanup })(143)
    const exiting = handler()
    await Promise.resolve()
    expect(cleanup).toHaveBeenCalledOnce()
    expect(log.mock.calls.flat().join('\n')).toContain('Stopping the tunnel…')
    expect(stop).toHaveBeenCalledOnce()
    expect(exit).not.toHaveBeenCalled()
    finishStop()
    await exiting
    expect(exit).toHaveBeenCalledExactlyOnceWith(143)
  })

  it('a second signal while the tunnel is stopping exits at once, without a second stop() or cleanup', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { stop, finishStop } = pendingStop()
    const cleanup = vi.fn()
    const exitAfterTunnelStop = tunnelExitHandlers({ tunnel: () => tunnelWith(stop), cleanup })
    const first = exitAfterTunnelStop(0)()
    await Promise.resolve()
    expect(exit).not.toHaveBeenCalled()

    await exitAfterTunnelStop(0)()
    expect(exit).toHaveBeenCalledExactlyOnceWith(0)
    expect(stop).toHaveBeenCalledOnce()
    expect(cleanup).toHaveBeenCalledOnce()

    finishStop()
    await first
  })

  it('a SIGTERM after a SIGINT exits at once with its own code', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { stop, finishStop } = pendingStop()
    const exitAfterTunnelStop = tunnelExitHandlers({ tunnel: () => tunnelWith(stop) })
    const first = exitAfterTunnelStop(0)()
    await Promise.resolve()
    await exitAfterTunnelStop(143)()
    expect(exit).toHaveBeenCalledExactlyOnceWith(143)
    finishStop()
    await first
  })

  it('without a tunnel it exits right after cleanup and prints nothing', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const cleanup = vi.fn()
    await tunnelExitHandlers({ tunnel: () => null, cleanup })(0)()
    expect(cleanup).toHaveBeenCalledOnce()
    expect(log).not.toHaveBeenCalled()
    expect(exit).toHaveBeenCalledExactlyOnceWith(0)
  })
})
