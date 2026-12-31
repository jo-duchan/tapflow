import { describe, it, expect, vi } from 'vitest'
import {
  PlatformError, isClipboardSentinel,
  CLIPBOARD_COPY_DEADLINE_MS, CLIPBOARD_POLL_MS, CLIPBOARD_RESTORE_DEADLINE_MS, CLIPBOARD_WRITE_DEADLINE_MS,
} from '@tapflowio/agent-core'
import type { ClipboardReply } from '@tapflowio/protocol'
import { DeviceClipboard } from '../DeviceClipboard'
import type { KeyboardDevice } from '../InputChannel'

// The waits, on a clock that moves only when the class sleeps. What a request does through the agent is in
// `IOSAgent.clipboard.test.ts`.
function setup(initial = 'ORIGINAL') {
  let time = 0
  const box = { text: initial }
  const sent: ClipboardReply[] = []
  const simctl = {
    getPasteboard: vi.fn(async () => box.text),
    setPasteboard: vi.fn(async (_udid: string, text: string) => { box.text = text }),
    hideSoftwareKeyboard: vi.fn(async () => {}),
  }
  const sendKey = vi.fn((_usage: number, _modifiers?: number) => true)
  const device: KeyboardDevice = { deviceId: 'dev-1', touchHelper: { sendKey }, softKeyboardVisible: false }
  const clipboard = new DeviceClipboard({ simctl, send: (reply) => { sent.push(reply) }, ensureInput: () => {} }, {
    now: () => time,
    sleep: async (ms) => { time += ms },
  })
  return {
    box, sent, simctl, sendKey,
    clock: () => time,
    copy: () => clipboard.read(device, { type: 'clipboard:read', sessionId: 's1', requestId: 'r', payload: { press: 'copy' } }),
    paste: () => clipboard.write(device, { type: 'clipboard:write', sessionId: 's1', requestId: 'w', payload: { text: 'TEXT', pasteAfter: true } }),
    /** Resolves once everything started so far is over, clean-up included. */
    idle: () => clipboard.exclusive('dev-1', async () => {}),
  }
}

const failed = (message: string, requestId = 'r') => [{ type: 'clipboard:error', sessionId: 's1', requestId, message }]
const past = (deadline: number) => [deadline, deadline + CLIPBOARD_POLL_MS] as const

describe('DeviceClipboard', () => {
  it('presses copy only once the sentinel reads back, and gives up when it never does', async () => {
    const c = setup()
    c.simctl.setPasteboard.mockResolvedValueOnce(undefined)   // accepted, never applied
    c.copy()
    await c.idle()
    expect(c.sent).toEqual(failed('The device clipboard did not respond'))
    expect(c.sendKey).not.toHaveBeenCalled()
    const [least, most] = past(CLIPBOARD_WRITE_DEADLINE_MS)
    expect(c.clock()).toBeGreaterThanOrEqual(least)
    expect(c.clock()).toBeLessThanOrEqual(most)
  })

  it('puts the pasteboard back when the app copied nothing in time', async () => {
    const c = setup()
    c.copy()
    await c.idle()
    expect(c.sent).toEqual(failed('The device did not copy anything — is something selected?'))
    expect(c.clock()).toBeGreaterThanOrEqual(CLIPBOARD_COPY_DEADLINE_MS)
    expect(c.box.text).toBe('ORIGINAL')
  })

  it.each(['rejects', 'is never applied'])('answers once, and lets the next operation run, when the restore %s', async (how) => {
    const c = setup()
    c.simctl.setPasteboard.mockImplementation(async (_udid, text) => {
      if (isClipboardSentinel(text)) c.box.text = text
      else if (how === 'rejects') throw new PlatformError('pbcopy failed')
    })
    c.copy()
    await c.idle()
    expect(c.sent).toEqual(failed('The device did not copy anything — is something selected?'))
    const [least, most] = past(CLIPBOARD_COPY_DEADLINE_MS + CLIPBOARD_RESTORE_DEADLINE_MS)
    expect(c.clock()).toBeGreaterThanOrEqual(least)
    expect(c.clock()).toBeLessThanOrEqual(most + CLIPBOARD_POLL_MS)
  })

  it('answers once when the restore cannot be read back', async () => {
    const c = setup()
    c.simctl.setPasteboard.mockImplementation(async (_udid, text) => {
      c.box.text = text
      if (!isClipboardSentinel(text)) c.simctl.getPasteboard.mockRejectedValue(new PlatformError('pbpaste failed'))
    })
    c.copy()
    await c.idle()
    expect(c.sent).toEqual(failed('The device did not copy anything — is something selected?'))
  })

  it('presses paste only once the text reads back, through a read that fails', async () => {
    const c = setup()
    c.simctl.getPasteboard.mockRejectedValueOnce(new PlatformError('pbpaste failed')).mockResolvedValueOnce('ORIGINAL')
    c.sendKey.mockImplementation(() => { expect(c.simctl.getPasteboard).toHaveBeenCalledTimes(3); return true })
    c.paste()
    await c.idle()
    expect(c.sent).toEqual([{ type: 'clipboard:write-done', sessionId: 's1', requestId: 'w' }])
    expect(c.sendKey).toHaveBeenCalledTimes(1)
  })

  it('does not press paste when the text never reads back', async () => {
    const c = setup()
    c.simctl.setPasteboard.mockResolvedValue(undefined)
    c.paste()
    await c.idle()
    expect(c.sent).toEqual(failed('The device clipboard did not accept the text', 'w'))
    expect(c.sendKey).not.toHaveBeenCalled()
    const [least, most] = past(CLIPBOARD_WRITE_DEADLINE_MS)
    expect(c.clock()).toBeGreaterThanOrEqual(least)
    expect(c.clock()).toBeLessThanOrEqual(most)
  })
})
