import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LaunchOptions } from '@tapflowio/protocol'
import { AppLauncher, LAUNCH_SLOW_MS } from '../AppLauncher'

// A launch and a link, and what follows from how each ended. Over the relay: `AndroidAgent.test.ts`; the adb commands:
// `AdbWrapper.test.ts`.

const SERIAL = 'emulator-5554'
const IDS = { sessionId: 's1', requestId: 'r1' }
const LAUNCHED = { type: 'app:launch-done', ...IDS }
const failed = (message: string) => ({ type: 'app:launch-error', ...IDS, message })
const settle = () => vi.advanceTimersByTimeAsync(0)

function setup() {
  const log: string[] = []
  const sent: unknown[] = []
  const state = { logs: true, clock: 1000 }
  const adb = {
    launchApp: vi.fn(async (_serial: string, _pkg: string, _options?: LaunchOptions, _defaultsOnly?: boolean, onStart?: (deviceTime: string | undefined) => void): Promise<LaunchOptions | undefined> => {
      log.push('launch'); onStart?.('11-22 12:34:56.789'); return undefined
    }),
    openUrl: vi.fn(async (_serial: string, _url: string) => { log.push('open') }),
  }
  const dataClear = { lateClears: vi.fn(async (_deviceId: string) => { log.push('wait for clears') }) }
  const app = { startLaunch: vi.fn((_deviceId: string, bundleId: string) => { log.push(`starting ${bundleId}`); return { launched: () => { log.push(`under test: ${bundleId}`) } } }) }
  const device = {
    deviceId: 'avd:Pixel',
    appLogs: { stopLaunchStream: () => { log.push('logs stop'); return 7 }, streamLaunch: vi.fn((..._args: unknown[]) => { log.push('logs stream') }) },
  }
  const launcher = new AppLauncher({
    adb, dataClear, app, relayTakesLogs: () => state.logs, now: () => state.clock, send: (m) => { log.push(m.type); sent.push(m) },
  })
  const launch = (payload: object = {}, on: typeof device | undefined = device, serial: string | undefined = SERIAL) =>
    launcher.launch(on, serial, { type: 'app:launch', ...IDS, payload: { bundleId: 'com.a', ...payload } })
  return { log, sent, state, adb, dataClear, app, device, launcher, launch }
}

describe('AppLauncher', () => {
  let warnings: unknown[][]
  const slowLines = () => warnings.map((w) => w.join(' ')).filter((l) => l.includes(`app:launch on ${SERIAL}`))
  beforeEach(() => {
    vi.useFakeTimers()
    warnings = []
    vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => { warnings.push(args) })
  })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  describe('a launch', () => {
    it('waits for a clear that could take its data, and is named and followed once it is up', async () => {
      const s = setup()
      s.launch()
      await settle()
      expect(s.log).toEqual(['starting com.a', 'logs stop', 'wait for clears', 'launch', 'under test: com.a', 'logs stream', 'app:launch-done'])
      expect(s.app.startLaunch).toHaveBeenCalledWith('avd:Pixel', 'com.a')
      expect(s.dataClear.lateClears).toHaveBeenCalledWith('avd:Pixel')
      expect(s.adb.launchApp).toHaveBeenCalledWith(SERIAL, 'com.a', undefined, false, expect.any(Function))
      expect(s.device.appLogs.streamLaunch).toHaveBeenCalledWith(7, { serial: SERIAL, bundleId: 'com.a', launchId: 'r1', startTime: '11-22 12:34:56.789' })
      expect(s.sent).toEqual([LAUNCHED])
    })

    it('has its output followed only for a relay that takes it, asked once the app is up', async () => {
      const s = setup()
      s.adb.launchApp.mockImplementation(async () => { s.state.logs = false; return undefined })
      s.launch()
      await settle()
      expect(s.device.appLogs.streamLaunch).not.toHaveBeenCalled()
      expect(s.sent).toEqual([LAUNCHED])
    })

    it('answers with what was delivered of what was asked', async () => {
      const s = setup()
      const asked = { arguments: { a: 1, b: 2 }, restart: true }
      s.adb.launchApp.mockResolvedValueOnce({ arguments: { a: 1 }, restart: true }).mockResolvedValueOnce(undefined)
      s.launch(asked)
      await settle()
      s.launch({ ...asked, defaultsOnly: true })
      await settle()
      expect(s.adb.launchApp.mock.calls.map((c) => [c[2], c[3]])).toEqual([[asked, false], [asked, true]])
      expect(s.sent).toEqual([{ ...LAUNCHED, applied: { arguments: ['a'], env: [], restart: true } }, { ...LAUNCHED, applied: { arguments: [], env: [] } }])
    })

    it('hands env on, for adb to refuse', async () => {
      const s = setup()
      s.launch({ env: { A: '1' } })
      await settle()
      expect(s.adb.launchApp.mock.calls[0]![2]).toEqual({ env: { A: '1' } })
    })

    it.each([[{ arguments: { '-x': 1 } }, /leading "-"/], [{ env: { '1 bad': 'x' } }, /./]])('with options no launch may carry is refused before anything changes: %j', async (options, why) => {
      const s = setup()
      s.launch(options)
      await settle()
      expect(s.sent).toEqual([failed(expect.stringMatching(why) as never)])
      expect(s.log).toEqual(['app:launch-error'])
    })

    it('that fails leaves the app before under test, and says why', async () => {
      const s = setup()
      const cause = new Error('the whole adb output')
      s.adb.launchApp.mockRejectedValueOnce(new Error('no activity', { cause })).mockRejectedValueOnce('odd')
      s.launch()
      await settle()
      s.launch()
      await settle()
      expect(s.sent).toEqual([failed('no activity'), failed('odd')])
      expect(s.log).not.toContain('under test: com.a')
      expect(s.device.appLogs.streamLaunch).not.toHaveBeenCalled()
      expect(warnings).toEqual([['[tapflow] app:launch failed:', cause], ['[tapflow] app:launch failed:', 'odd']])
    })

    it('without a cause logs the error itself', async () => {
      const s = setup()
      const error = new Error('still running')
      s.dataClear.lateClears.mockRejectedValue(error)
      s.launch()
      await settle()
      expect(s.sent).toEqual([failed('still running')])
      expect(s.adb.launchApp).not.toHaveBeenCalled()
      expect(warnings).toEqual([['[tapflow] app:launch failed:', error]])
    })
  })

  describe('a slow launch', () => {
    it('is logged where it waits, and again when it is answered', async () => {
      const s = setup()
      let clear!: () => void, up!: () => void
      s.dataClear.lateClears.mockReturnValue(new Promise((r) => { clear = r }))
      s.adb.launchApp.mockReturnValue(new Promise((r) => { up = () => r(undefined) }))
      s.launch()
      await vi.advanceTimersByTimeAsync(LAUNCH_SLOW_MS - 1)
      expect(slowLines()).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(slowLines()).toEqual([expect.stringContaining('still running after 10s: waiting for a late pm clear')])
      s.state.clock += 11_000
      clear()
      await settle()
      s.state.clock += 500
      up()
      await settle()
      expect(slowLines().slice(1)).toEqual([expect.stringContaining('answered after 11500ms (launching (clears took 11000ms))')])
    })

    it.each([[LAUNCH_SLOW_MS, 1], [LAUNCH_SLOW_MS - 1, 0]])('is one of %i ms, and is not logged as waiting once answered', async (took, lines) => {
      const s = setup()
      s.adb.launchApp.mockImplementation(async () => { s.state.clock += took; throw new Error('no') })
      s.launch()
      await settle()
      await vi.advanceTimersByTimeAsync(LAUNCH_SLOW_MS * 2)
      expect(slowLines()).toHaveLength(lines)
      expect(slowLines().filter((l) => l.includes('still running'))).toEqual([])
    })
  })

  describe('a link', () => {
    const LINK = { url: 'app://x', ...IDS }

    it('waits for a clear like a launch, since it can start the app, and is answered once it opened', async () => {
      const s = setup()
      s.launcher.openUrl(s.device, SERIAL, LINK)
      await settle()
      expect(s.log).toEqual(['wait for clears', 'open', 'open-url:done'])
      expect(s.dataClear.lateClears).toHaveBeenCalledWith('avd:Pixel')
      expect(s.adb.openUrl).toHaveBeenCalledWith(SERIAL, 'app://x')
      expect(s.sent).toEqual([{ type: 'open-url:done', ...IDS }])
    })

    it.each([[new Error('no handler'), 'no handler'], ['odd', 'odd']])('that fails says why (%s)', async (thrown, message) => {
      const s = setup()
      s.adb.openUrl.mockRejectedValue(thrown)
      s.launcher.openUrl(s.device, SERIAL, LINK)
      await settle()
      expect(s.sent).toEqual([{ type: 'open-url:error', ...IDS, message }])
    })
  })

  it.each([['no session here', false, true], ['no device on adb', true, false]])('has nowhere to go with %s', async (_what, session, onAdb) => {
    const s = setup()
    const device = session ? s.device : undefined, serial = onAdb ? SERIAL : undefined
    s.launcher.launch(device, serial, { type: 'app:launch', ...IDS, payload: { bundleId: 'com.a' } })
    s.launcher.openUrl(device, serial, { url: 'app://x', ...IDS })
    await settle()
    expect(s.sent).toEqual([failed('No booted device'), { type: 'open-url:error', ...IDS, message: 'No booted device' }])
    expect(s.log).toEqual(['app:launch-error', 'open-url:error'])
  })
})
