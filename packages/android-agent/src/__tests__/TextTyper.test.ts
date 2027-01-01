import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentControlOutbound } from '@tapflowio/protocol'
import type { AdbWrapper } from '../AdbWrapper'
import { TextTyper } from '../TextTyper'

// What each answer of the set becomes, and what the log is told. Over the relay: `AndroidAgent.test.ts` ("input — type").

const SERIAL = 'emulator-5554'
type Set = Awaited<ReturnType<AdbWrapper['setFocusedText']>>

function setup(result: Set = 'ok') {
  const sent: AgentControlOutbound[] = []
  const adb = {
    getSerial: vi.fn((_deviceId: string): string | undefined => SERIAL),
    setFocusedText: vi.fn(async (_serial: string, _text: string): Promise<Set> => result),
    inputText: vi.fn(async (_serial: string, _text: string) => {}),
  }
  const typer = new TextTyper({ adb, send: (m) => { sent.push(m) } })
  return { sent, adb, type: async (payload: unknown, deviceId: string | null = 'd1') => { typer.type(deviceId ?? undefined, { sessionId: 's1', requestId: 'r1', payload }); await new Promise((r) => setTimeout(r, 0)) } }
}
const done = [{ type: 'input:type-done', sessionId: 's1', requestId: 'r1' }]
const failed = (message: unknown) => [{ type: 'input:type-error', sessionId: 's1', requestId: 'r1', message }]

describe('TextTyper', () => {
  let logs: Array<ReturnType<typeof vi.spyOn>>
  const logged = () => logs.flatMap((l) => l.mock.calls.flat()).map(String).join(' ')
  beforeEach(() => { logs = (['log', 'warn', 'error'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {})) })
  afterEach(() => { vi.restoreAllMocks() })

  it('sets the text on the session\'s device', async () => {
    const t = setup()
    await t.type({ text: '안녕' })
    expect(t.adb.getSerial).toHaveBeenCalledWith('d1')
    expect(t.adb.setFocusedText).toHaveBeenCalledWith(SERIAL, '안녕')
    expect(t.adb.inputText).not.toHaveBeenCalled()
    expect(t.sent).toEqual(done)
  })

  it.each([[undefined], [null], [{}], [{ text: '' }]])('answers done for %j and asks the device nothing', async (payload) => {
    const t = setup()
    await t.type(payload)
    expect(t.sent).toEqual(done)
    expect(t.adb.setFocusedText).not.toHaveBeenCalled()
  })

  it('answers an error with no device, even for no text', async () => {
    const t = setup()
    t.adb.getSerial.mockReturnValue(undefined)
    await t.type({ text: '' })
    expect(t.sent).toEqual(failed('No booted device'))
    expect(t.adb.setFocusedText).not.toHaveBeenCalled()
  })

  it('answers an error for a session the agent does not hold', async () => {
    const t = setup()
    await t.type({ text: 'a' }, null)
    expect(t.sent).toEqual(failed('No booted device'))
    expect(t.adb.getSerial).not.toHaveBeenCalled()
  })

  it('passes a field that changed the text, and says so in the log without it', async () => {
    const t = setup('transformed')
    await t.type({ text: 'hunter2' })
    expect(t.sent).toEqual(done)
    expect(t.adb.inputText).not.toHaveBeenCalled()
    expect(logged()).toContain('the field changed the text as it took it')
    expect(logged()).not.toContain('hunter2')
  })

  it.each([
    ['refused', 'The focused text field did not take the text'],
    ['rejected', 'The focused text field did not take the text'],
    ['cannot-append-secure', 'Text cannot be added to a password field that already holds some: clear it, or replace what it holds'],
    ['failed', 'The focused text field could not be read or set'],
  ] as const)('fails on %s with its own reason, and never puts the text in argv or the log', async (result, message) => {
    const t = setup(result)
    await t.type({ text: 'hunter2' })
    expect(t.sent).toEqual(failed(message))
    expect(t.adb.inputText).not.toHaveBeenCalled()
    expect(logged()).toContain('input:type failed')
    expect(logged()).not.toContain('hunter2')
  })

  it.each(['no-focus', 'unavailable'] as const)('types printable ASCII through the keyboard on %s, and says why in the log without it', async (result) => {
    const t = setup(result)
    await t.type({ text: ' hunter2~' })
    expect(t.adb.inputText).toHaveBeenCalledWith(SERIAL, ' hunter2~')
    expect(t.sent).toEqual(done)
    expect(logged()).toContain(`typed with adb input text (${result})`)
    expect(logged()).not.toContain('hunter2')
  })

  it.each([
    ['no-focus', 'No text field has focus, and text other than ASCII cannot be typed without one'],
    ['unavailable', 'Text other than ASCII could not be set on this device'],
  ] as const)('fails other text on %s, wherever it is in the text', async (result, message) => {
    for (const text of ['비밀', 'a비', '비a', 'a\n', '\ta']) {
      const t = setup(result)
      await t.type({ text })
      expect(t.sent).toEqual(failed(message))
      expect(t.adb.inputText).not.toHaveBeenCalled()
    }
  })

  it('answers what a failed command said, an Error or not', async () => {
    const t = setup('no-focus')
    t.adb.inputText.mockRejectedValueOnce(new Error('adb input text failed (exit 1)'))
    await t.type({ text: 'a' })
    t.adb.setFocusedText.mockRejectedValueOnce('gone')
    await t.type({ text: 'a' })
    expect(t.sent).toEqual([...failed('adb input text failed (exit 1)'), ...failed('gone')])
  })
})
