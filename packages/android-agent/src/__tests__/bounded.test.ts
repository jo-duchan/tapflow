import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlatformError } from '@tapflowio/agent-core'
import { bounded } from '../bounded'

afterEach(() => { vi.useRealTimers() })

describe('bounded', () => {
  it.each([['gives what the work gives', async () => 7], ['fails as the work fails', async () => { throw new Error('refused') }]])('%s, and leaves no timer', async (_what, work) => {
    vi.useFakeTimers()
    const expected = await work().catch((e: Error) => e)
    expect(await bounded(work(), 1000, 'x').catch((e: Error) => e)).toEqual(expected)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('gives up at the bound and not before, naming what it waited for', async () => {
    vi.useFakeTimers()
    const gaveUp = vi.fn()
    bounded(new Promise(() => {}), 1000, 'paste keyevent').catch(gaveUp)
    await vi.advanceTimersByTimeAsync(999)
    expect(gaveUp).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(gaveUp).toHaveBeenCalledWith(new PlatformError('paste keyevent timed out after 1000ms'))
  })
})
