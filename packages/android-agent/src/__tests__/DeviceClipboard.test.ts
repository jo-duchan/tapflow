import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isClipboardSentinel, CLIPBOARD_COPY_DEADLINE_MS, CLIPBOARD_POLL_MS, CLIPBOARD_RESTORE_DEADLINE_MS, CLIPBOARD_WRITE_DEADLINE_MS,
  CLIPBOARD_SENTINEL_PREFIX, MAX_CLIPBOARD_BYTES,
} from '@tapflowio/agent-core'
import type { ClipboardReply } from '@tapflowio/protocol'
import { DeviceClipboard, type ClipboardSession } from '../DeviceClipboard'

// The waits and what is left on the device, on a clock that moves only when the class sleeps. The fallback presses
// (#421) are driven through the agent, in `AndroidAgent.clipboard.test.ts`.

const SERIAL = 'emulator-5554'
type Payload = Record<string, unknown>

function setup(initial = 'ORIGINAL') {
  let time = 0
  /** What the clipboard holds, and the writes it has accepted and not applied yet. */
  const box = { text: initial, pending: [] as Array<{ at: number; text: string }>, delay: 0 }
  const did: string[] = []
  const sent: ClipboardReply[] = []
  const name = (text: string) => isClipboardSentinel(text) ? 'sentinel' : text || 'empty'
  const client = {
    getClipboard: vi.fn(async () => {
      while (box.pending[0] && box.pending[0].at <= time) box.text = box.pending.shift()!.text
      return box.text
    }),
    setClipboard: vi.fn(async (text: string) => { did.push(`set ${name(text)}`); box.pending.push({ at: time + box.delay, text }) }),
  }
  const adb = {
    getSerial: vi.fn((_deviceId: string): string | undefined => SERIAL),
    sendKeyEvent: vi.fn(async (_serial: string, key: string) => { did.push(key) }),
  }
  const clipboard = new DeviceClipboard({ adb, send: (m) => { did.push(m.type); sent.push(m) } }, { now: () => time, sleep: async (ms) => { time += ms } })
  const session = { deviceId: 'd1', backend: { grpcClient: client } } as ClipboardSession & { backend: { grpcClient: typeof client | null } }
  return {
    box, did, sent, client, adb, session, clock: () => time,
    read: (press?: 'copy' | 'cut', on: ClipboardSession | undefined = session) => clipboard.read(on, { type: 'clipboard:read', sessionId: 's1', requestId: 'r', ...(press ? { payload: { press } } : {}) }),
    write: (payload: Payload | undefined, on: ClipboardSession | undefined = session) => clipboard.write(on, { type: 'clipboard:write', sessionId: 's1', requestId: 'w', payload } as never),
    clear: (ms = 1_000, stopped = () => false) => clipboard.clearForRun('d1', client, ms, stopped),
    /** The next copy or cut puts `text` on the clipboard. */
    appCopies: (text: string) => adb.sendKeyEvent.mockImplementationOnce(async (_s, key) => { did.push(key); box.text = text }),
  }
}
const settle = () => new Promise((r) => setTimeout(r, 0))
const over = (ms: number, deadline: number) => { expect(ms).toBeGreaterThanOrEqual(deadline); expect(ms).toBeLessThanOrEqual(deadline + CLIPBOARD_POLL_MS) }
const failed = (message: string | RegExp, requestId = 'r', unsupported = false) => [{
  type: 'clipboard:error', sessionId: 's1', requestId, message: typeof message === 'string' ? message : expect.stringMatching(message) as string, payload: { unsupported },
}]
const data = (text: string) => [{ type: 'clipboard:data', sessionId: 's1', requestId: 'r', payload: { text } }]
const tooBig = 'x'.repeat(MAX_CLIPBOARD_BYTES + 1), biggest = 'x'.repeat(MAX_CLIPBOARD_BYTES)
const held = () => { let open!: () => void; const wait = new Promise<void>((r) => { open = r }); return { wait, open } }

describe('DeviceClipboard', () => {
  afterEach(() => { vi.useRealTimers() })

  it.each([
    ['no session', (c: ReturnType<typeof setup>) => { c.read('copy', null as never); c.write({ text: 'a' }, null as never) }],
    ['no device', (c: ReturnType<typeof setup>) => { c.adb.getSerial.mockReturnValue(undefined); c.read('copy'); c.write({ text: 'a' }) }],
  ])('answers an error at once with %s', (_what, ask) => {
    const c = setup()
    ask(c)
    expect(c.sent).toEqual([...failed('No booted device'), ...failed('No booted device', 'w')])
    expect(c.did).toEqual(['clipboard:error', 'clipboard:error'])
  })

  describe('a read', () => {
    it('with no press hands over what is there and touches nothing', async () => {
      const c = setup()
      c.read()
      await settle()
      expect(c.sent).toEqual(data('ORIGINAL'))
      expect(c.did).toEqual(['clipboard:data'])
    })

    it.each([['copy', 'KEYCODE_COPY'], ['cut', 'KEYCODE_CUT']] as const)('after a %s hands over what the app put there, and leaves it', async (press, key) => {
      const c = setup()
      c.appCopies('COPIED')
      c.read(press)
      await settle()
      expect(c.sent).toEqual(data('COPIED'))
      expect(c.did).toEqual(['set sentinel', key, 'clipboard:data'])
      expect(c.adb.sendKeyEvent).toHaveBeenCalledWith(SERIAL, key)
      expect(await c.client.getClipboard()).toBe('COPIED')
    })

    it('presses only once the sentinel reads back', async () => {
      const c = setup()
      c.box.delay = 100
      let pressedAt = -1
      c.adb.sendKeyEvent.mockImplementationOnce(async () => { pressedAt = c.clock(); c.box.text = 'COPIED' })
      c.read('copy')
      await settle()
      over(pressedAt, 100)
      expect(c.sent).toEqual(data('COPIED'))
    })

    it('presses nothing when the sentinel never reads back, and puts the original back', async () => {
      const c = setup()
      c.client.setClipboard.mockResolvedValueOnce(undefined)
      c.read('copy')
      await settle()
      expect(c.sent).toEqual(failed('The device clipboard did not respond'))
      expect(c.did).toEqual(['clipboard:error', 'set ORIGINAL'])
      over(c.clock(), CLIPBOARD_WRITE_DEADLINE_MS)
    })

    it('says so when nothing was copied, and puts the original back after the answer', async () => {
      const c = setup()
      c.read('copy')
      await settle()
      expect(c.sent).toEqual(failed(/did not copy anything/))
      expect(c.did).toEqual(['set sentinel', 'KEYCODE_COPY', 'clipboard:error', 'set ORIGINAL'])
      over(c.clock(), CLIPBOARD_COPY_DEADLINE_MS)
    })

    it('never hands over a sentinel, its own or another', async () => {
      const c = setup()
      c.appCopies(`${CLIPBOARD_SENTINEL_PREFIX}other`)
      c.read('copy')
      await settle()
      expect(c.sent).toEqual(failed(/did not copy anything/))
    })

    it('does not put back a sentinel it found there', async () => {
      const c = setup(`${CLIPBOARD_SENTINEL_PREFIX}left`)
      c.read('copy')
      await settle()
      expect(c.did.at(-1)).toBe('set empty')
    })

    it.each([[undefined], ['copy']] as const)('refuses more than the limit, and not the limit itself (press: %s)', async (press) => {
      const c = setup(tooBig)
      if (press) c.appCopies(tooBig)
      c.read(press)
      await settle()
      expect(c.sent).toEqual(failed(/too large to send/))
      // What the app copied stays: only the trip to the browser failed.
      expect(await c.client.getClipboard()).toBe(tooBig)
      if (press) c.appCopies(biggest)
      else c.box.text = biggest
      c.read(press)
      await settle()
      expect(c.sent.slice(1)).toEqual(data(biggest))
    })

    it('puts the original back when the key could not be pressed', async () => {
      const c = setup()
      c.adb.sendKeyEvent.mockRejectedValueOnce(new Error('adb gone'))
      c.read('copy')
      await settle()
      expect(c.sent).toEqual(failed('adb gone'))
      expect(c.did).toEqual(['set sentinel', 'clipboard:error', 'set ORIGINAL'])
    })

    it('keeps the next one waiting until the original is back', async () => {
      const c = setup()
      c.adb.sendKeyEvent.mockImplementationOnce(async () => { c.box.delay = 200 })
      c.read('copy')
      c.read()
      await settle()
      expect(c.sent).toEqual([...failed(/did not copy anything/), ...data('ORIGINAL')])
    })

    it('stops waiting for an original that does not come back', async () => {
      const c = setup()
      c.adb.sendKeyEvent.mockImplementationOnce(async () => { c.box.delay = Infinity })
      c.read('copy')
      await settle()
      over(c.clock() - CLIPBOARD_COPY_DEADLINE_MS, CLIPBOARD_RESTORE_DEADLINE_MS)
      c.write({ text: 'NEXT' })
      await settle()
      expect(c.sent.at(-1)).toMatchObject({ type: 'clipboard:write-done' })
    })

    it('answers once, and lets the next one go, when the clipboard stops answering while it is put back', async () => {
      const c = setup()
      c.client.setClipboard.mockImplementation(async (text) => {
        if (isClipboardSentinel(text)) { c.box.text = text; return }
        c.client.getClipboard.mockRejectedValueOnce(new Error('gone'))
        throw new Error('gone')
      })
      c.read('copy')
      c.read()
      await settle()
      expect(c.sent).toHaveLength(2)
      expect(c.sent[0]).toEqual(failed(/did not copy anything/)[0])
    })

    it('gives up on a key press that hangs', async () => {
      vi.useFakeTimers()
      const c = setup()
      c.adb.sendKeyEvent.mockReturnValue(new Promise(() => {}))
      c.read('copy')
      await vi.advanceTimersByTimeAsync(4_999)
      expect(c.sent).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(c.sent).toEqual(failed('copy keyevent timed out after 5000ms'))
    })
  })

  describe('a write', () => {
    it.each([[{ text: 'NEW' }, 'set NEW'], [{}, 'set empty'], [undefined, 'set empty']])('of %j is done once the device took it, and presses nothing', async (payload, set) => {
      const c = setup()
      c.write(payload)
      await settle()
      expect(c.sent).toEqual([{ type: 'clipboard:write-done', sessionId: 's1', requestId: 'w' }])
      expect(c.did).toEqual([set, 'clipboard:write-done'])
      expect(c.client.getClipboard).not.toHaveBeenCalled()
    })

    it('with a paste presses it only once the text reads back, a failed read included', async () => {
      const c = setup()
      c.box.delay = 100
      c.client.getClipboard.mockRejectedValueOnce(new Error('busy'))
      let pressedAt = -1
      c.adb.sendKeyEvent.mockImplementationOnce(async (_s, key) => { pressedAt = c.clock(); c.did.push(key) })
      c.write({ text: 'NEW', pasteAfter: true })
      await settle()
      over(pressedAt, 100)
      expect(c.adb.sendKeyEvent).toHaveBeenCalledWith(SERIAL, 'KEYCODE_PASTE')
      expect(c.did).toEqual(['set NEW', 'KEYCODE_PASTE', 'clipboard:write-done'])
    })

    it('with a paste presses nothing when the text never reads back', async () => {
      const c = setup()
      c.box.delay = Infinity
      c.write({ text: 'NEW', pasteAfter: true })
      await settle()
      expect(c.sent).toEqual(failed('The device clipboard did not accept the text', 'w'))
      expect(c.did).toEqual(['set NEW', 'clipboard:error'])
      over(c.clock(), CLIPBOARD_WRITE_DEADLINE_MS)
    })

    it('whose paste fails, or hangs, is an error and not done', async () => {
      vi.useFakeTimers()
      const c = setup()
      c.adb.sendKeyEvent.mockRejectedValueOnce(new Error('adb gone')).mockReturnValueOnce(new Promise(() => {}))
      c.write({ text: 'NEW', pasteAfter: true })
      await vi.advanceTimersByTimeAsync(0)
      expect(c.sent).toEqual(failed('adb gone', 'w'))
      c.write({ text: 'NEW', pasteAfter: true })
      await vi.advanceTimersByTimeAsync(5_000)
      expect(c.sent.slice(1)).toEqual(failed('paste keyevent timed out after 5000ms', 'w'))
    })

    it('over the limit, or refused by the device, is an error', async () => {
      const c = setup()
      c.write({ text: tooBig })
      expect(c.sent).toEqual(failed(/too large \(max/, 'w'))
      expect(c.client.setClipboard).not.toHaveBeenCalled()
      c.write({ text: biggest })
      await settle()
      expect(c.sent[1]).toMatchObject({ type: 'clipboard:write-done' })
      c.client.setClipboard.mockRejectedValueOnce(new Error('UNAVAILABLE'))
      c.write({ text: 'NEW' })
      await settle()
      expect(c.sent.slice(2)).toEqual(failed('UNAVAILABLE', 'w'))
    })
  })

  it('without the gRPC backend only the press waits its turn, and only a read presses', async () => {
    const c = setup(), key = held()
    c.adb.sendKeyEvent.mockImplementationOnce(() => key.wait)
    c.read('copy')
    c.session.backend = { grpcClient: null }
    c.read('cut')
    c.read()
    c.write({ text: 'NEW', pasteAfter: true })
    await settle()
    expect(c.sent).toEqual([...failed(/gRPC backend/, 'r', true), ...failed(/gRPC backend/, 'w', true)])
    expect(c.adb.sendKeyEvent).toHaveBeenCalledTimes(1)
    c.box.text = 'COPIED'
    key.open()
    await settle()
    expect(c.sent.slice(2)).toEqual([...data('COPIED'), ...failed(/gRPC backend/, 'r', true)])
    expect(c.adb.sendKeyEvent.mock.calls.map(([, k]) => k)).toEqual(['KEYCODE_COPY', 'KEYCODE_CUT'])
  })

  it('a request keeps the clipboard it was asked on, and another device does not wait for it', async () => {
    const c = setup(), other = setup(), key = held()
    c.adb.sendKeyEvent.mockImplementationOnce(() => key.wait)
    c.read('copy')
    c.write({ text: 'NEW' })
    c.read(undefined, { deviceId: 'd2', backend: { grpcClient: other.client } })
    c.session.backend = { grpcClient: other.client }
    await settle()
    expect(c.sent).toEqual(data('ORIGINAL'))
    c.box.text = 'COPIED'
    key.open()
    await settle()
    expect(c.sent.slice(1)).toEqual([...data('COPIED'), { type: 'clipboard:write-done', sessionId: 's1', requestId: 'w' }])
    expect(await c.client.getClipboard()).toBe('NEW')
    expect(other.client.setClipboard).not.toHaveBeenCalled()
  })

  describe('a clear for a run', () => {
    it('is over once the clipboard reads back empty, a failed read included', async () => {
      const c = setup()
      c.box.delay = 100
      c.client.getClipboard.mockRejectedValueOnce(new Error('busy'))
      await c.clear()
      over(c.clock(), 100)
      expect(c.did).toEqual(['set empty'])
    })

    it('fails when the clipboard does not take it', async () => {
      const c = setup()
      c.box.delay = Infinity
      await expect(c.clear()).rejects.toThrow('did not take the clear')
      over(c.clock(), CLIPBOARD_WRITE_DEADLINE_MS)
    })

    it('waits its turn', async () => {
      const c = setup(), key = held()
      c.adb.sendKeyEvent.mockImplementationOnce(() => key.wait)
      c.read('copy')
      const cleared = c.clear()
      await settle()
      expect(c.did).toEqual(['set sentinel'])
      c.box.text = 'COPIED'
      key.open()
      await cleared
      expect(c.did).toEqual(['set sentinel', 'clipboard:data', 'set empty'])
    })

    it('clears nothing when the run stopped before its turn', async () => {
      const c = setup()
      await expect(c.clear(1_000, () => true)).rejects.toThrow('busy for the whole reset')
      expect(c.did).toEqual([])
    })

    it('clears nothing when its turn comes after it gave up', async () => {
      vi.useFakeTimers()
      const c = setup(), key = held()
      c.adb.sendKeyEvent.mockImplementationOnce(() => key.wait)
      c.read('copy')
      const cleared = expect(c.clear(1_000)).rejects.toThrow('clipboard clear timed out after 1000ms')
      await vi.advanceTimersByTimeAsync(1_000)
      await cleared
      c.box.text = 'COPIED'
      key.open()
      await vi.advanceTimersByTimeAsync(0)
      expect(c.sent).toEqual(data('COPIED'))
      expect(c.did).not.toContain('set empty')
    })
  })
})
