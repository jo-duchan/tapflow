import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { HeldLift } from '../InputChannel'

// Shared by both input channels: the minimum contact, then whatever a lift is asked to await (#1537).
describe('HeldLift', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  function setup() {
    const lift = vi.fn(() => true)
    let release!: () => void
    const hold = vi.fn((_stillDown: () => boolean) => new Promise<void>((r) => { release = r }))
    return { lift, hold, held: new HeldLift(lift), release: () => release() }
  }

  it('asks the hold only after the minimum contact, and lifts when it ends', async () => {
    const { lift, hold, held, release } = setup()
    const sent = held.after(50, hold)
    await vi.advanceTimersByTimeAsync(49)
    expect(hold).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(hold).toHaveBeenCalledTimes(1)
    expect(lift).not.toHaveBeenCalled()
    release()
    await expect(sent).resolves.toBe(true)
    expect(lift).toHaveBeenCalledTimes(1)
  })

  it('still asks the hold when the touch has lasted its minimum already', async () => {
    const { lift, hold, held, release } = setup()
    const sent = held.after(-10, hold)
    await vi.advanceTimersByTimeAsync(0)
    expect(lift).not.toHaveBeenCalled()
    release()
    await expect(sent).resolves.toBe(true)
  })

  it('lifts when the hold fails', async () => {
    const { lift, held } = setup()
    await expect(held.after(0, () => Promise.reject(new Error('gone')))).resolves.toBe(true)
    expect(lift).toHaveBeenCalledTimes(1)
  })

  it('lifts at once for the next touch, and not again when the hold ends', async () => {
    const { lift, hold, held, release } = setup()
    const sent = held.after(0, hold)
    const stillDown = hold.mock.calls[0]![0]
    expect(stillDown()).toBe(true)
    held.liftNow()
    expect(stillDown()).toBe(false)
    await expect(sent).resolves.toBe(true)
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(lift).toHaveBeenCalledTimes(1)
    expect(held.pending).toBe(false)
  })

  it('writes nothing when settled as not sent, even once the hold ends', async () => {
    const { lift, hold, held, release } = setup()
    const sent = held.after(0, hold)
    held.settle(false)
    await expect(sent).resolves.toBe(false)
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(lift).not.toHaveBeenCalled()
  })
})
