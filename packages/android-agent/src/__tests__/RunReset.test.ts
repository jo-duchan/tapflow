import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RUN_RESET_BUDGET_MS } from '@tapflowio/agent-core/utils'
import { RunReset } from '../RunReset'

// Which items a device's reset has, in what order, and when it stops. Over the relay: `AndroidAgent.test.ts`; each item's own
// work: `AppDataClear.test.ts`, `DeviceClipboard.test.ts`, `NetworkRequests.test.ts`, `DeviceRotation.test.ts`.

const SERIAL = 'emulator-5554'
const DEVICE = 'avd:Pixel'

function setup({ emulator = true, serial = SERIAL as string | null } = {}) {
  const log: string[] = []
  const say = (what: string) => vi.fn(async (..._args: unknown[]): Promise<void> => { log.push(what) })
  const seq = { now: 0 }
  const client = { name: 'grpc' }
  const state = { deviceId: DEVICE, screen: {}, backend: { grpcClient: emulator ? client : null }, boots: { staleAfterRestart: () => { const at = seq.now; return () => seq.now !== at } } }
  const sessions = new Map<string, unknown>([['s1', state]])
  const dataClear = { clearForRun: vi.fn(async (r: { bundleId: string }) => { log.push(`clear ${r.bundleId}`) }), lateClears: say('late clears') }
  const clipboard = { clearForRun: say('clipboard') }
  const network = { resetForRun: say('network') }
  const rotation = { standUpHeld: say('orientation') }
  const deps = { adb: { getSerial: (id: string) => (id === DEVICE ? serial ?? undefined : undefined) }, dataClear, clipboard, network, rotation, session: (id: string) => sessions.get(id), cmdTimeoutMs: 77 }
  const reset = new RunReset(deps as never)
  const run = (request: { uninstall?: string[]; clear?: string[] } = {}, isStale: () => boolean = () => false, held?: { sessionId: string }) =>
    reset.reset(state as never, { uninstall: [], clear: [], ...request }, isStale, held)
  return { log, seq, client, state, sessions, dataClear, clipboard, network, rotation, reset, run }
}

describe('RunReset', () => {
  let warnings: string[]
  beforeEach(() => {
    vi.useFakeTimers()
    warnings = []
    vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { warnings.push(a.join(' ')) })
  })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  describe('at a boot', () => {
    it('clears each app once, whichever list named it, and the clipboard', async () => {
      const s = setup()
      expect(await s.run({ uninstall: ['com.a', 'com.b'], clear: ['com.b', 'com.c'] })).toEqual({ done: ['app-data', 'pasteboard'], failed: [] })
      expect(s.log).toEqual(['clear com.a', 'clear com.b', 'clear com.c', 'clipboard'])
      expect(s.dataClear.clearForRun).toHaveBeenCalledWith({ deviceId: DEVICE, serial: SERIAL, bundleId: 'com.a' })
      expect(s.clipboard.clearForRun).toHaveBeenCalledWith(DEVICE, s.client, 77, expect.any(Function))
    })

    it.each([
      ['no apps were named', {}, {}, ['pasteboard']],
      ['it is not an emulator', { emulator: false }, { clear: ['com.a'] }, ['app-data']],
      ['adb does not know it', { serial: null }, { clear: ['com.a'] }, ['pasteboard']],
    ])('leaves out what does not apply when %s', async (_why, device, request, done) => {
      expect(await setup(device).run(request)).toEqual({ done, failed: [] })
    })

    it('reports what failed and goes on with the rest', async () => {
      const s = setup()
      s.dataClear.clearForRun.mockRejectedValueOnce(new Error('pm said no'))
      expect(await s.run({ clear: ['com.a', 'com.b'] })).toEqual({ done: ['pasteboard'], failed: ['app-data'] })
      expect(s.log).toEqual(['clear com.b', 'clipboard'])
      expect(warnings).toEqual([expect.stringContaining('run reset: app-data failed: com.a: pm said no')])
    })

    it('stops between apps and between items once the boot is overtaken', async () => {
      const s = setup()
      let stale = false
      s.dataClear.clearForRun.mockImplementation(async (r) => { s.log.push(r.bundleId); stale = true })
      expect(await s.run({ clear: ['com.a', 'com.b'] }, () => stale)).toEqual({ done: [], failed: ['app-data'] })
      expect(s.log).toEqual(['com.a'])
    })

    it('fails what its time does not reach, and tells the clipboard to give up', async () => {
      const s = setup()
      let stopped: boolean[] = []
      s.clipboard.clearForRun.mockImplementation(async (...args) => {
        const stop = args[3] as () => boolean
        stopped = [stop()]
        vi.setSystemTime(Date.now() + 1)
        stopped.push(stop())
      })
      s.dataClear.clearForRun.mockImplementation(async (r) => { s.log.push(r.bundleId); vi.setSystemTime(Date.now() + RUN_RESET_BUDGET_MS - 1) })
      expect(await s.run({ clear: ['com.a'] }, () => false, { sessionId: 's1' })).toEqual({ done: ['app-data', 'pasteboard'], failed: ['network', 'orientation'] })
      expect(stopped).toEqual([false, true])
      expect(s.network.resetForRun).not.toHaveBeenCalled()
    })

    it('stops clearing apps once its time is up', async () => {
      const s = setup()
      s.dataClear.clearForRun.mockImplementation(async (r) => { s.log.push(r.bundleId); vi.setSystemTime(Date.now() + RUN_RESET_BUDGET_MS) })
      expect(await s.run({ clear: ['com.a', 'com.b'] })).toEqual({ done: [], failed: ['app-data', 'pasteboard'] })
      expect(s.log).toEqual(['com.a'])
    })
  })

  describe('on a device a session holds', () => {
    it('also puts the network back and stands the body up, and waits for a late clear before it answers', async () => {
      const s = setup()
      let cleared!: () => void
      s.dataClear.lateClears.mockImplementationOnce(() => { s.log.push('late clears'); return new Promise<void>((resolve) => { cleared = resolve }) })
      const answered = vi.fn()
      const reset = s.reset.resetHeld('s1', ['com.a']).finally(answered)
      await vi.advanceTimersByTimeAsync(0)
      expect(s.log.at(-1)).toBe('late clears')
      expect(answered).not.toHaveBeenCalled()
      cleared()
      expect(await reset).toEqual({
        type: 'device:run-reset-done', report: { done: ['app-data', 'pasteboard', 'network', 'orientation'], failed: [] },
      })
      expect(s.log).toEqual(['clear com.a', 'clipboard', 'network', 'orientation', 'late clears'])
      expect(s.network.resetForRun).toHaveBeenCalledWith(DEVICE, 's1')
      expect(s.rotation.standUpHeld).toHaveBeenCalledWith(s.state, SERIAL, expect.any(Function))
      expect(s.dataClear.lateClears).toHaveBeenCalledWith(DEVICE)
    })

    it('has no body to stand up without an emulator', async () => {
      const s = setup({ emulator: false })
      expect(await s.reset.resetHeld('s1', [])).toMatchObject({ report: { done: ['network'], failed: [] } })
    })

    it('leaves the network and the body alone when adb does not know it', async () => {
      const s = setup({ serial: null })
      expect(await s.run({}, () => false, { sessionId: 's1' })).toEqual({ done: ['pasteboard'], failed: [] })
    })

    it.each([['the session is gone', {}, 'nobody'], ['adb does not know it', { serial: null }, 's1']])('has nothing to reset when %s', async (_why, device, session) => {
      const s = setup(device)
      expect(await s.reset.resetHeld(session, ['com.a'])).toEqual({ type: 'device:run-reset-error', message: 'No booted device' })
      expect(s.log).toEqual([])
    })

    it.each([
      ['shut down or booted again', (s: ReturnType<typeof setup>) => { s.seq.now++ }],
      ['registered anew', (s: ReturnType<typeof setup>) => { s.sessions.set('s1', { ...s.state }) }],
    ])('that is %s meanwhile is an error, never a partial report', async (_what, happen) => {
      const s = setup()
      s.clipboard.clearForRun.mockImplementation(async () => { happen(s) })
      const stale = { type: 'device:run-reset-error', message: 'The device was shut down or restarted during the reset' }
      expect(await s.reset.resetHeld('s1', [])).toEqual(stale)
      expect(s.network.resetForRun).not.toHaveBeenCalled()
      const late = setup()
      late.dataClear.lateClears.mockImplementation(async () => { happen(late) })
      expect(await late.reset.resetHeld('s1', [])).toEqual(stale)
    })

    it('stands the body up only while the reset still holds', async () => {
      const s = setup()
      let asked: boolean[] = []
      s.rotation.standUpHeld.mockImplementation(async (...args) => {
        const stop = args[2] as () => boolean
        asked = [stop()]
        s.seq.now++
        asked.push(stop())
      })
      await s.reset.resetHeld('s1', [])
      expect(asked).toEqual([false, true])
    })

    it('whose clear is still running is an error', async () => {
      const s = setup()
      s.dataClear.lateClears.mockRejectedValue(new Error('a pm clear is still running'))
      expect(await s.reset.resetHeld('s1', ['com.a'])).toEqual({ type: 'device:run-reset-error', message: 'a pm clear is still running' })
    })
  })
})
