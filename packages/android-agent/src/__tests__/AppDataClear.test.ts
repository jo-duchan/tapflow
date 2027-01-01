import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppDataClear } from '../AppDataClear'

// What a clear answers, and which clears are waited for. `AndroidAgent.clears.test.ts` and `AndroidAgent.test.ts`
// hold who waits.

function setup() {
  const did: string[] = []
  const sent: unknown[] = []
  const open: Array<{ done(e?: unknown): void; fail(e: unknown): void }> = []
  const run = (what: string) => (serial: string, bundleId: string) => {
    did.push(`${what} ${serial} ${bundleId}`)
    return new Promise<void>((done, fail) => { open.push({ done: () => done(), fail }) })
  }
  const dataClear = new AppDataClear({
    adb: { clearAppData: run('clear'), clearAppDataIfInstalled: run('clear if installed') }, waitMs: 1000, send: (m) => { sent.push(m) },
  })
  /** How a wait ended, or `waiting`. */
  const watch = (wait: Promise<void>) => {
    const seen = { end: 'waiting' }
    wait.then(() => { seen.end = 'done' }, (e: Error) => { seen.end = e.message })
    return seen
  }
  return {
    did, sent, open, dataClear, watch,
    clear: (serial?: string, bundleId?: string) => dataClear.clear(serial, { bundleId, sessionId: 's', requestId: 'r' }),
    forRun: (bundleId = 'com.app', deviceId = 'a') => watch(dataClear.clearForRun({ deviceId, serial: `${deviceId}-serial`, bundleId })),
    late: (deviceId = 'a') => watch(dataClear.lateClears(deviceId)),
  }
}

const failed = (message: string) => [{ type: 'app:clear-state-error', sessionId: 's', requestId: 'r', message }]
const STILL = 'a pm clear from a run reset is still running on the device, so it is not ready for an install'
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('AppDataClear: a request', () => {
  it('answers once the data is cleared, and nobody waits for it later', async () => {
    const s = setup()
    s.clear('serial', 'com.app')
    expect(s.did).toEqual(['clear serial com.app'])
    await settle()
    expect(s.sent).toEqual([])
    const late = s.late()
    await settle()
    expect(late.end).toBe('done')
    s.open[0]!.done()
    await settle()
    expect(s.sent).toEqual([{ type: 'app:clear-state-done', sessionId: 's', requestId: 'r' }])
  })

  it.each([[new Error('refused'), 'refused'], ['odd', 'odd']])('answers %s with what went wrong', async (thrown, message) => {
    const s = setup()
    s.clear('serial', 'com.app')
    s.open[0]!.fail(thrown)
    await settle()
    expect(s.sent).toEqual(failed(message))
  })

  it('clears nothing with no device or no app', () => {
    const s = setup()
    s.clear(undefined, 'com.app')
    s.clear('serial')
    s.clear()
    expect(s.did).toEqual([])
    expect(s.sent).toEqual([...failed('No booted device'), ...failed('bundleId missing'), ...failed('No booted device')])
  })
})

describe("AppDataClear: a run's reset", () => {
  it('ends as the clear ends, and then nothing is waited for', async () => {
    const s = setup(), done = s.forRun(), refused = s.forRun('com.other')
    expect(s.did).toEqual(['clear if installed a-serial com.app', 'clear if installed a-serial com.other'])
    s.open[0]!.done()
    s.open[1]!.fail(new Error('refused'))
    await settle()
    expect([done.end, refused.end]).toEqual(['done', 'refused'])
    const late = s.late()
    await settle()
    expect(late.end).toBe('done')
    expect((s.dataClear as unknown as { pending: Map<string, unknown> }).pending.size).toBe(0)
  })

  it('gives up on a slow clear at the wait, and what comes next still waits for it', async () => {
    const s = setup(), run = s.forRun()
    await vi.advanceTimersByTimeAsync(999)
    expect(run.end).toBe('waiting')
    await vi.advanceTimersByTimeAsync(1)
    expect(run.end).toBe('pm clear com.app timed out after 1000ms')
    const late = s.late()
    await settle()
    expect(late.end).toBe('waiting')
    s.open[0]!.done()
    await settle()
    expect(late.end).toBe('done')
  })

  it.each([['done', 0, 1], ['done', 1, 0], ['fail', 0, 1], ['fail', 1, 0]] as const)('waits for every clear of the device (%s, %i then %i)', async (how, first, second) => {
    const s = setup()
    s.forRun()
    s.forRun('com.other')
    const late = s.late()
    s.open[first]![how](new Error('refused'))
    await settle()
    // One that settled is no longer waited for, and the other still is.
    const later = s.late()
    await settle()
    expect([late.end, later.end]).toEqual(['waiting', 'waiting'])
    s.open[second]![how](new Error('refused'))
    await settle()
    expect([late.end, later.end]).toEqual(['done', 'done'])
  })

  it('says the device is not ready when a clear outlasts the second wait too', async () => {
    const s = setup()
    s.forRun()
    const late = s.late()
    await vi.advanceTimersByTimeAsync(999)
    expect(late.end).toBe('waiting')
    await vi.advanceTimersByTimeAsync(1)
    expect(late.end).toBe(STILL)
  })

  it("does not wait for another device's clear", async () => {
    const s = setup()
    s.forRun('com.app', 'b')
    const [mine, theirs] = [s.late('a'), s.late('b')]
    await settle()
    expect([mine.end, theirs.end]).toEqual(['done', 'waiting'])
  })
})
