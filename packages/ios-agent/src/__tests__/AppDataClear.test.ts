import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppDataClear } from '../AppDataClear'

// When a clear runs and what refuses it. `IOSAgent.test.ts` holds it through the relay, behind a real capture change.

const tick = () => new Promise((r) => setTimeout(r, 0))

function setup(budgetMs?: number) {
  const did: string[] = []
  const sent: unknown[] = []
  const stale = () => false
  const world = { waits: false, fresh: Promise.resolve(true), clear: async () => {} }
  const dataClear = new AppDataClear({
    simctl: { clearAppData: async (id, bundleId) => { did.push(`clear ${id} ${bundleId}`); await world.clear() } },
    captures: {
      reinstallWaits: () => world.waits,
      freshRunner: (id, isStale, waitMs) => { did.push(`runner ${id} ${isStale === stale} ${waitMs}`); return world.fresh },
    },
    runnerWaitMs: 15,
    budgetMs,
    send: (m) => { sent.push(m) },
  })
  const device = { deviceId: 'a', boots: { staleAfterRestartOrQuit: () => stale } }
  return { world, did, sent, clear: (over: { device?: typeof device; bundleId?: string } = { device, bundleId: 'com.app' }) => dataClear.clear(over.device, { bundleId: over.bundleId, sessionId: 's', requestId: 'r' }), device }
}

const failed = (message: string) => [{ type: 'app:clear-state-error', sessionId: 's', requestId: 'r', message }]
const done = [{ type: 'app:clear-state-done', sessionId: 's', requestId: 'r' }]

afterEach(() => { vi.useRealTimers() })

describe('AppDataClear', () => {
  it('clears at once with no capture change to wait for, and answers when it is done', async () => {
    const s = setup()
    s.clear()
    expect(s.did).toEqual(['clear a com.app'])
    expect(s.sent).toEqual([])
    await tick()
    expect(s.sent).toEqual(done)
  })

  it.each([[new Error('refused'), 'refused'], ['odd', 'odd']])('answers %s with what went wrong', async (thrown, message) => {
    const s = setup()
    s.world.clear = async () => { throw thrown }
    s.clear()
    await tick()
    expect(s.sent).toEqual(failed(message))
  })

  it('clears nothing with no device or no app', () => {
    const s = setup()
    s.clear({ bundleId: 'com.app' })
    s.clear({ device: s.device })
    expect(s.did).toEqual([])
    expect(s.sent).toEqual([...failed('No booted device'), ...failed('bundleId missing')])
  })

  it('waits for the runner of an ended capture, and clears nothing for a device restarted meanwhile', async () => {
    const s = setup()
    s.world.waits = true
    s.clear()
    expect(s.did).toEqual(['runner a true 15'])
    await tick()
    expect(s.did).toEqual(['runner a true 15', 'clear a com.app'])
    expect(s.sent.splice(0)).toEqual(done)
    s.world.fresh = Promise.resolve(false)
    s.clear()
    await tick()
    expect(s.did).toHaveLength(3)
    expect(s.sent).toEqual(failed('The device was shut down or booted again while the clear waited'))
  })

  it('leaves no timer behind once the runner is there', async () => {
    vi.useFakeTimers()
    const s = setup()
    s.world.waits = true
    s.clear()
    await vi.advanceTimersByTimeAsync(0)
    expect(s.sent).toEqual(done)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([[undefined, 25_000], [60, 60]])('refuses a clear held past its budget (%s), and does not run it late', async (budget, ms) => {
    vi.useFakeTimers()
    const s = setup(budget)
    s.world.waits = true
    let ready!: (fresh: boolean) => void
    s.world.fresh = new Promise((r) => { ready = r })
    s.clear()
    await vi.advanceTimersByTimeAsync(ms - 1)
    expect(s.sent).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(s.sent).toEqual(failed('The device took too long to finish its capture change; the data was not cleared'))
    ready(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(s.did).toEqual(['runner a true 15'])
    expect(vi.getTimerCount()).toBe(0)
  })
})
