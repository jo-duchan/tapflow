import { describe, it, expect, vi, afterEach } from 'vitest'
import { PlatformError, MAX_CLIPBOARD_BYTES, isClipboardSentinel } from '@tapflowio/agent-core'
import type { AgentControlOutbound, ClipboardError } from '@tapflowio/protocol'
import { IOSAgent } from '../IOSAgent'
import { ClipboardTooLargeError, type SimctlWrapper } from '../SimctlWrapper'

// Socket-free unit tests for IOSAgent's clipboard bridge and #421 fallback-in-queue semantics.
// Driving `handleRelayMessage` directly avoids binding a RelayServer port while still exercising
// the real per-device clipboardQueue, sentinel handshake, restore path, and fallback chord press.

interface MockTouchHelper {
  sendKey: ReturnType<typeof vi.fn<(usage: number, modifiers?: number) => boolean>>
}

interface TestDeviceState {
  sessionId: string
  deviceId: string
  touchHelper: MockTouchHelper | null
  softKeyboardVisible: boolean
}

interface AgentInternals {
  deviceStates: Map<string, TestDeviceState>
  handleRelayMessage(msg: Record<string, unknown>): void
  sendMsg(msg: AgentControlOutbound): void
  ensureTouchHelper(state: TestDeviceState): void
}

function makeHarness(opts: { initialPasteboard?: string; touchHelper?: MockTouchHelper | null; softKeyboardVisible?: boolean } = {}) {
  let pasteboard = opts.initialPasteboard ?? ''
  const getPasteboard = vi.fn<(deviceId: string) => Promise<string>>(async () => pasteboard)
  const setPasteboard = vi.fn<(deviceId: string, text: string) => Promise<void>>(async (_d, text) => {
    pasteboard = text
  })
  const hideSoftwareKeyboard = vi.fn<(deviceId: string) => Promise<void>>(async () => {})
  const simctl = {
    getPasteboard,
    setPasteboard,
    hideSoftwareKeyboard,
  } as unknown as SimctlWrapper

  const agent = new IOSAgent({}, simctl)
  const internals = agent as unknown as AgentInternals
  const sent: AgentControlOutbound[] = []
  internals.sendMsg = (msg) => { sent.push(msg) }

  const touchHelper: MockTouchHelper | null = opts.touchHelper === undefined
    ? { sendKey: vi.fn(() => true) }
    : opts.touchHelper

  const state: TestDeviceState = {
    sessionId: 's1',
    deviceId: 'dev-1',
    touchHelper,
    softKeyboardVisible: opts.softKeyboardVisible ?? false,
  }
  internals.deviceStates.set('s1', state)

  const dispatch = (msg: Record<string, unknown>) => internals.handleRelayMessage(msg)
  const errors = () => sent.filter((m): m is ClipboardError => m.type === 'clipboard:error')
  const readPasteboard = () => pasteboard
  const writePasteboard = (v: string) => { pasteboard = v }

  return {
    agent, internals, simctl, getPasteboard, setPasteboard, hideSoftwareKeyboard,
    touchHelper, state, sent, errors, dispatch, readPasteboard, writePasteboard,
  }
}

describe('IOSAgent clipboard fallback in queue (#421)', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('presses Cmd+C inside the queue and hides a visible soft keyboard when reading the original fails', async () => {
    const h = makeHarness({ softKeyboardVisible: true })
    const order: string[] = []
    h.hideSoftwareKeyboard.mockImplementation(async () => { order.push('hide-kb') })
    h.getPasteboard.mockImplementation(async () => {
      order.push('get-original')
      throw new PlatformError('simctl pbpaste timed out')
    })
    h.touchHelper!.sendKey.mockImplementation(() => { order.push('fallback-chord'); return true })

    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'r1', payload: { press: 'copy' } })
    await vi.waitFor(() => expect(h.errors()).toHaveLength(1))

    expect(h.errors()[0]).toEqual({
      type: 'clipboard:error',
      sessionId: 's1',
      requestId: 'r1',
      message: 'simctl pbpaste timed out',
    })
    expect('payload' in h.errors()[0]!).toBe(false)
    expect(h.touchHelper!.sendKey).toHaveBeenCalledTimes(1)
    expect(h.touchHelper!.sendKey).toHaveBeenCalledWith(0x06, 0x08) // KeyC + MetaLeft
    expect(order).toEqual(['hide-kb', 'get-original', 'fallback-chord'])
    expect(h.setPasteboard).not.toHaveBeenCalled()
  })

  it('presses Cmd+X for press:cut when reading the original fails (including ClipboardTooLargeError)', async () => {
    const h = makeHarness()
    h.getPasteboard.mockRejectedValue(new ClipboardTooLargeError('stdout maxBuffer length exceeded'))

    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'r-cut', payload: { press: 'cut' } })
    await vi.waitFor(() => expect(h.errors()).toHaveLength(1))

    expect(h.errors()[0]!.message).toContain('maxBuffer')
    expect(h.errors()[0]!.payload).toBeUndefined()
    expect(h.touchHelper!.sendKey).toHaveBeenCalledTimes(1)
    expect(h.touchHelper!.sendKey).toHaveBeenCalledWith(0x1b, 0x08) // KeyX + MetaLeft
  })

  it('does not press any chord when a press-less clipboard:read fails', async () => {
    const h = makeHarness()
    h.getPasteboard.mockRejectedValue(new PlatformError('pbpaste failed'))

    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'r-plain' })
    await vi.waitFor(() => expect(h.errors()).toHaveLength(1))

    expect(h.errors()[0]!.message).toBe('pbpaste failed')
    expect(h.touchHelper!.sendKey).not.toHaveBeenCalled()
  })

  it('does not press a fallback chord when setPasteboard(sentinel) rejects', async () => {
    const h = makeHarness({ initialPasteboard: 'ORIGINAL' })
    h.setPasteboard.mockImplementationOnce(async () => {
      throw new PlatformError('pbcopy failed after scheduling')
    })

    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'r-set-err', payload: { press: 'copy' } })
    await vi.waitFor(() => expect(h.errors()).toHaveLength(1))

    expect(h.errors()[0]!.message).toContain('pbcopy failed')
    expect(h.errors()[0]!.payload).toBeUndefined()
    // Sentinel may already have landed on the device, so no chord may be pressed before restore.
    expect(h.touchHelper!.sendKey).not.toHaveBeenCalled()
  })

  it('does not press a second fallback chord after the bridged copy times out', async () => {
    vi.useFakeTimers()
    const h = makeHarness({ initialPasteboard: 'ORIGINAL' })

    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'r-timeout', payload: { press: 'copy' } })
    await vi.advanceTimersByTimeAsync(3_000)

    expect(h.errors()).toHaveLength(1)
    expect(h.errors()[0]!.message).toMatch(/did not copy/i)
    expect(h.errors()[0]!.payload).toBeUndefined()
    // Exactly one press (the bridged attempt); never a second fallback press while restoring.
    expect(h.touchHelper!.sendKey).toHaveBeenCalledTimes(1)
    expect(h.readPasteboard()).toBe('ORIGINAL')
  })

  // Regression for #421 (direction A): a queued read whose pre-sentinel read fails must wait
  // for an in-flight operation's restore to finish before pressing its fallback chord.
  it('waits for an in-flight sentinel restore before pressing a queued fallback chord', async () => {
    vi.useFakeTimers()
    const h = makeHarness({ initialPasteboard: 'ORIGINAL' })
    const events: string[] = []

    let releaseRestore!: () => void
    const restoreGate = new Promise<void>((r) => { releaseRestore = r })
    let restoreStarted = false
    let restoreDone = false
    let op2ShouldFail = false

    h.setPasteboard.mockImplementation(async (_d, text) => {
      if (text === 'ORIGINAL') {
        restoreStarted = true
        events.push('op1:restore-start')
        await restoreGate
        restoreDone = true
        events.push('op1:restore-done')
      }
      h.writePasteboard(text)
    })
    h.getPasteboard.mockImplementation(async () => {
      if (op2ShouldFail) throw new PlatformError('pbpaste unavailable')
      const val = h.readPasteboard()
      if (restoreDone && val === 'ORIGINAL') op2ShouldFail = true
      return val
    })
    h.touchHelper!.sendKey.mockImplementation(() => {
      events.push(op2ShouldFail ? 'op2:fallback-chord' : 'op1:bridged-chord')
      return true
    })

    // Start op1 on session s1; let it park its sentinel, fail the copy deadline, and enter restore.
    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'op1', payload: { press: 'copy' } })
    await vi.advanceTimersByTimeAsync(2_100)
    expect(h.errors().map((e) => e.requestId)).toEqual(['op1'])
    expect(restoreStarted).toBe(true)
    expect(restoreDone).toBe(false)
    expect(isClipboardSentinel(h.readPasteboard())).toBe(true)

    // Enqueue op2 (e.g. a second viewer session on the same device) while op1 is still restoring.
    h.internals.deviceStates.set('s2', {
      sessionId: 's2',
      deviceId: 'dev-1',
      touchHelper: h.touchHelper,
      softKeyboardVisible: false,
    })
    h.dispatch({ type: 'clipboard:read', sessionId: 's2', requestId: 'op2', payload: { press: 'copy' } })
    await vi.advanceTimersByTimeAsync(100)

    // op2 must NOT have pressed its fallback chord while op1's sentinel is still being restored.
    expect(events).toEqual(['op1:bridged-chord', 'op1:restore-start'])

    // Release op1's restore; only now may op2 run, fail its pre-sentinel read, and press fallback.
    releaseRestore()
    await vi.advanceTimersByTimeAsync(100)

    expect(h.errors().map((e) => e.requestId)).toEqual(['op1', 'op2'])
    expect(events).toEqual(['op1:bridged-chord', 'op1:restore-start', 'op1:restore-done', 'op2:fallback-chord'])
  })

  // Regression for #421 (direction B): a fallback press happens inside the queue BEFORE any
  // subsequent operation on the same device can start and park a sentinel.
  it('presses the fallback chord before a subsequent queued operation can park a sentinel', async () => {
    const h = makeHarness({ initialPasteboard: 'ORIGINAL' })
    const events: string[] = []
    let releaseOp1Get!: () => void
    const op1GetGate = new Promise<void>((r) => { releaseOp1Get = r })
    let calls = 0

    h.getPasteboard.mockImplementation(async () => {
      calls++
      if (calls === 1) {
        await op1GetGate
        throw new PlatformError('transient read failure')
      }
      return h.readPasteboard()
    })
    h.setPasteboard.mockImplementation(async (_d, text) => {
      if (isClipboardSentinel(text)) events.push('op2:park-sentinel')
      h.writePasteboard(text)
    })
    h.touchHelper!.sendKey.mockImplementation(() => {
      if (calls === 1) {
        events.push('op1:fallback-chord')
      } else {
        events.push('op2:bridged-chord')
        h.writePasteboard('OP2 COPIED')
      }
      return true
    })

    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'op1', payload: { press: 'copy' } })
    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'op2', payload: { press: 'copy' } })

    releaseOp1Get()
    await vi.waitFor(() => expect(h.sent.some((m) => m.type === 'clipboard:data' && m.requestId === 'op2')).toBe(true))

    expect(h.errors().map((e) => e.requestId)).toEqual(['op1'])
    expect(events).toEqual(['op1:fallback-chord', 'op2:park-sentinel', 'op2:bridged-chord'])
  })

  it('reports errors without sentinelParked when no device or no input channel exists, and on write errors', async () => {
    const h = makeHarness({ touchHelper: null })
    h.internals.ensureTouchHelper = () => {}

    h.dispatch({ type: 'clipboard:read', sessionId: 'missing', requestId: 'no-dev', payload: { press: 'copy' } })
    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'no-ch', payload: { press: 'copy' } })
    h.dispatch({ type: 'clipboard:write', sessionId: 'missing', requestId: 'w-no-dev', payload: { text: 'hi' } })
    h.dispatch({
      type: 'clipboard:write', sessionId: 's1', requestId: 'w-big',
      payload: { text: 'x'.repeat(MAX_CLIPBOARD_BYTES + 1) },
    })

    await vi.waitFor(() => expect(h.errors()).toHaveLength(4))
    for (const err of h.errors()) {
      expect(err.payload).toBeUndefined()
    }
    expect(h.errors().map((e) => e.requestId)).toEqual(['no-dev', 'w-no-dev', 'w-big', 'no-ch'])
  })
})
