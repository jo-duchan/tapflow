import { describe, expect, it, vi } from 'vitest'
import type { AgentControlOutbound } from '@tapflowio/protocol'
import { GboardLanguage } from '../GboardLanguage'

// Each way a request ends, and how often the keyboard is turned. Over the relay: `AndroidAgent.test.ts` ("device:keyboard-set").

const SERIAL = 'emulator-5554'

/** A keyboard set up with `languages`, in the first of them. */
function setup(...languages: Array<string | undefined>) {
  let at = 0, slept = 0
  const sent: AgentControlOutbound[] = []
  const did: string[] = []
  const adb = {
    getSerial: vi.fn((_deviceId: string): string | undefined => SERIAL),
    imeWindow: vi.fn(async (_serial: string): Promise<{ shown: boolean } | null> => ({ shown: true })),
    readFocused: vi.fn(async (_serial: string): Promise<{ language?: string } | null> => { did.push('read'); return { language: languages[at] } }),
    sendKeyCombination: vi.fn(async (_serial: string, keys: string[]) => { did.push(keys.join('+')); at = (at + 1) % languages.length; return true }),
  }
  const gboard = new GboardLanguage({ adb: adb as never, send: (m) => { sent.push(m) } }, async (ms) => { did.push('wait'); slept += ms })
  return {
    adb, sent, did, slept: () => slept,
    set: async (payload: unknown, deviceId: string | null = 'd1') => { gboard.set(deviceId ?? undefined, { sessionId: 's1', requestId: 'r1', payload }); await new Promise((r) => setTimeout(r, 0)) },
  }
}
const done = [{ type: 'device:keyboard-set-done', sessionId: 's1', requestId: 'r1' }]
const failed = (reason: string, message: string) => [{ type: 'device:keyboard-set-error', sessionId: 's1', requestId: 'r1', reason, message }]

describe('GboardLanguage', () => {
  it('presses nothing when the keyboard is in that language already', async () => {
    const k = setup('en', 'ko')
    await k.set({ keyboard: 'en' })
    expect(k.sent).toEqual(done)
    expect(k.did).toEqual(['read'])
    for (const ask of [k.adb.imeWindow, k.adb.readFocused]) expect(ask).toHaveBeenCalledWith(SERIAL)
    expect(k.adb.getSerial).toHaveBeenCalledWith('d1')
  })

  it('turns it one at a time, letting each settle before it is read', async () => {
    const k = setup('en', 'es', 'ko')
    await k.set({ keyboard: 'ko' })
    expect(k.sent).toEqual(done)
    expect(k.did).toEqual(['read', '59+62', 'wait', 'read', '59+62', 'wait', 'read'])
    expect(k.adb.sendKeyCombination).toHaveBeenCalledWith(SERIAL, ['59', '62'])
    expect(k.slept()).toBe(600)
  })

  it('gives up once it comes round to where it started', async () => {
    const k = setup('en', 'ko')
    await k.set({ keyboard: 'fr' })
    expect(k.sent).toEqual(failed('failed', 'The keyboard does not offer fr'))
    expect(k.adb.sendKeyCombination).toHaveBeenCalledTimes(2)
  })

  it('turns a keyboard with many languages eight times at most, and takes the eighth', async () => {
    const many = Array.from({ length: 20 }, (_, i) => `l${i}`)
    const eighth = setup(...many)
    await eighth.set({ keyboard: 'l8' })
    expect(eighth.sent).toEqual(done)
    const ninth = setup(...many)
    await ninth.set({ keyboard: 'l9' })
    expect(ninth.sent).toEqual(failed('failed', 'The keyboard does not offer l9'))
    expect(ninth.adb.sendKeyCombination).toHaveBeenCalledTimes(8)
  })

  it.each([
    ['the first read fails', (k: ReturnType<typeof setup>) => k.adb.readFocused.mockRejectedValue(new Error('gone')), 0],
    ['the reader cannot run', (k: ReturnType<typeof setup>) => k.adb.readFocused.mockResolvedValue(null), 0],
    ['the read after a turn fails', (k: ReturnType<typeof setup>) => k.adb.readFocused.mockResolvedValueOnce({ language: 'en' }).mockRejectedValue(new Error('gone')), 1],
  ])('says the language could not be read when %s, and turns no further', async (_what, lose, turns) => {
    const k = setup('en', 'ko')
    lose(k)
    await k.set({ keyboard: 'ko' })
    expect(k.sent).toEqual(failed('failed', 'The keyboard\'s language could not be read'))
    expect(k.adb.sendKeyCombination).toHaveBeenCalledTimes(turns)
  })

  it('needs a device that can hold keys together', async () => {
    const k = setup('en', 'ko')
    k.adb.sendKeyCombination.mockResolvedValue(false)
    await k.set({ keyboard: 'ko' })
    expect(k.sent).toEqual(failed('unsupported', 'Switching the keyboard language needs Android 13 or later'))
    expect(k.adb.sendKeyCombination).toHaveBeenCalledTimes(1)
  })

  it.each([[{ shown: false }], [null]])('needs the keyboard up (%j)', async (window) => {
    const k = setup('en', 'ko')
    k.adb.imeWindow.mockResolvedValue(window)
    await k.set({ keyboard: 'en' })
    expect(k.sent).toEqual(failed('keyboard-hidden', 'The keyboard is not up, so its language cannot be read'))
    expect(k.did).toEqual([])
  })

  it.each([[undefined], [null], [{}]])('needs a language named (%j)', async (payload) => {
    const k = setup('en', 'ko')
    await k.set(payload)
    expect(k.sent).toEqual(failed('unsupported', 'Android sets the keyboard language only to a named one'))
    expect(k.adb.imeWindow).not.toHaveBeenCalled()
  })

  it('answers an error with no session, or no device', async () => {
    const k = setup('en')
    await k.set({ keyboard: 'en' }, null)
    expect(k.adb.getSerial).not.toHaveBeenCalled()
    k.adb.getSerial.mockReturnValue(undefined)
    await k.set({ keyboard: 'en' })
    expect(k.sent).toEqual([...failed('failed', 'No booted device'), ...failed('failed', 'No booted device')])
    expect(k.adb.imeWindow).not.toHaveBeenCalled()
  })

  it('answers what a failed command said, an Error or not', async () => {
    const k = setup('en', 'ko')
    k.adb.sendKeyCombination.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce('gone')
    await k.set({ keyboard: 'ko' })
    await k.set({ keyboard: 'ko' })
    expect(k.sent).toEqual([...failed('failed', 'offline'), ...failed('failed', 'gone')])
  })
})
