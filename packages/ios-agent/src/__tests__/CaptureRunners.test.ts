import { describe, expect, it, vi } from 'vitest'
import { CaptureRunners } from '../CaptureRunners'

// How captures, installs and boots drive it is covered through the agent ("a tree runner left from a capture",
// `IOSAgent.test.ts`). These are the overlaps that are hard to time from there.
describe('CaptureRunners', () => {
  const held = () => {
    let release!: () => void
    const promise = new Promise<void>((r) => { release = r })
    return { promise, release }
  }
  const fresh = () => false
  const applied = async () => true
  const setup = () => {
    const recycle = vi.fn(async (_udid: string) => {})
    const captures = new CaptureRunners({ recycle })
    /** A change, and the wait for it: `freshRunner` awaits the device's changes first. */
    const change = async (on: boolean, apply: () => Promise<boolean> = applied) => {
      captures.change('dev-1', on, fresh, apply)
      await vi.waitFor(() => expect(settled()).toBe(true))
    }
    const settled = () => !(captures as unknown as { observeChains: Map<string, unknown> }).observeChains.has('dev-1')
    return { captures, recycle, change }
  }

  it('marks a capture\'s runner once: a second off finds nothing observed', async () => {
    const { captures, recycle, change } = setup()
    await change(true)
    await change(false)
    expect(await captures.freshRunner('dev-1', fresh, 1000)).toBe(true)
    await change(false)
    expect(captures.reinstallWaits('dev-1')).toBe(false)
    expect(await captures.freshRunner('dev-1', fresh, 1000)).toBe(true)
    expect(recycle.mock.calls).toEqual([['dev-1']])
  })

  it('takes a change the device did not hold as no change', async () => {
    const { captures, change } = setup()
    await change(true)
    await change(false, async () => false)
    expect(captures.reinstallWaits('dev-1')).toBe(false)
    await change(false)
    expect(captures.reinstallWaits('dev-1')).toBe(true)
  })

  it('is waited for until the last of two changes is done, not the first', async () => {
    const { captures } = setup()
    const [first, second] = [held(), held()]
    captures.change('dev-1', true, fresh, () => first.promise.then(() => true))
    const applySecond = vi.fn(() => second.promise.then(() => true))
    captures.change('dev-1', true, fresh, applySecond)
    first.release()
    await vi.waitFor(() => expect(applySecond).toHaveBeenCalled())
    await new Promise((r) => setImmediate(r))
    expect(captures.reinstallWaits('dev-1')).toBe(true)
    second.release()
    await vi.waitFor(() => expect(captures.reinstallWaits('dev-1')).toBe(false))
  })

  it('refuses the work of a device that went down while its new runner started, and is done with it once it has', async () => {
    const { captures, recycle, change } = setup()
    const started = held()
    recycle.mockImplementation(() => started.promise)
    await change(true)
    await change(false)
    let stale = false
    const answer = captures.freshRunner('dev-1', () => stale, 60_000)
    await vi.waitFor(() => expect(recycle).toHaveBeenCalled())
    // The mark is gone, and the next request still waits for the runner it started.
    expect(captures.reinstallWaits('dev-1')).toBe(true)
    stale = true
    started.release()
    expect(await answer).toBe(false)
    await vi.waitFor(() => expect(captures.reinstallWaits('dev-1')).toBe(false))
  })
})
