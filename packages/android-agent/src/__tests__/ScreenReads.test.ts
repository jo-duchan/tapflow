import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentControlOutbound, ReachResult, ReachTarget } from '@tapflowio/protocol'

vi.mock('../screenshotJpeg', () => ({ toJpeg: vi.fn(async () => Buffer.from('jpeg')) }))

import { DumpNoXmlError } from '../AdbWrapper'
import { ScreenReads } from '../ScreenReads'
import { toJpeg } from '../screenshotJpeg'

// Each request's answers, and what the device is asked for them. Over the relay: `AndroidAgent.test.ts`.

const SERIAL = 'emulator-5554'
const IDS = { sessionId: 's1', requestId: 'r1' }
const PNG = Buffer.from('png')
/** As Android draws it, turned: not the panel's own size. */
const SCREEN = { width: 1000, height: 2000 }
const KEYBOARD = { x: 0, y: 1000, width: 1000, height: 1000 }
const node = (bounds: string) => `<hierarchy rotation="0"><node index="0" text="Hi" resource-id="" class="android.widget.TextView" package="p" content-desc="" bounds="${bounds}" /></hierarchy>`
const FULL = node('[0,0][1000,2000]')
/** A dialog's window as the root: it starts away from the screen's corner. */
const FLOATING = node('[100,500][900,1500]')
const TARGET: ReachTarget = { role: 'button', label: 'Row', frame: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } }
const REACHED: ReachResult = { state: 'reachable', point: [0.5, 0.5], atCentre: true, frame: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } }

function setup() {
  const sent: Array<Record<string, unknown>> = []
  const turn = { now: 0 as 0 | 90 | 180 | 270 }
  const recent = vi.fn((_deviceId: string) => true)
  const adb = {
    getSerial: vi.fn((_deviceId: string): string | undefined => SERIAL),
    dumpUiHierarchy: vi.fn(async (_serial: string, _timeout?: number, _keep?: { actedRecently(): boolean }) => FULL),
    getDisplayMetrics: vi.fn(async (_serial: string): Promise<unknown> => ({ natural: { width: SCREEN.height, height: SCREEN.width }, current: SCREEN, rotation: 90 })),
    homePackage: vi.fn(async (_serial: string): Promise<string | null> => 'home'),
    imeWindow: vi.fn(async (_serial: string): Promise<unknown> => ({ shown: true, rect: KEYBOARD, target: 'home' })),
    reach: vi.fn(async (_serial: string, _targets: unknown[]): Promise<unknown> => [REACHED]),
    readFocused: vi.fn(async (_serial: string): Promise<unknown> => ({ reason: 'no-focus', keyboard: KEYBOARD, language: 'en' })),
    screenshot: vi.fn(async (_serial: string) => PNG),
  }
  const reads = new ScreenReads({ adb: adb as never, actions: { recent }, send: (m: AgentControlOutbound) => { sent.push(m as unknown as Record<string, unknown>) } })
  const device = { deviceId: 'd1', screen: { frameTurn: () => turn.now } }
  return { reads, adb, sent, turn, recent, device }
}
const settle = () => new Promise((r) => setTimeout(r, 0))
const NO_DEVICE = {
  answerTree: { type: 'ui:tree:error', ...IDS, message: 'No booted device' },
  answerReach: { type: 'ui:reach:response', ...IDS, results: [{ state: 'unknown', reason: 'no booted device' }, { state: 'unknown', reason: 'no booted device' }] },
  answerField: { type: 'ui:field:response', ...IDS, field: null, reason: 'failed' },
  answerKeyboard: { type: 'ui:keyboard:response', ...IDS, keyboard: { shown: null } },
  answerScreenshot: { type: 'screenshot:error', ...IDS, message: 'No booted device' },
}

describe('ScreenReads', () => {
  let warned: string[]
  beforeEach(() => { warned = []; vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { warned.push(a.join(' ')) }) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it.each(Object.entries(NO_DEVICE))('%s says at once that there is no device, with no session or none up', (call, answer) => {
    const s = setup()
    const ask = (device: unknown) => s.reads[call as keyof typeof NO_DEVICE](device as never, { ...IDS, targets: [TARGET, TARGET] } as never)
    ask(undefined)
    expect(s.adb.getSerial).not.toHaveBeenCalled()
    s.adb.getSerial.mockReturnValue(undefined)
    ask(s.device)
    expect(s.adb.getSerial).toHaveBeenCalledWith('d1')
    expect(s.sent).toEqual([answer, answer])
  })

  describe('the tree', () => {
    it("answers the app's own window without asking the screen's size", async () => {
      const s = setup()
      s.reads.answerTree(s.device, IDS)
      await settle()
      expect(s.sent).toEqual([{ type: 'ui:tree:response', ...IDS, aspect: 2, elements: [expect.objectContaining({ frame: { x: 0, y: 0, width: 1, height: 1 } })] }])
      expect(s.adb.getDisplayMetrics).not.toHaveBeenCalled()
    })

    it("places a dialog's window on the screen, and answers without a size that cannot be read", async () => {
      const s = setup()
      s.adb.dumpUiHierarchy.mockResolvedValue(FLOATING)
      s.reads.answerTree(s.device, IDS)
      await settle()
      expect(s.adb.getDisplayMetrics).toHaveBeenCalledWith(SERIAL)
      expect(s.sent[0]).toMatchObject({ elements: [{ frame: { x: 0.1, y: 0.25, width: 0.8, height: 0.5 } }] })
      s.adb.getDisplayMetrics.mockRejectedValue(new Error('offline'))
      s.reads.answerTree(s.device, IDS)
      await settle()
      expect(s.sent[1]).toMatchObject({ type: 'ui:tree:response' })
    })

    it('lets the dump ask whether the device was just acted on, and the one read outside a request does not', async () => {
      const s = setup()
      s.reads.answerTree(s.device, IDS)
      const [serial, timeout, keep] = s.adb.dumpUiHierarchy.mock.calls[0]!
      expect([serial, timeout]).toEqual([SERIAL, undefined])
      expect(s.recent).not.toHaveBeenCalled()
      expect(keep!.actedRecently()).toBe(true)
      expect(s.recent).toHaveBeenCalledWith('d1')
      expect(await s.reads.tree(SERIAL)).toHaveLength(1)
      expect(s.adb.dumpUiHierarchy.mock.calls[1]).toEqual([SERIAL])
    })

    it('says why it failed, and keeps what the device printed out of the log', async () => {
      const s = setup()
      const printed = new DumpNoXmlError('no XML: on-screen secret', 'no XML')
      for (const e of [new Error('offline'), 'gone', printed, new Error('x'.repeat(400))]) {
        s.adb.dumpUiHierarchy.mockRejectedValueOnce(e)
        s.reads.answerTree(s.device, IDS)
        await settle()
      }
      expect(s.sent.slice(0, 3)).toEqual([
        { type: 'ui:tree:error', ...IDS, message: 'offline' }, { type: 'ui:tree:error', ...IDS, message: 'gone' }, { type: 'ui:tree:error', ...IDS, message: printed.message },
      ])
      expect(warned).toHaveLength(4)
      expect(warned[0]).toContain(`ui:tree on ${SERIAL} failed: offline`)
      expect(warned[2]).toContain('failed: no XML')
      expect(warned[2]).not.toContain('on-screen secret')
      expect(warned[3]).toContain('x'.repeat(300))
      expect(warned[3]).not.toContain('x'.repeat(301))
    })
  })

  describe('reach', () => {
    const unknown = (reason: string, n = 1) => ({ type: 'ui:reach:response', ...IDS, results: Array.from({ length: n }, () => ({ state: 'unknown', reason })) })

    it('passes the answer on', async () => {
      const s = setup()
      s.reads.answerReach(s.device, { ...IDS, targets: [TARGET] })
      await settle()
      expect(s.adb.reach).toHaveBeenCalledWith(SERIAL, [TARGET])
      expect(s.sent).toEqual([{ type: 'ui:reach:response', ...IDS, results: [REACHED] }])
    })

    it.each([[null], [[]], [[REACHED, REACHED]]])('knows nothing when the device answers %j for one target', async (answer) => {
      const s = setup()
      s.adb.reach.mockResolvedValue(answer)
      s.reads.answerReach(s.device, { ...IDS, targets: [TARGET] })
      await settle()
      expect(s.sent).toEqual([unknown('this device cannot read where a touch lands')])
    })

    it('says why it failed, once for each target', async () => {
      const s = setup()
      s.adb.reach.mockRejectedValue(new Error('offline'))
      s.reads.answerReach(s.device, { ...IDS, targets: [TARGET, TARGET] })
      await settle()
      expect(s.sent).toEqual([unknown('offline', 2)])
    })

    it('takes targets that are not a list as none', async () => {
      const s = setup()
      s.adb.reach.mockResolvedValue([])
      s.reads.answerReach(s.device, { ...IDS, targets: 'nope' })
      await settle()
      expect(s.adb.reach).toHaveBeenCalledWith(SERIAL, [])
      expect(s.sent).toEqual([{ type: 'ui:reach:response', ...IDS, results: [] }])
    })
  })

  describe('the field and the keyboard', () => {
    it('places the keyboard on the frame as it is turned when the answer is in', async () => {
      const s = setup()
      s.reads.answerField(s.device, IDS)
      s.reads.answerKeyboard(s.device, IDS)
      s.turn.now = 180
      await settle()
      const keyboard = { shown: true, rect: { x: 0, y: 0.5, width: 1, height: 0.5 }, frameRect: { x: 0, y: 0, width: 1, height: 0.5 } }
      expect(s.sent).toHaveLength(2)
      expect(s.sent).toContainEqual({ type: 'ui:field:response', ...IDS, field: null, reason: 'no-focus', keyboard, language: 'en' })
      expect(s.sent).toContainEqual({ type: 'ui:keyboard:response', ...IDS, keyboard: { ...keyboard, onHome: true } })
      for (const ask of [s.adb.readFocused, s.adb.imeWindow, s.adb.homePackage]) expect(ask).toHaveBeenCalledWith(SERIAL)
    })

    it('fails the field when it, or the screen, cannot be read', async () => {
      const s = setup()
      s.adb.readFocused.mockRejectedValueOnce(new Error('offline'))
      s.reads.answerField(s.device, IDS)
      await settle()
      s.adb.getDisplayMetrics.mockRejectedValueOnce(new Error('offline'))
      s.reads.answerField(s.device, IDS)
      await settle()
      expect(s.sent).toEqual([NO_DEVICE.answerField, NO_DEVICE.answerField])
    })

    it('does not know the keyboard when its window cannot be read', async () => {
      const s = setup()
      s.adb.imeWindow.mockRejectedValue(new Error('offline'))
      s.reads.answerKeyboard(s.device, IDS)
      await settle()
      expect(s.sent).toEqual([NO_DEVICE.answerKeyboard])
    })

    it('waits for the home package 300 ms and no longer', async () => {
      vi.useFakeTimers()
      const s = setup()
      s.adb.homePackage.mockReturnValue(new Promise(() => {}))
      s.reads.answerKeyboard(s.device, IDS)
      await vi.advanceTimersByTimeAsync(299)
      expect(s.sent).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(s.sent).toEqual([{ type: 'ui:keyboard:response', ...IDS, keyboard: { shown: true, rect: { x: 0, y: 0.5, width: 1, height: 0.5 }, frameRect: { x: 0, y: 0.5, width: 1, height: 0.5 } } }])
    })
  })

  describe('a screenshot', () => {
    const done = (format: string, data: string) => ({ type: 'screenshot:done', ...IDS, format, data: Buffer.from(data).toString('base64') })

    it('is a PNG unless JPEG is asked for, and says which it is', async () => {
      const s = setup()
      for (const format of [undefined, 'png', 'jpeg'] as const) { s.reads.answerScreenshot(s.device, { ...IDS, format }); await settle() }
      expect(s.sent).toEqual([done('png', 'png'), done('png', 'png'), done('jpeg', 'jpeg')])
      expect(s.adb.screenshot).toHaveBeenCalledWith(SERIAL)
      expect(vi.mocked(toJpeg)).toHaveBeenLastCalledWith(PNG)
    })

    it('goes out as the PNG it is when it cannot be made a JPEG', async () => {
      const s = setup()
      vi.mocked(toJpeg).mockResolvedValueOnce(null)
      s.reads.answerScreenshot(s.device, { ...IDS, format: 'jpeg' })
      await settle()
      expect(s.sent).toEqual([done('png', 'png')])
    })

    it('says why it failed, an Error or not', async () => {
      const s = setup()
      s.adb.screenshot.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce('gone')
      for (let i = 0; i < 2; i++) { s.reads.answerScreenshot(s.device, IDS); await settle() }
      expect(s.sent.map((m) => m.message)).toEqual(['offline', 'gone'])
    })
  })
})
