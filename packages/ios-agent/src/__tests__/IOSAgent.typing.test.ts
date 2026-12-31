import { describe, it, expect, vi, afterEach } from 'vitest'
import { PlatformError, CLIPBOARD_POLL_MS, CLIPBOARD_RESTORE_DEADLINE_MS } from '@tapflowio/agent-core'
import type { AgentControlOutbound } from '@tapflowio/protocol'
import { IOSAgent } from '../IOSAgent'
import type { AppObserver, InsertOutcome, ObserverRead } from '../AppObserver'
import type { AppUnderTest } from '../AppUnderTest'
import type { InAppReader } from '../InAppReader'
import { APP_READY_WAIT_MS } from '../pasteConfirm'
import type { SimctlWrapper } from '../SimctlWrapper'

// `input:type` through `handleRelayMessage`, with no socket. Where the text goes for each answer of the app is in
// `IOSAgent.test.ts`; this is the input channel, the soft keyboard, the waits and what one type leaves for the next.

interface Channel { sendKey: (usage: number, modifiers?: number) => boolean }
interface Input { deviceId: string; touchHelper: Channel | null; softKeyboardVisible: boolean; ensure(): void }
interface State { sessionId: string; deviceId: string; input: Input }
interface Internals {
  deviceStates: Map<string, State>
  handleRelayMessage(msg: Record<string, unknown>): void
  sendMsg(msg: AgentControlOutbound): void
  app: AppUnderTest
  inApp: { insertArmed: Set<string>; markLaunched: InAppReader['markLaunched'] }
}

const APP = 'dev.tapflow.sample'
const V = 0x19
const MARKER = 0x6f
const field = (value: string, insert = false): ObserverRead => ({
  kind: 'answer', keyboard: null, insert,
  field: { identifier: 'email', placeholder: '', frame: { x: 0, y: 0, width: 100, height: 30 }, value },
})
const NO_FOCUS: ObserverRead = { kind: 'answer', keyboard: null, field: { reason: 'no-focus' }, insert: true }
const INSERTED: InsertOutcome = { kind: 'answered', result: 'inserted', landed: 'exact' }

/** A booted device whose app, once `launch`ed, answers `read` and takes text as `insert` says. Its clock moves only when
 *  the typing sleeps. */
function setup() {
  const clock = { t: 0 }
  const log: string[] = []
  const box = { text: 'ORIGINAL' }
  const simctl = {
    getPasteboard: vi.fn(async () => box.text),
    setPasteboard: vi.fn(async (_udid: string, text: string) => { log.push(`set ${text} @${clock.t}`); box.text = text }),
    hideSoftwareKeyboard: vi.fn(async () => { log.push('hide') }),
  }
  const observer = {
    read: vi.fn(async (): Promise<ObserverRead> => field('')),
    insert: vi.fn(async (...[, , , , , signal]: Parameters<AppObserver['insert']>): Promise<InsertOutcome> => { signal(); return INSERTED }),
    startedIn: vi.fn(async () => true),
  }
  const agent = new IOSAgent({
    appObserver: observer as unknown as AppObserver,
    pasteTiming: { now: () => clock.t, sleep: async (ms) => { clock.t += ms } },
  }, simctl as unknown as SimctlWrapper)
  const internals = agent as unknown as Internals
  const sent: AgentControlOutbound[] = []
  internals.sendMsg = (msg) => { sent.push(msg) }
  const channel = { sendKey: vi.fn((usage: number) => { log.push(`key ${usage}`); return true }) }
  const state: State = { sessionId: 's1', deviceId: 'dev-1', input: { deviceId: 'dev-1', touchHelper: channel, softKeyboardVisible: false, ensure: () => {} } }
  internals.deviceStates.set('s1', state)
  return {
    clock, log, box, simctl, observer, internals, sent, channel, state,
    launch: () => { internals.app.markLaunched('dev-1', APP) },
    /** Sends one `input:type` and resolves with its answer. */
    async type(text = 'TEXT', over: Record<string, unknown> = {}) {
      const before = sent.length
      internals.handleRelayMessage({ type: 'input:type', sessionId: 's1', requestId: `r${before}`, payload: { text }, ...over })
      await vi.waitFor(() => expect(sent.length).toBe(before + 1))
      return sent[before]!
    },
  }
}

describe('IOSAgent typing', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('answers for a session with no device', async () => {
    const s = setup()
    expect(await s.type('TEXT', { sessionId: 'gone' })).toEqual(
      { type: 'input:type-error', sessionId: 'gone', requestId: 'r0', message: 'No booted device' })
  })

  it('answers for a device whose input channel does not start, touching nothing', async () => {
    const s = setup()
    s.state.input.touchHelper = null
    expect(await s.type()).toEqual({ type: 'input:type-error', sessionId: 's1', requestId: 'r0', message: 'No booted device' })
    expect(s.simctl.getPasteboard).not.toHaveBeenCalled()
    expect(s.log).toEqual([])
  })

  it('starts the input channel a reconnect left the device without', async () => {
    const s = setup()
    s.state.input.touchHelper = null
    s.state.input.ensure = () => { s.state.input.touchHelper ??= s.channel }
    expect((await s.type()).type).toBe('input:type-done')
    expect(s.channel.sendKey).toHaveBeenCalledExactlyOnceWith(V, 0x08)
  })

  it('drops a request with no id to answer', async () => {
    const s = setup()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    s.internals.handleRelayMessage({ type: 'input:type', sessionId: 's1', payload: { text: 'DROPPED' } })
    // Behind it in the device's queue, had it been taken.
    await s.type('NEXT')
    expect(s.sent).toHaveLength(1)
    expect(s.log.join()).not.toContain('DROPPED')
  })

  it('answers done for empty text without touching the device', async () => {
    const s = setup()
    s.launch()
    expect((await s.type('')).type).toBe('input:type-done')
    expect(s.observer.read).not.toHaveBeenCalled()
    expect(s.simctl.getPasteboard).not.toHaveBeenCalled()
    expect(s.log).toEqual([])
  })

  it('pastes with no app known: asks nobody, and gives the paste its time before the pasteboard is put back', async () => {
    const s = setup()
    expect((await s.type()).type).toBe('input:type-done')
    expect(s.log).toEqual(['set TEXT @0', `key ${V}`, 'set ORIGINAL @100'])
    expect(s.observer.read).not.toHaveBeenCalled()
  })

  it('empties the pasteboard once the restore has not read back in time, on the clock it was given', async () => {
    const s = setup()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    s.simctl.getPasteboard.mockResolvedValueOnce('ORIGINAL').mockRejectedValue(new PlatformError('pbpaste failed'))
    expect((await s.type()).type).toBe('input:type-done')
    expect(s.box.text).toBe('')
    expect(s.clock.t).toBeGreaterThanOrEqual(100 + CLIPBOARD_RESTORE_DEADLINE_MS)
    expect(s.clock.t).toBeLessThanOrEqual(100 + CLIPBOARD_RESTORE_DEADLINE_MS + CLIPBOARD_POLL_MS)
  })

  it.each([
    ['a paste', false, V],
    ['an insert', true, MARKER],
  ])('hides the soft keyboard once, before the key of %s, and goes on when hiding fails', async (_name, inserts, usage) => {
    const s = setup()
    if (inserts) { s.launch(); s.observer.read.mockResolvedValue(field('', true)) }
    s.state.input.softKeyboardVisible = true
    s.simctl.hideSoftwareKeyboard.mockImplementation(async () => { s.log.push('hide'); throw new PlatformError('hide failed') })
    expect((await s.type()).type).toBe('input:type-done')
    expect((await s.type()).type).toBe('input:type-done')
    expect(s.log.filter((l) => !l.startsWith('set'))).toEqual(['hide', `key ${usage}`, `key ${usage}`])
  })

  it.each([
    ['taken', () => true, true],
    ['dropped', () => false, false],
  ])('tells the insert whether its marker key was %s', async (_name, sendKey, signalled) => {
    const s = setup()
    s.launch()
    s.observer.read.mockResolvedValue(field('', true))
    s.channel.sendKey.mockImplementation(sendKey)
    let said: boolean | undefined
    s.observer.insert.mockImplementation(async (...[, , , , , signal]) => { said = signal(); return INSERTED })
    await s.type()
    expect(said).toBe(signalled)
  })

  it('does not take an insert the app did not say landed for typed', async () => {
    const s = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    s.launch()
    s.observer.read.mockResolvedValue(field('', true))
    s.observer.insert.mockResolvedValue({ kind: 'answered', result: 'inserted' })
    expect(await s.type()).toMatchObject({ type: 'input:type-error', reason: 'unconfirmed' })
    expect(s.simctl.setPasteboard).not.toHaveBeenCalled()
  })

  it('waits about a second for a field to take focus, no longer', async () => {
    const s = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    s.launch()
    s.observer.read.mockResolvedValue(NO_FOCUS)
    expect(await s.type()).toMatchObject({ type: 'input:type-error', reason: 'unconfirmed' })
    expect(s.clock.t).toBe(1_000)
  })

  it('pastes into a silent app when what it started with cannot be read', async () => {
    const s = setup()
    s.launch()
    s.internals.inApp.insertArmed.add('dev-1')
    s.internals.inApp.markLaunched('dev-1', APP, 42)
    s.observer.startedIn.mockRejectedValue(new Error('unreadable'))
    s.observer.read.mockResolvedValueOnce({ kind: 'silent' }).mockResolvedValueOnce(field('')).mockResolvedValue(field('TEXT'))
    expect((await s.type()).type).toBe('input:type-done')
    expect(s.observer.startedIn).toHaveBeenCalledWith('dev-1', APP, 42)
    expect(s.observer.insert).not.toHaveBeenCalled()
    expect(s.channel.sendKey).toHaveBeenCalledExactlyOnceWith(V, 0x08)
  })

  it('waits again for an app it had given up on, once that app answers a type', async () => {
    const s = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    s.launch()
    s.observer.read.mockResolvedValue({ kind: 'silent' })
    const spent = async () => { const from = s.clock.t; await s.type(); return s.clock.t - from }
    expect(await spent()).toBeGreaterThanOrEqual(APP_READY_WAIT_MS)
    expect(await spent()).toBeLessThan(APP_READY_WAIT_MS)
    s.observer.read.mockResolvedValueOnce(field('')).mockResolvedValueOnce(field('')).mockResolvedValueOnce(field('TEXT'))
    await s.type()
    expect(await spent()).toBeGreaterThanOrEqual(APP_READY_WAIT_MS)
  })

  // Routine for a one-time-code field, so it is not an error in the log of whoever runs the agent.
  it.each([
    ['a field that refuses paste', (s: ReturnType<typeof setup>) => {
      const read = field('') as Extract<ObserverRead, { kind: 'answer' }>
      s.observer.read.mockResolvedValue({ ...read, field: { ...(read.field as object), paste: false, pasteboardHasText: true } })
    }, 'field-refused', 'log'],
    ['an app whose input rules refuse the text', (s: ReturnType<typeof setup>) => {
      s.observer.read.mockResolvedValue(field('', true))
      s.observer.insert.mockResolvedValue({ kind: 'answered', result: 'refused' })
    }, 'input-rejected', 'log'],
    ['a paste that could not be sent', (s: ReturnType<typeof setup>) => { s.channel.sendKey.mockReturnValue(false) }, undefined, 'error'],
  ] as const)('logs %s where it belongs', async (_name, arrange, reason, level) => {
    const s = setup()
    const lines = { log: vi.spyOn(console, 'log').mockImplementation(() => {}), error: vi.spyOn(console, 'error').mockImplementation(() => {}) }
    s.launch()
    arrange(s)
    const answer = await s.type()
    expect(answer).toMatchObject({ type: 'input:type-error' })
    expect((answer as { reason?: string }).reason).toBe(reason)
    const typing = (l: 'log' | 'error') => lines[l].mock.calls.filter((c) => c.join(' ').includes('input:type')).length
    expect({ log: typing('log'), error: typing('error') }).toEqual({ log: level === 'log' ? 1 : 0, error: level === 'error' ? 1 : 0 })
  })
})
