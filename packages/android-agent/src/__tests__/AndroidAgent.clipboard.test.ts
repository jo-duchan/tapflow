import { describe, it, expect, vi, afterEach } from 'vitest'
import { isClipboardSentinel } from '@tapflowio/agent-core'
import type { AgentControlOutbound, ClipboardError } from '@tapflowio/protocol'
import { AndroidAgent } from '../AndroidAgent'
import type { AdbWrapper } from '../AdbWrapper'
import type { SessionBackend } from '../SessionBackend'
import { servedBy } from './servedBy'

// Socket-free unit tests for AndroidAgent's clipboard bridge and #421 fallback-in-queue semantics.
// Driving `handleRelayMessage` directly avoids binding a RelayServer port while still exercising
// the real per-device queue (`DeviceClipboard`), gRPC sentinel handshake, scrcpy unsupported path, and
// queued fallback keyevent dispatch.

interface MockGrpcClient {
  getClipboard: ReturnType<typeof vi.fn<() => Promise<string>>>
  setClipboard: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>
}

interface TestDeviceState {
  sessionId: string
  deviceId: string
  backend: SessionBackend
}

interface AgentInternals {
  deviceStates: Map<string, TestDeviceState>
  handleRelayMessage(msg: Record<string, unknown>): void
  sendMsg(msg: AgentControlOutbound): void
  runReset: { reset(state: TestDeviceState, request: { uninstall: string[]; clear: string[] }, isStale: () => boolean): Promise<{ done: string[]; failed: string[] }> }
}

function makeHarness(opts: { initialClipboard?: string; scrcpy?: boolean; runResetCmdTimeoutMs?: number } = {}) {
  let clipboard = opts.initialClipboard ?? ''
  const sendKeyEvent = vi.fn<(serial: string, keyCode: string) => Promise<void>>(async () => {})
  const getSerial = vi.fn<(deviceId: string) => string | undefined>(() => 'emulator-5554')
  const adb = { sendKeyEvent, getSerial } as unknown as AdbWrapper

  const grpcClient: MockGrpcClient | null = opts.scrcpy ? null : {
    getClipboard: vi.fn(async () => clipboard),
    setClipboard: vi.fn(async (text: string) => { clipboard = text }),
  }

  const agent = new AndroidAgent({ runResetCmdTimeoutMs: opts.runResetCmdTimeoutMs }, adb)
  const internals = agent as unknown as AgentInternals
  const sent: AgentControlOutbound[] = []
  internals.sendMsg = (msg) => { sent.push(msg) }

  const state: TestDeviceState = {
    sessionId: 's1',
    deviceId: 'avd:Pixel_8',
    backend: servedBy({ grpcClient }),
  }
  internals.deviceStates.set('s1', state)

  const dispatch = (msg: Record<string, unknown>) => internals.handleRelayMessage(msg)
  const errors = () => sent.filter((m): m is ClipboardError => m.type === 'clipboard:error')
  const readClipboard = () => clipboard
  const writeClipboard = (v: string) => { clipboard = v }

  return {
    agent, internals, adb, sendKeyEvent, getSerial, grpcClient, state,
    sent, errors, dispatch, readClipboard, writeClipboard,
  }
}

describe('AndroidAgent clipboard fallback in queue (#421)', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('presses KEYCODE_COPY inside the queue when gRPC getClipboard fails before parking a sentinel', async () => {
    const h = makeHarness()
    h.grpcClient!.getClipboard.mockRejectedValue(new Error('UNAVAILABLE: no connection'))

    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'g1', payload: { press: 'copy' } })
    await vi.waitFor(() => expect(h.errors()).toHaveLength(1))

    expect(h.errors()[0]).toEqual({
      type: 'clipboard:error',
      sessionId: 's1',
      requestId: 'g1',
      message: 'UNAVAILABLE: no connection',
      payload: { unsupported: false },
    })
    expect(h.sendKeyEvent).toHaveBeenCalledTimes(1)
    expect(h.sendKeyEvent).toHaveBeenCalledWith('emulator-5554', 'KEYCODE_COPY')
    expect(h.grpcClient!.setClipboard).not.toHaveBeenCalled()
  })

  it('presses KEYCODE_CUT for press:cut when reading the original fails', async () => {
    const h = makeHarness()
    h.grpcClient!.getClipboard.mockRejectedValue(new Error('UNAVAILABLE'))

    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'g-cut', payload: { press: 'cut' } })
    await vi.waitFor(() => expect(h.errors()).toHaveLength(1))

    expect(h.errors()[0]!.payload).toEqual({ unsupported: false })
    expect(h.sendKeyEvent).toHaveBeenCalledTimes(1)
    expect(h.sendKeyEvent).toHaveBeenCalledWith('emulator-5554', 'KEYCODE_CUT')
  })

  it('still reports the original gRPC error if the fallback keyevent also fails', async () => {
    const h = makeHarness()
    h.grpcClient!.getClipboard.mockRejectedValue(new Error('UNAVAILABLE: gRPC down'))
    h.sendKeyEvent.mockRejectedValue(new Error('adb transport closed'))

    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'g-both', payload: { press: 'copy' } })
    await vi.waitFor(() => expect(h.errors()).toHaveLength(1))

    expect(h.errors()[0]!.message).toBe('UNAVAILABLE: gRPC down')
    expect(h.errors()[0]!.payload).toEqual({ unsupported: false })
    expect(h.sendKeyEvent).toHaveBeenCalledWith('emulator-5554', 'KEYCODE_COPY')
  })

  it('does not press any keyevent when a press-less gRPC clipboard:read fails', async () => {
    const h = makeHarness()
    h.grpcClient!.getClipboard.mockRejectedValue(new Error('UNAVAILABLE'))

    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'g-plain' })
    await vi.waitFor(() => expect(h.errors()).toHaveLength(1))

    expect(h.errors()[0]!.payload).toEqual({ unsupported: false })
    expect(h.sendKeyEvent).not.toHaveBeenCalled()
  })

  it('does not press a fallback keyevent when setClipboard(sentinel) rejects', async () => {
    const h = makeHarness({ initialClipboard: 'ORIGINAL' })
    h.grpcClient!.setClipboard.mockImplementationOnce(async () => {
      throw new Error('gRPC setClipboard rejected')
    })

    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'g-set-err', payload: { press: 'copy' } })
    await vi.waitFor(() => expect(h.errors()).toHaveLength(1))

    expect(h.errors()[0]!.payload).toEqual({ unsupported: false })
    expect(h.sendKeyEvent).not.toHaveBeenCalled()
  })

  it('does not press a second keyevent after the bridged copy times out', async () => {
    vi.useFakeTimers()
    const h = makeHarness({ initialClipboard: 'ORIGINAL' })

    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'g-to', payload: { press: 'copy' } })
    await vi.advanceTimersByTimeAsync(3_000)

    expect(h.errors()).toHaveLength(1)
    expect(h.errors()[0]!.message).toMatch(/did not copy/i)
    expect(h.errors()[0]!.payload).toEqual({ unsupported: false })
    // Pressed once for the bridged attempt; never a fallback second press while restoring.
    expect(h.sendKeyEvent).toHaveBeenCalledTimes(1)
    expect(h.readClipboard()).toBe('ORIGINAL')
  })

  describe('scrcpy (unsupported) backend path', () => {
    it('presses KEYCODE_COPY inside the queue and replies unsupported: true for press:copy', async () => {
      const h = makeHarness({ scrcpy: true })
      const order: string[] = []
      h.sendKeyEvent.mockImplementation(async () => { order.push('keyevent') })
      const origSend = h.internals.sendMsg
      h.internals.sendMsg = (msg) => { order.push(msg.type); origSend(msg) }

      h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'sc1', payload: { press: 'copy' } })
      await vi.waitFor(() => expect(h.errors()).toHaveLength(1))

      expect(h.sendKeyEvent).toHaveBeenCalledWith('emulator-5554', 'KEYCODE_COPY')
      expect(h.errors()[0]).toEqual({
        type: 'clipboard:error',
        sessionId: 's1',
        requestId: 'sc1',
        message: 'Clipboard needs the emulator gRPC backend — this device pastes on-device only',
        payload: { unsupported: true },
      })
      expect(order).toEqual(['keyevent', 'clipboard:error'])
    })

    it('presses KEYCODE_CUT inside the queue and replies unsupported: true for press:cut', async () => {
      const h = makeHarness({ scrcpy: true })

      h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'sc2', payload: { press: 'cut' } })
      await vi.waitFor(() => expect(h.errors()).toHaveLength(1))

      expect(h.sendKeyEvent).toHaveBeenCalledWith('emulator-5554', 'KEYCODE_CUT')
      expect(h.errors()[0]!.payload).toEqual({ unsupported: true })
    })

    it('still replies unsupported: true if the scrcpy fallback keyevent fails', async () => {
      const h = makeHarness({ scrcpy: true })
      h.sendKeyEvent.mockRejectedValue(new Error('adb failed'))

      h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'sc-err', payload: { press: 'copy' } })
      await vi.waitFor(() => expect(h.errors()).toHaveLength(1))

      expect(h.errors()[0]!.payload).toEqual({ unsupported: true })
      expect(h.errors()[0]!.message).toMatch(/gRPC backend/i)
    })

    it('does not press any keyevent for a press-less read or a write with pasteAfter on scrcpy', async () => {
      const h = makeHarness({ scrcpy: true })

      h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'sc-plain' })
      h.dispatch({
        type: 'clipboard:write', sessionId: 's1', requestId: 'sc-paste',
        payload: { text: 'hello', pasteAfter: true },
      })
      await vi.waitFor(() => expect(h.errors()).toHaveLength(2))

      expect(h.errors().map((e) => e.payload)).toEqual([{ unsupported: true }, { unsupported: true }])
      // Neither a press-less read nor a refused write may synthesize a keyevent on scrcpy
      // (headless callers like flow-runner expect a refused paste to paste nothing).
      expect(h.sendKeyEvent).not.toHaveBeenCalled()
    })
  })

  it.each(['overtaken', 'out of time'])('a run reset %s while it waits behind a copy leaves the clipboard alone', async (how) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const h = makeHarness({ initialClipboard: 'ORIGINAL', runResetCmdTimeoutMs: how === 'out of time' ? 20 : 10_000 })
    let releaseKey!: () => void
    h.sendKeyEvent.mockImplementation(() => new Promise<void>((r) => { releaseKey = () => { h.writeClipboard('COPIED'); r() } }))
    let stale = false
    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'op1', payload: { press: 'copy' } })
    await vi.waitFor(() => expect(h.sendKeyEvent).toHaveBeenCalledTimes(1))
    const reset = h.internals.runReset.reset(h.state, { uninstall: [], clear: [] }, () => stale)
    await new Promise((r) => setTimeout(r, 0))
    if (how === 'overtaken') { stale = true; releaseKey() }
    expect(await reset).toEqual({ done: [], failed: ['pasteboard'] })
    releaseKey()
    await vi.waitFor(() => expect(h.sent).toMatchObject([{ type: 'clipboard:data', payload: { text: 'COPIED' } }]))
    expect(h.readClipboard()).toBe('COPIED')
  })

  // Regression for #421 (direction A): a queued fallback press waits for an in-flight operation's
  // sentinel restore to complete instead of racing it over an unqueued `input:key`.
  it('waits for an in-flight sentinel restore before pressing a queued fallback chord', async () => {
    vi.useFakeTimers()
    const h = makeHarness({ initialClipboard: 'ORIGINAL' })
    const events: string[] = []

    let releaseRestore!: () => void
    const restoreGate = new Promise<void>((r) => { releaseRestore = r })
    let restoreStarted = false
    let restoreDone = false
    let op2ShouldFail = false

    h.grpcClient!.setClipboard.mockImplementation(async (text) => {
      if (text === 'ORIGINAL') {
        restoreStarted = true
        events.push('op1:restore-start')
        await restoreGate
        restoreDone = true
        events.push('op1:restore-done')
      }
      h.writeClipboard(text)
    })
    h.grpcClient!.getClipboard.mockImplementation(async () => {
      if (op2ShouldFail) throw new Error('UNAVAILABLE')
      const val = h.readClipboard()
      if (restoreDone && val === 'ORIGINAL') op2ShouldFail = true
      return val
    })
    h.sendKeyEvent.mockImplementation(async () => {
      events.push(op2ShouldFail ? 'op2:fallback-key' : 'op1:bridged-key')
    })

    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'op1', payload: { press: 'copy' } })
    await vi.advanceTimersByTimeAsync(2_100)
    expect(h.errors().map((e) => e.requestId)).toEqual(['op1'])
    expect(restoreStarted).toBe(true)
    expect(restoreDone).toBe(false)
    expect(isClipboardSentinel(h.readClipboard())).toBe(true)

    // Second session on the same emulator queues while op1 is restoring its sentinel.
    h.internals.deviceStates.set('s2', {
      sessionId: 's2',
      deviceId: 'avd:Pixel_8',
      backend: servedBy({ grpcClient: h.grpcClient }),
    })
    h.dispatch({ type: 'clipboard:read', sessionId: 's2', requestId: 'op2', payload: { press: 'copy' } })
    await vi.advanceTimersByTimeAsync(100)

    expect(events).toEqual(['op1:bridged-key', 'op1:restore-start'])

    releaseRestore()
    await vi.advanceTimersByTimeAsync(100)

    expect(h.errors().map((e) => e.requestId)).toEqual(['op1', 'op2'])
    expect(events).toEqual(['op1:bridged-key', 'op1:restore-start', 'op1:restore-done', 'op2:fallback-key'])
  })

  // Regression for #421 (direction B): holds the per-device queue until the async fallback
  // keyevent finishes, so a concurrent operation cannot park a sentinel while the press is in flight.
  it('holds the per-device queue until the async fallback keyevent completes', async () => {
    const h = makeHarness({ initialClipboard: 'ORIGINAL' })
    const events: string[] = []
    let releaseKey!: () => void
    const keyGate = new Promise<void>((r) => { releaseKey = r })
    let getCalls = 0

    h.grpcClient!.getClipboard.mockImplementation(async () => {
      getCalls++
      if (getCalls === 1) throw new Error('UNAVAILABLE: transient')
      return h.readClipboard()
    })
    h.grpcClient!.setClipboard.mockImplementation(async (text) => {
      if (isClipboardSentinel(text)) events.push('op2:park-sentinel')
      h.writeClipboard(text)
    })
    h.sendKeyEvent.mockImplementation(async () => {
      if (getCalls === 1) {
        events.push('op1:fallback-start')
        await keyGate
        events.push('op1:fallback-done')
      } else {
        events.push('op2:bridged-key')
        h.writeClipboard('OP2 COPIED')
      }
    })

    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'op1', payload: { press: 'copy' } })
    h.dispatch({ type: 'clipboard:read', sessionId: 's1', requestId: 'op2', payload: { press: 'copy' } })

    await vi.waitFor(() => expect(events).toEqual(['op1:fallback-start']))
    // While op1's fallback keyevent is still in flight, op2 must NOT park a sentinel yet.
    expect(h.grpcClient!.setClipboard).not.toHaveBeenCalled()

    releaseKey()
    await vi.waitFor(() => expect(h.sent.some((m) => m.type === 'clipboard:data' && m.requestId === 'op2')).toBe(true))

    expect(h.errors().map((e) => e.requestId)).toEqual(['op1'])
    expect(events).toEqual(['op1:fallback-start', 'op1:fallback-done', 'op2:park-sentinel', 'op2:bridged-key'])
  })
})
