import { DeviceLacksError } from '@tapflowio/flow-runner'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { IncomingMessage } from 'node:http'
import { WebSocketServer, WebSocket } from 'ws'
import { TapflowClient, REASON_ADVICE, SessionEndedError, SessionLeftError, reasonAdvice, UNCONFIRMED_INPUT_PREFIX } from '../client.js'
import { makeFlowDriver } from '../tools.js'
import { EnvironmentStepError, NetworkUnsupportedError, TransientQueryError, isEnvironmentStepFailure } from '@tapflowio/flow-runner'

// inputAck models the agent's terminal-input ack: 'done' = new agent (booted), 'error' = rejects with prose only, 'error-with-reason' = rejects with the machine-readable reason too, 'none' = older agent that never acks (degradation).
function createMockRelay(): {
  wss: WebSocketServer
  port: number
  lastClient: () => WebSocket
  send: (msg: Record<string, unknown>) => void
  setInputAck: (mode: 'done' | 'error' | 'error-with-reason' | 'none') => void
  sentMessages: () => Record<string, unknown>[]
  close: () => Promise<void>
} {
  const wss = new WebSocketServer({ port: 0 })
  const received: Record<string, unknown>[] = []
  let conn: WebSocket | null = null
  let inputAck: 'done' | 'error' | 'error-with-reason' | 'none' = 'done'
  const TERMINAL = new Set(['input:touch:end', 'input:key', 'input:button', 'input:pinch:end'])

  wss.on('connection', (ws) => {
    conn = ws
    ws.on('message', (data) => {
      let msg: Record<string, unknown>
      try { msg = JSON.parse(data.toString()) as Record<string, unknown> } catch { return }
      received.push(msg)
      if (inputAck !== 'none' && TERMINAL.has(msg['type'] as string)) {
        // Echoes `requestId`, because an agent must (L5c). Read back off the request rather than invented:
        // a made-up id would only prove the waiter rejects made-up ids, which is a different claim.
        const requestId = msg['requestId']
        ws.send(JSON.stringify(inputAck === 'error'
          ? { type: 'input:error', sessionId: msg['sessionId'], requestId, message: 'device not booted' }
          : inputAck === 'error-with-reason'
          ? { type: 'input:error', sessionId: msg['sessionId'], requestId, message: 'the input channel is still starting — retry in a moment', reason: 'channel-starting' }
          : { type: 'input:done', sessionId: msg['sessionId'], requestId }))
      }
    })
  })

  const port = (wss.address() as { port: number }).port

  return {
    wss,
    port,
    lastClient: () => conn!,
    send: (msg) => conn?.send(JSON.stringify(msg)),
    setInputAck: (mode) => { inputAck = mode },
    sentMessages: () => received,
    close: () => new Promise((resolve) => wss.close(() => resolve())),
  }
}

function waitForMessage(relay: ReturnType<typeof createMockRelay>, type: string, timeoutMs = 2000) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const check = setInterval(() => {
      const found = relay.sentMessages().find((m) => m['type'] === type)
      if (found) { clearInterval(check); clearTimeout(timer); resolve(found) }
    }, 10)
    const timer = setTimeout(() => {
      clearInterval(check)
      reject(new Error(`waitForMessage: timed out waiting for type "${type}"`))
    }, timeoutMs)
  })
}

/** Answers the next request of `type` with `reply`, carrying back the correlator the client minted.
 *
 *  A timer that fires before the request arrives cannot do this: the id is chosen by the client, so the
 *  fake has to observe the request and echo. That is the point of the correlator, and a fixture that made
 *  one up would be testing that the client rejects it. */
function echoReply(relay: { lastClient: () => WebSocket }, type: string, reply: Record<string, unknown>): void {
  const ws = relay.lastClient()
  const onMessage = (data: unknown) => {
    let msg: Record<string, unknown>
    try { msg = JSON.parse(String(data)) as Record<string, unknown> } catch { return }
    if (msg['type'] !== type) return
    ws.off('message', onMessage)
    ws.send(JSON.stringify({ ...reply, requestId: msg['requestId'] }))
  }
  ws.on('message', onMessage)
}

/** Waits until everything sent so far has been **dispatched by the client**.
 *
 *  A round trip the client completes itself, not a sleep: `agents:list` carries no session, so no lifecycle
 *  frame can settle its waiter, and frames on one socket stay ordered — so once this resolves, everything
 *  sent ahead of it has been through `dispatch`. A 20ms sleep in this position is a guess about scheduling,
 *  and the sibling suite rejected it for the same job.
 */
async function settle(relay: ReturnType<typeof createMockRelay>, client: TapflowClient): Promise<void> {
  const listing = client.listDevices()
  relay.send({ type: 'agents:listed', sessions: [] })
  await listing
}

describe('TapflowClient', () => {
  let relay: ReturnType<typeof createMockRelay>
  let client: TapflowClient

  beforeEach(async () => {
    relay = createMockRelay()
    client = new TapflowClient(`ws://localhost:${relay.port}`, 'tflw_pat_test')
    await client.connect()
  })

  afterEach(async () => {
    client.disconnect()
    await relay.close()
  })

  // #1524: an MCP `tap` is a flow run of its own, and waits from the session's last action, which this client keeps.
  describe('the last action, for the next flow run to wait from', () => {
    let clock = 1_000
    let timed: TapflowClient
    beforeEach(async () => {
      clock = 1_000
      timed = new TapflowClient(`ws://localhost:${relay.port}`, 'tflw_pat_test', { now: () => clock })
      await timed.connect()
    })
    afterEach(() => { timed.disconnect() })

    it('is when an input was answered, landed or not', async () => {
      expect(timed.lastAction('sess-1')).toBeUndefined()
      await timed.tap('sess-1', 1, 2)
      expect(timed.lastAction('sess-1')).toEqual({ at: 1_000 })
      clock = 2_000
      relay.setInputAck('error')
      await expect(timed.pressKey('sess-1', 'Enter')).rejects.toThrow()
      expect(timed.lastAction('sess-1')).toEqual({ at: 2_000 })
      // Unanswered on a session that has answered before: it may have landed.
      clock = 3_000
      relay.setInputAck('none')
      await expect(timed.tap('sess-1', 1, 2)).rejects.toThrow(/could not confirm/i)
      expect(timed.lastAction('sess-1')).toEqual({ at: 3_000 })
    }, 15_000)

    it('is when an app command, typed text or an opened URL was answered', async () => {
      echoReply(relay, 'app:launch', { type: 'app:launch-done', sessionId: 'sess-1' })
      clock = 3_000
      await timed.launchApp('sess-1', 7)
      expect(timed.lastAnsweredAt('sess-1')).toBe(3_000)
      // Typed text and a submit tapped straight after is the commonest quick pair (review of #1524).
      echoReply(relay, 'input:type', { type: 'input:type-done', sessionId: 'sess-1' })
      clock = 4_000
      await timed.typeText('sess-1', 'hello')
      expect(timed.lastAnsweredAt('sess-1')).toBe(4_000)
      echoReply(relay, 'open-url', { type: 'open-url:done', sessionId: 'sess-1' })
      clock = 5_000
      await timed.openUrl('sess-1', 'app://x')
      expect(timed.lastAnsweredAt('sess-1')).toBe(5_000)
    })

    it('is the last run\'s, screen and all, unless an input was answered after it, and keeps the move it saw', () => {
      const screen = [{ role: 'button' as const, label: 'A', enabled: true, frame: { x: 0, y: 0, width: 1, height: 0.1 } }]
      timed.noteRun('sess-1', { at: 1_500, screen, movedAt: 1_400 }, 0)
      expect(timed.lastAction('sess-1')).toEqual({ at: 1_500, screen, movedAt: 1_400 })
      // An older run that ends later does not replace it, but a later move it saw is kept (CodeRabbit on #1530).
      timed.noteRun('sess-1', { at: 1_200 }, 0)
      expect(timed.lastAction('sess-1')).toEqual({ at: 1_500, screen, movedAt: 1_400 })
      timed.noteRun('sess-1', { at: 1_300, movedAt: 1_600 }, 0)
      expect(timed.lastAction('sess-1')).toEqual({ at: 1_500, screen, movedAt: 1_600 })
    })

    it('drops the run\'s screen once an input is answered after it', async () => {
      timed.noteRun('sess-1', { at: 500, screen: [], movedAt: 400 }, 0)
      await timed.tap('sess-1', 1, 2)
      expect(timed.lastAction('sess-1')).toEqual({ at: 1_000, movedAt: 400 })
    })

    it('is forgotten when the session is left', async () => {
      await timed.tap('sess-1', 1, 2)
      timed.noteRun('sess-1', { at: 1_000 }, 0)
      timed.disconnectDevice('sess-1')
      expect(timed.lastAction('sess-1')).toBeUndefined()
    })

    it('is not written back by an input or a run the leave abandoned (CodeRabbit on #1530)', async () => {
      relay.setInputAck('none')
      const before = timed.leaveCount('sess-1')
      const pending = timed.tap('sess-1', 1, 2)
      await waitForMessage(relay, 'input:touch:end')
      timed.disconnectDevice('sess-1')
      await expect(pending).rejects.toThrow()
      timed.noteRun('sess-1', { at: 1_000, screen: [] }, before)
      expect(timed.lastAction('sess-1')).toBeUndefined()
    })
  })

  // #1400: the relay drops a phase past its bounds whole, and a lost end leaves the Verify running on every watch page.
  describe('capturePhase', () => {
    it('cuts a name, a device and a reason to the relay\'s bounds rather than losing the frame', async () => {
      client.capturePhase('sess-1', { kind: 'verify-start', attempt: 1, name: 'n'.repeat(300), on: 'd'.repeat(300) })
      const start = await waitForMessage(relay, 'session:capture-phase')
      expect(start['phase']).toMatchObject({ kind: 'verify-start', name: 'n'.repeat(200), on: 'd'.repeat(200) })
      client.capturePhase('sess-1', { kind: 'verify-end', attempt: 1, result: 'failed', stage: 'step', step: 2, reason: '가'.repeat(600) })
      await settle(relay, client)
      const end = relay.sentMessages().filter((m) => m['type'] === 'session:capture-phase').at(-1)!
      expect(end['phase']).toMatchObject({ kind: 'verify-end', step: 2, reason: '가'.repeat(500) })
    })
  })

  describe('listDevices', () => {
    it('sends agents:list and returns sessions from agents:listed', async () => {
      const sessions = [{ agentName: 'MyMac', devices: [{ id: 'dev-1', name: 'iPhone', sessionId: 'sess-1', platform: 'ios', status: 'shutdown', busy: false }] }]
      setTimeout(() => relay.send({ type: 'agents:listed', sessions }), 10)

      const [result, msg] = await Promise.all([
        client.listDevices(),
        waitForMessage(relay, 'agents:list'),
      ])

      expect(result).toEqual(sessions)
      expect(msg).toMatchObject({ type: 'agents:list' })
    })

    it('waits no longer than it is told', async () => {
      const began = Date.now()
      await expect(client.listDevices(30)).rejects.toThrow('timed out')
      expect(Date.now() - began).toBeLessThan(2_000)
    })

    it('returns empty array when sessions is missing', async () => {
      setTimeout(() => relay.send({ type: 'agents:listed' }), 10)
      const result = await client.listDevices()
      expect(result).toEqual([])
    })
  })

  describe('connectDevice', () => {
    it('sends session:start and resolves on session:joined', async () => {
      setTimeout(() => relay.send({ type: 'session:joined', sessionId: 'sess-1' }), 10)
      const [, msg] = await Promise.all([
        client.connectDevice('sess-1'),
        waitForMessage(relay, 'session:start'),
      ])
      // `clientKind` is what makes the session watchable by a teammate — without it the relay treats this
      // client as one that predates watching, and the dashboard offers no Watch link.
      // X1: nothing in the MCP server reads the stream, so it asks the relay for none.
      expect(msg).toMatchObject({ type: 'session:start', sessionId: 'sess-1', clientKind: 'mcp', stream: false })
    })

    it('returns the watch link the relay gives', async () => {
      setTimeout(() => relay.send({
        type: 'session:joined', sessionId: 'sess-1', capabilities: [],
        watchUrl: 'https://relay.example.test/automation/sessions/sess-1',
      }), 10)
      expect(await client.connectDevice('sess-1')).toEqual({ watchUrl: 'https://relay.example.test/automation/sessions/sess-1' })
    })

    it('holds a joined session only while its socket is open (CodeRabbit, #1411)', async () => {
      setTimeout(() => relay.send({ type: 'session:joined', sessionId: 'sess-1', capabilities: [] }), 10)
      await client.connectDevice('sess-1')
      expect(client.holds('sess-1')).toBe(true)
      ;(client as unknown as { ws: { close: () => void } }).ws.close()
      await vi.waitFor(() => expect(client.holds('sess-1')).toBe(false))
    })

    it('does not hold a session the relay ended, and says why (CodeRabbit, #1411)', async () => {
      setTimeout(() => relay.send({ type: 'session:joined', sessionId: 'sess-1', capabilities: [] }), 10)
      await client.connectDevice('sess-1')
      relay.send({ type: 'session:terminated', sessionId: 'sess-1', reason: 'agent-disconnected' })
      await vi.waitFor(() => expect(client.holds('sess-1')).toBe(false))
      expect(client.notHeld('sess-1')).toBeInstanceOf(SessionEndedError)
      expect(client.notHeld('sess-1').message).toContain('agent-disconnected')
    })

    it('passes on whether the relay says the device is streaming', async () => {
      setTimeout(() => relay.send({ type: 'session:joined', sessionId: 'sess-1', capabilities: [], streaming: false }), 10)
      expect((await client.connectDevice('sess-1')).streaming).toBe(false)
    })

    // The relay sends a link only when it knows an address teammates can open. Without one, the address this
    // client dialled is one the person running it can open — and an older relay sends nothing either.
    it('builds the watch link from the relay address it dialled when the relay gives none', async () => {
      setTimeout(() => relay.send({ type: 'session:joined', sessionId: 'sess-1', capabilities: [] }), 10)
      expect(await client.connectDevice('sess-1')).toEqual({
        watchUrl: `http://localhost:${relay.port}/automation/sessions/sess-1`,
      })
    })

    // These two send an **addressed** refusal, as the relay does since L5d. The fake relay's `send` takes
    // `Record<string, unknown>`, so nothing typed them and they carried neither `sessionId` nor the required
    // `reason` — they passed only because the waiter had a `sessionId === undefined` escape. Removing that
    // escape is what closes #512's first finding, and it is what would have turned these two red with no
    // compile error to point at them.
    it('throws on session busy error', async () => {
      setTimeout(() => relay.send({ type: 'error', sessionId: 'sess-1', message: 'Session busy', reason: 'session-busy' }), 10)
      await expect(client.connectDevice('sess-1')).rejects.toThrow('Session busy')
    })

    it('does not resolve one join with another session\'s refusal', async () => {
      // **#512 finding 1.** Before L5d `error` carried no address, so the waiter's `sessionId === undefined`
      // half was always true and any refusal resolved any pending join. Two joins in flight and the first
      // refusal woke the wrong one — reported as a failure that session never had — while the one that was
      // actually refused waited out its deadline, because `dispatch` resolves only the first match.
      const other = client.connectDevice('sess-OTHER')
      relay.send({ type: 'error', sessionId: 'sess-1', message: 'Session busy', reason: 'session-busy' })

      expect(await Promise.race([
        other.then(() => 'resolved').catch(() => 'rejected'),
        new Promise<string>((r) => setTimeout(() => r('still-waiting'), 150)),
      ])).toBe('still-waiting')
      other.catch(() => { /* times out on its own deadline */ })
    }, 15_000)

    it('is not resolved by an unaddressed refusal, and logs the skew once', async () => {
      // The `sessionId === undefined` escape only fires for a refusal carrying **no** address, so the
      // foreign-address test above does not exercise it — a mutation putting the escape back left all 80
      // tests passing. This is the case that holds it, and the same one that holds the skew log.
      //
      // A relay older than L5d sends unaddressed refusals. They match nothing now, so the join runs to its
      // deadline instead of throwing `'Session busy'` — advice the caller could have acted on. Taken
      // deliberately over a fallback, and logged once per socket because nothing else announces a relay's
      // version and the join's own timeout says nothing about why.
      const logged: string[] = []
      const spy = vi.spyOn(console, 'error').mockImplementation((m: unknown) => { logged.push(String(m)) })
      try {
        const pending = client.connectDevice('sess-1')
        relay.send({ type: 'error', message: 'Session busy', reason: 'session-busy' })   // no sessionId
        await new Promise((r) => setTimeout(r, 20))
        relay.send({ type: 'error', message: 'Session busy', reason: 'session-busy' })   // and again
        await new Promise((r) => setTimeout(r, 20))

        expect(await Promise.race([
          pending.then(() => 'resolved').catch(() => 'rejected'),
          new Promise<string>((r) => setTimeout(() => r('still-waiting'), 150)),
        ])).toBe('still-waiting')
        pending.catch(() => { /* times out on its own deadline */ })
      } finally { spy.mockRestore() }
      // Once, not twice: an old relay refuses every join this way, and a line per refusal would bury it.
      expect(logged.filter((l) => l.includes('predates addressed errors'))).toHaveLength(1)
    }, 15_000)

    it('logs the skew for a refusal that arrives with nothing waiting for it', async () => {
      // **The stated reason for recording this in `dispatch`**, and nothing held it: adding
      // `&& this.waiters.length > 0` to the guard passed all 81 tests, because every other fixture has a join
      // still pending when the refusal lands. The case that reason exists for is the opposite one — a refusal
      // arriving *after* its join gave up, from a relay slow enough that the deadline won the race. That
      // caller has already been told "timed out" with no cause, so this line is the only thing that can
      // explain it, and a waiters-guard would drop precisely it.
      const logged: string[] = []
      const spy = vi.spyOn(console, 'error').mockImplementation((m: unknown) => { logged.push(String(m)) })
      try {
        relay.send({ type: 'error', message: 'Session busy', reason: 'session-busy' })   // no join in flight
        await new Promise((r) => setTimeout(r, 20))
      } finally { spy.mockRestore() }
      expect(logged.filter((l) => l.includes('predates addressed errors'))).toHaveLength(1)
    })

    it('names the relay and not a session it cannot know', async () => {
      // The first draft keyed the record on the literal `'a pending join'` and rendered it into the line, so
      // the set could only ever hold that sentinel — "once per session" in the docstring, once per *process*
      // in fact, and against an old relay the second refused session logged nothing at all. Keying per
      // session is not available: the frame carries no address, and `Waiter` keeps its predicate as a closure
      // so no session id survives on the record. Naming one anyway would be a guess between the pending
      // joins, which is the false attribution this slice exists to remove. The relay is what the operator
      // acts on, and it is per client, so once per client is the honest cardinality.
      const logged: string[] = []
      const spy = vi.spyOn(console, 'error').mockImplementation((m: unknown) => { logged.push(String(m)) })
      try {
        relay.send({ type: 'error', message: 'Session busy', reason: 'session-busy' })
        await new Promise((r) => setTimeout(r, 20))
      } finally { spy.mockRestore() }
      const line = logged.find((l) => l.includes('predates addressed errors'))
      expect(line).toBeDefined()
      expect(line).toContain('Upgrade the relay')
      expect(line).not.toContain('pending join')
    })

    it('throws on session not found error', async () => {
      setTimeout(() => relay.send({ type: 'error', sessionId: 'sess-1', message: 'Session not found', reason: 'session-not-found' }), 10)
      await expect(client.connectDevice('sess-1')).rejects.toThrow('Session not found')
    })
  })

  describe('disconnectDevice', () => {
    it('sends session:leave', async () => {
      client.disconnectDevice('sess-1')
      const msg = await waitForMessage(relay, 'session:leave')
      expect(msg).toMatchObject({ type: 'session:leave', sessionId: 'sess-1' })
    })
  })

  // Video recording (#1065): the stream toggle and the loss a recording freezes at.
  describe('setSessionStream and session loss', () => {
    const join = async () => {
      const joining = client.connectDevice('sess-1')
      await waitForMessage(relay, 'session:start')
      relay.send({ type: 'session:joined', sessionId: 'sess-1' })
      await joining
    }

    it('cancels the feature discovery wait on a leave, so no stream is enabled after ownership is released', async () => {
      await join()
      const enabling = client.setSessionStream('sess-1', true)
      await waitForMessage(relay, 'agents:list')
      client.disconnectDevice('sess-1')
      await expect(enabling).rejects.toBeInstanceOf(SessionLeftError)
      // The discovery answer arriving after the leave enables nothing.
      relay.send({ type: 'agents:listed', sessions: [], features: ['session-stream'] })
      await settle(relay, client)
      expect(relay.sentMessages().some((m) => m['type'] === 'session:stream')).toBe(false)
      expect(client.sessionLost('sess-1')).toBe(false)
    })

    it('sends no stream toggle for a session the relay ended while discovery ran, and reports the loss', async () => {
      await join()
      const lost = vi.fn()
      client.onSessionLost(lost)
      relay.send({ type: 'session:terminated', sessionId: 'sess-1', reason: 'agent-disconnected' })
      await settle(relay, client)
      expect(lost).toHaveBeenCalledWith('sess-1')
      expect(client.sessionLost('sess-1')).toBe(true)
      const enabling = client.setSessionStream('sess-1', true)
      relay.send({ type: 'agents:listed', sessions: [], features: ['session-stream'] })
      await expect(enabling).rejects.toThrow(/ended session sess-1/)
      expect(relay.sentMessages().some((m) => m['type'] === 'session:stream')).toBe(false)
    })

    it('reports each held session lost when the socket closes', async () => {
      await join()
      const lost = vi.fn()
      client.onSessionLost(lost)
      relay.lastClient().close()
      await vi.waitFor(() => expect(lost).toHaveBeenCalledWith('sess-1'))
      expect(client.sessionLost('sess-1')).toBe(true)
    })
  })

  describe('bootDevice', () => {
    it('sends device:boot and resolves on device:ready', async () => {
      setTimeout(() => relay.send({ type: 'device:ready', sessionId: 'sess-1' }), 10)
      await expect(client.bootDevice('sess-1', 'dev-1')).resolves.toBeUndefined()
      // Await outbound device:boot arrival; device:ready resolving doesn't guarantee it was recorded (CI race).
      const bootMsg = await waitForMessage(relay, 'device:boot')
      expect(bootMsg).toMatchObject({
        type: 'device:boot',
        sessionId: 'sess-1',
        payload: { deviceId: 'dev-1' },
      })
    })

    it('throws on device:boot-error', async () => {
      setTimeout(() => relay.send({ type: 'device:boot-error', sessionId: 'sess-1', message: 'Boot failed' }), 10)
      await expect(client.bootDevice('sess-1', 'dev-1')).rejects.toThrow('Boot failed')
    })

    it('says a boot gate refusal is a busy Mac, and to try again', async () => {
      setTimeout(() => relay.send({ type: 'device:boot-error', sessionId: 'sess-1', reason: 'host-booting', message: 'Another device is still booting on this Mac.' }), 10)
      const failure = client.bootDevice('sess-1', 'dev-1')
      await expect(failure).rejects.toThrow(/host-booting.*boot_device again/)
      await expect(failure).rejects.toMatchObject({ reason: 'host-booting' })
    })

    it('says why when the Mac is short of memory', async () => {
      setTimeout(() => relay.send({ type: 'device:boot-error', sessionId: 'sess-1', reason: 'host-memory-critical', message: 'short' }), 10)
      const failure = client.bootDevice('sess-1', 'dev-1')
      await expect(failure).rejects.toThrow(/host-memory-critical.*short of memory/)
      await expect(failure).rejects.toMatchObject({ reason: 'host-memory-critical' })
    })

    // Only the gate sets a reason, so one a newer relay added is still a busy Mac to try again on, not a broken boot.
    it('treats a refusal reason it does not know as a busy Mac', async () => {
      setTimeout(() => relay.send({ type: 'device:boot-error', sessionId: 'sess-1', reason: 'some-future-reason', message: 'busy' }), 10)
      const failure = client.bootDevice('sess-1', 'dev-1')
      await expect(failure).rejects.toThrow(/some-future-reason.*boot_device again/)
      await expect(failure).rejects.toMatchObject({ reason: 'unrecognised-refusal' })
    })

    it('ignores device:ready for a different sessionId and resolves on the correct one', async () => {
      setTimeout(() => {
        relay.send({ type: 'device:ready', sessionId: 'OTHER' })
        relay.send({ type: 'device:ready', sessionId: 'sess-1' })
      }, 10)
      await expect(client.bootDevice('sess-1', 'dev-1')).resolves.toBeUndefined()
    })
  })

  describe('shutdownDevice', () => {
    it('sends device:shutdown (with payload.deviceId) and resolves on device:shutdown-done', async () => {
      setTimeout(() => relay.send({ type: 'device:shutdown-done', sessionId: 'sess-1' }), 10)
      await expect(client.shutdownDevice('sess-1', 'dev-1')).resolves.toBeUndefined()
      const msg = await waitForMessage(relay, 'device:shutdown')
      // deviceId must be in the payload — the agent handler destructures msg.payload.deviceId.
      expect(msg).toMatchObject({ type: 'device:shutdown', sessionId: 'sess-1', payload: { deviceId: 'dev-1' } })
    })

    it('does not resolve on a different session\'s shutdown-done, only the matching one', async () => {
      const p = client.shutdownDevice('sess-1', 'dev-1')
      relay.send({ type: 'device:shutdown-done', sessionId: 'OTHER' })
      // A different session's completion must leave the promise pending.
      const outcome = await Promise.race([
        p.then(() => 'resolved'),
        new Promise<string>((r) => setTimeout(() => r('pending'), 40)),
      ])
      expect(outcome).toBe('pending')
      relay.send({ type: 'device:shutdown-done', sessionId: 'sess-1' })
      await expect(p).resolves.toBeUndefined()
    })

    it('fails on device:shutdown-error instead of waiting out the 30s deadline', async () => {
      // #542. The relay used to resolve this command's session inline and drop the frame when it could
      // not — the only browser command it never answered — so a shutdown addressed to a dead session
      // reported `Request timed out` with no cause, half a minute later.
      //
      // **The relay half alone would not have fixed this caller.** The predicate matched
      // `device:shutdown-done` only, so the new reply would have been ignored and the deadline would run
      // exactly as before — and nothing would say so, because inbound here is `Record<string, unknown>`
      // (#512) and the symptom is identical to the bug.
      const p = client.shutdownDevice('sess-1', 'dev-1')
      const sent = await waitForMessage(relay, 'device:shutdown')
      relay.send({
        type: 'device:shutdown-error', sessionId: 'sess-1',
        requestId: sent['requestId'], message: 'agent offline',
      })
      await expect(p).rejects.toThrow(/agent offline/)
    })

    it('does not take another request\'s shutdown-error as its own answer', async () => {
      // The correlator is optional on this pair, so `correlatesWith` falls back to the session when the
      // reply carries none — but a reply that carries a *different* id is another request's, and taking
      // it would resolve one shutdown with another's outcome. Same shape as the `-done` guard below.
      const p = client.shutdownDevice('sess-1', 'dev-1')
      await waitForMessage(relay, 'device:shutdown')
      relay.send({
        type: 'device:shutdown-error', sessionId: 'sess-1',
        requestId: 'someone-elses', message: 'agent offline',
      })
      const outcome = await Promise.race([
        p.then(() => 'settled', () => 'settled'),
        new Promise<string>((r) => setTimeout(() => r('pending'), 40)),
      ])
      expect(outcome).toBe('pending')
      relay.send({ type: 'device:shutdown-done', sessionId: 'sess-1' })
      await expect(p).resolves.toBeUndefined()
    })
  })

  describe('tap', () => {
    it('sends touch:start then touch:end with coordinates', async () => {
      await client.tap('sess-1', 100, 200)
      const msgs = relay.sentMessages()
      expect(msgs[0]).toMatchObject({ type: 'input:touch:start', sessionId: 'sess-1', payload: { x: 100, y: 200 } })
      expect(msgs[1]).toMatchObject({ type: 'input:touch:end', sessionId: 'sess-1', payload: { x: 100, y: 200 } })
    })

    it('throws when the agent acks input:error (device not booted)', async () => {
      relay.setInputAck('error')
      await expect(client.tap('sess-1', 1, 2)).rejects.toThrow('device not booted')
    })

    // The reason is what lets a caller tell "retry in a moment" from "reconnect" from "never retry".
    // Acting on it is #457; carrying it is this change.
    it('includes the machine-readable reason when the agent sends one', async () => {
      relay.setInputAck('error-with-reason')
      await expect(client.tap('sess-1', 1, 2)).rejects.toThrow(/channel-starting/)
    })

    it('behaves exactly as before for an agent that sends no reason', async () => {
      // The field is required as of #491; an agent outside this repo predating it still omits one, which is the population the branch is for — absence must not change anything.
      relay.setInputAck('error')
      await expect(client.tap('sess-1', 1, 2)).rejects.toThrow('device not booted')
    })

    it('resolves optimistically when an older agent never acks (degradation)', async () => {
      relay.setInputAck('none')
      await expect(client.tap('sess-1', 1, 2)).resolves.toBeUndefined()
    })

    // The input is already on the wire by the time the ack is awaited — `tap` sends both frames first —
    // so a close means "could not confirm", not "was not dispatched". It used to say the latter.
    it('reports a drop mid-input as unconfirmed, not as undispatched', async () => {
      relay.setInputAck('none') // no ack will arrive
      const p = client.tap('sess-1', 1, 2)
      relay.lastClient().close() // drop the connection while awaiting the ack
      const err = await p.catch((e: unknown) => e) as Error
      expect(err.message).toMatch(/could not confirm/i)
      expect(err.message).toMatch(/may have landed/i)
      expect(err.message).toMatch(/do not repeat/i)
    })

    // And it does not depend on the ledger: a close is not evidence about whether the agent acks, so a
    // session that has never answered one still gets the truth rather than an optimistic success.
    it('reports a drop as unconfirmed even on a session that never acked', async () => {
      relay.setInputAck('none')
      const p = client.tap('sess-NEW', 1, 2)
      relay.lastClient().close()
      await expect(p).rejects.toThrow(/could not confirm/i)
    })
  })

  // #457. Silence used to be reported as success, so a tap that never reached the device was reported
  // as landed to a model that then moved on. Two decisions carry the fix, and both are tested here:
  // silence is answered with "could not confirm" rather than "dropped", and whether it is fatal at all
  // is decided by what this session has already done rather than by a negotiated flag.
  //
  // The silent paths each cost the real 2s ack window. Fake timers are not an option — these drive a
  // real WebSocket — so the count of them is kept deliberately small.
  describe('input ack truthfulness (#457)', () => {
    it('throws once a session has acked before and then goes silent', async () => {
      await client.tap('sess-1', 1, 2)          // acks: this agent demonstrably answers input
      relay.setInputAck('none')
      await expect(client.tap('sess-1', 3, 4)).rejects.toThrow(/could not confirm/i)
    })

    // "Dropped" would invite a retry, and `ackInput` awaits a device verify on the first input after a
    // boot or reconnect — so an ack past the window can belong to an input that did land. Repeating it
    // would duplicate it.
    it('says the input may have landed, and does not call it dropped', async () => {
      await client.tap('sess-1', 1, 2)
      relay.setInputAck('none')
      const err = await client.tap('sess-1', 3, 4).catch((e: unknown) => e) as Error
      expect(err.message).toMatch(/may have landed/i)
      expect(err.message).not.toMatch(/dropped/i)
      expect(err.message).toMatch(/do not repeat/i)
    })

    // Only `input:done` is the agent's word. The relay originates `input:error` to this same socket for
    // a terminal input it cannot dispatch, so counting errors would let one agent-offline blip mark a
    // session as acking when its agent may never have answered anything — and every later input would
    // then be reported as unconfirmed on evidence the agent did not produce.
    it('does not treat an input:error as evidence that the agent acks', async () => {
      relay.setInputAck('error')
      await expect(client.tap('sess-1', 1, 2)).rejects.toThrow('device not booted')
      relay.setInputAck('none')
      await expect(client.tap('sess-1', 3, 4)).resolves.toBeUndefined()
    })

    // The relay's own reply, verbatim: `agent offline` with `channel-unavailable`, which is what an
    // older agent's session looks like from here. It must not arm the gate against that agent.
    it('is not armed by the relay answering on an absent agent behalf', async () => {
      relay.setInputAck('none')
      relay.send({ type: 'input:error', sessionId: 'sess-1', message: 'agent offline', reason: 'channel-unavailable' })
      await new Promise((r) => setTimeout(r, 20))
      await expect(client.tap('sess-1', 1, 2)).resolves.toBeUndefined()
    })

    // The ledger is written where messages arrive, not where an ack is awaited — so an ack that missed
    // its own window still teaches us this agent acks. That case is the whole reason for the placement:
    // a ledger kept at the waiter would learn nothing from it.
    it('learns from an ack that arrives after its window expired', async () => {
      relay.setInputAck('none')
      await expect(client.tap('sess-1', 1, 2)).resolves.toBeUndefined() // optimistic, nothing acked
      // The late ack carries the id the first tap minted. Read back, not invented: the ledger records a
      // **correlated** done and only that, so an invented id would test the opposite of this test's subject.
      const sent = relay.sentMessages().filter((m) => m['type'] === 'input:touch:end').at(-1)
      relay.send({ type: 'input:done', sessionId: 'sess-1', requestId: sent!['requestId'] })
      await new Promise((r) => setTimeout(r, 20))
      await expect(client.tap('sess-1', 3, 4)).rejects.toThrow(/could not confirm/i)
      // Two serial 2s windows plus a handshake; vitest's unconfigured default is 5s, which this would
      // otherwise sit at 80% of and flake on a loaded runner.
    }, 15_000)

    it('is not satisfied by an ack carrying no correlator', async () => {
      // **The no-fallback rule, and nothing else held it**: adding `m['requestId'] === undefined ||` to the
      // waiter left all 77 tests passing in the mutation round. A fallback here would keep #499 exactly as
      // it is — an ack that missed its own deadline still matching the next input's waiter — which is the
      // one thing this layer exists to remove. The lifecycle pair (#521) has a fallback because its replies
      // have producers that answer no request; every producer of `input:done` answers a terminal input.
      const ws = relay.lastClient()
      relay.setInputAck('none')
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as Record<string, unknown>
        if (msg['type'] !== 'input:touch:end') return
        ws.send(JSON.stringify({ type: 'input:done', sessionId: msg['sessionId'] })) // no requestId
      })
      // Resolves optimistically rather than on that ack — the session has never produced a matchable one,
      // so `strict` is false. What this pins is that the ack did not *satisfy the waiter*: with a fallback
      // it would, and the assertion below is what tells the two apart.
      await expect(client.tap('sess-1', 1, 2)).resolves.toBeUndefined()

      // Now make the session strict with a correlated ack, then send an uncorrelated one for the next tap.
      relay.setInputAck('done')
      await client.tap('sess-1', 3, 4)
      relay.setInputAck('none')
      await expect(client.tap('sess-1', 5, 6)).rejects.toThrow(/could not confirm/i)
    }, 15_000)

    it('does not learn from an uncorrelated late ack, and says why once', async () => {
      // An agent predating the correlator. Its acks can never match a waiter, so silence on this session is
      // **structural** rather than anomalous — recording it would make every later input report a failure
      // the agent never had a chance to avoid. The skew is logged instead, because nothing else in this
      // system announces an agent's version and dropping the signal silently returns the session to
      // optimistic reporting, which reads exactly like the defect #457 fixed.
      const logged: string[] = []
      const spy = vi.spyOn(console, 'error').mockImplementation((m: unknown) => { logged.push(String(m)) })
      try {
        relay.setInputAck('none')
        await expect(client.tap('sess-1', 1, 2)).resolves.toBeUndefined()
        relay.send({ type: 'input:done', sessionId: 'sess-1' })   // no requestId: an old agent
        await new Promise((r) => setTimeout(r, 20))
        // Still optimistic, because the ledger did not record an ack it cannot match.
        await expect(client.tap('sess-1', 3, 4)).resolves.toBeUndefined()
        relay.send({ type: 'input:done', sessionId: 'sess-1' })
        await new Promise((r) => setTimeout(r, 20))
      } finally { spy.mockRestore() }
      // Once per session, not once per ack: an old agent answers every input this way, and a line per tap
      // would bury the one thing the operator needs to read.
      expect(logged.filter((l) => l.includes('predates input correlation'))).toHaveLength(1)
    }, 15_000)

    // A per-session ledger, not a per-client one: one session's agent acking says nothing about
    // another's. If it were global this would throw.
    it('does not let one session make another strict', async () => {
      await client.tap('sess-1', 1, 2)
      relay.setInputAck('none')
      await expect(client.tap('sess-OTHER', 3, 4)).resolves.toBeUndefined()
    })

    // Regression guard for a discarded design. The first plan retried some reasons inside this client;
    // the design review found that unsafe, because `no-gesture` can mean either "nothing landed" or
    // "the opening frames landed and only the last was refused" and the wire cannot tell them apart.
    // Retrying is the caller's decision, so the client must never re-send on its own.
    it('never re-sends an input on any reason', async () => {
      relay.setInputAck('error-with-reason')
      await expect(client.tap('sess-1', 1, 2)).rejects.toThrow()
      const ends = relay.sentMessages().filter((m) => m['type'] === 'input:touch:end')
      expect(ends).toHaveLength(1)
    })

    it('carries the advice for the reason into the thrown message', async () => {
      relay.setInputAck('error-with-reason') // channel-starting
      await expect(client.tap('sess-1', 1, 2)).rejects.toThrow(REASON_ADVICE['channel-starting'])
    })
  })

  describe('swipe', () => {
    // `scroll { until }` through `run_flow` drags: held still at the end, wobbling, then lifted (flow-runner's holdStill).
    it('passes a hold from run_flow\'s driver to the swipe', async () => {
      const spy = vi.spyOn(client, 'swipe').mockResolvedValue(undefined)
      await makeFlowDriver(client, 'sess-1').swipe([0.5, 0.7], [0.5, 0.3], 300, 150)
      expect(spy).toHaveBeenCalledWith('sess-1', expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number), 300, 150)
      spy.mockRestore()
    })

    // CodeRabbit on #1190: a hold has no waiter for disconnectDevice to settle, so it must see the leave itself, and the
    // finger it put down is lifted before the leave rather than left on the device.
    it('a leave during the hold lifts the finger, sends nothing after the leave, and fails the swipe as left', async () => {
      const swipe = client.swipe('sess-1', 0.5, 0.7, 0.5, 0.3, 40, 2_000).catch((e: unknown) => e)
      await new Promise((r) => setTimeout(r, 150))
      client.disconnectDevice('sess-1')
      expect(await swipe).toBeInstanceOf(SessionLeftError)
      // Flushed by a later request on the same socket rather than by sleeping.
      await client.tap('sess-2', 0.1, 0.1)
      const types = relay.sentMessages().map((m) => m['type'])
      const leave = types.indexOf('session:leave')
      expect(types.slice(leave - 2, leave)).toEqual(['input:touch:cancel', 'input:touch:end'])
      const after = types.slice(leave + 1)
      expect(after.filter((t) => t === 'input:touch:move')).toEqual([])
      expect(after.filter((t) => t === 'input:touch:end')).toHaveLength(1) // sess-2's tap
    })

    // The window between the last move and the lift: the swipe must not send an end of its own after the leave lifted it.
    it('a leave after the last move sends no second end', async () => {
      const swipe = client.swipe('sess-1', 0.5, 0.7, 0.5, 0.3, 1_600).catch((e: unknown) => e)
      await new Promise((r) => setTimeout(r, 1_500))
      client.disconnectDevice('sess-1')
      expect(await swipe).toBeInstanceOf(SessionLeftError)
      await client.tap('sess-2', 0.1, 0.1)
      const mine = relay.sentMessages().filter((m) => m['sessionId'] === 'sess-1').map((m) => m['type'])
      expect(mine.filter((t) => t === 'input:touch:end')).toHaveLength(1)
      expect(mine[mine.length - 1]).toBe('session:leave')
    })

    // CodeRabbit on #1190: a swipe stopped by a replaced socket clears only its own record, so a newer swipe's finger
    // is still lifted by a leave.
    it('a stale swipe does not clear a newer swipe\'s touch, so the leave still lifts it', async () => {
      // Moves a second apart: the stale swipe sleeps through the drop and the reconnect, and wakes after the fresh one
      // began — asserted, not assumed, so a slow reconnect fails here rather than passing for the wrong reason.
      let staleSettled = false
      const stale = client.swipe('sess-1', 0.5, 0.7, 0.5, 0.3, 8_000).catch((e: unknown) => e).finally(() => { staleSettled = true })
      await new Promise((r) => setTimeout(r, 50))
      relay.lastClient().close()
      // The old socket's close lands first, so the reconnect below is not raced by it.
      await vi.waitFor(() => expect(client['ws']).toBeNull())
      await client.connect()
      const fresh = client.swipe('sess-1', 0.5, 0.7, 0.5, 0.2, 40, 2_000).catch((e: unknown) => e)
      expect(staleSettled).toBe(false)
      expect(String(await stale)).toMatch(/could not confirm/i)
      await new Promise((r) => setTimeout(r, 100))
      client.disconnectDevice('sess-1')
      expect(await fresh).toBeInstanceOf(SessionLeftError)
      await client.tap('sess-2', 0.1, 0.1)
      const types = relay.sentMessages().map((m) => m['type'])
      const leave = types.lastIndexOf('session:leave')
      expect(types.slice(leave - 2, leave)).toEqual(['input:touch:cancel', 'input:touch:end'])
    })

    // CodeRabbit on #1190: an old socket's close that lands after a reconnect must not drop the socket that replaced it.
    it('an old socket closing after a reconnect leaves the new one in use', async () => {
      const old = client['ws']!
      await client.connect()
      const closed = new Promise((r) => old.once('close', r))
      old.close()
      await closed
      expect(client['ws']).not.toBeNull()
      await expect(client.tap('sess-2', 0.1, 0.1)).resolves.toBeUndefined()
    })

    // CodeRabbit on #1190: the old socket's close settles only its own waiters; a tap waiting on the new one stays
    // pending through it and settles on its own ack, delivered after the close.
    it('an old socket closing after a reconnect leaves a request on the new one waiting for its ack', async () => {
      relay.setInputAck('none')
      const old = client['ws']!
      await client.connect()
      let settled = false
      const tap = client.tap('sess-1', 0.1, 0.1).finally(() => { settled = true })
      const end = await waitForMessage(relay, 'input:touch:end')
      const closed = new Promise((r) => old.once('close', r))
      old.close()
      await closed
      await new Promise((r) => setTimeout(r, 20))
      expect(settled).toBe(false)
      const started = Date.now()
      relay.send({ type: 'input:done', sessionId: 'sess-1', requestId: end['requestId'] })
      await expect(tap).resolves.toBeUndefined()
      // Its ack settled it, not the deadline.
      expect(Date.now() - started).toBeLessThan(500)
    })

    // CodeRabbit on #1222: a long press and a pinch wait between frames too, and another tool call can reconnect in the
    // meantime (#1213). Their remaining frames must not go out on the replacement socket.
    it('a long press whose socket was replaced while it held sends no end on the new one, and is unconfirmed', async () => {
      const press = client.longPress('sess-1', 0.5, 0.5, 400).catch((e: unknown) => e)
      await new Promise((r) => setTimeout(r, 50))
      relay.lastClient().close()
      await vi.waitFor(() => expect(client['ws']).toBeNull())
      await client.connect()
      const before = relay.sentMessages().length
      expect(String(await press)).toMatch(/could not confirm the input reached the device: the relay connection dropped during the long press/i)
      await client.tap('sess-2', 0.1, 0.1)
      const after = relay.sentMessages().slice(before).filter((m) => m['sessionId'] === 'sess-1')
      expect(after).toEqual([])
    })

    it('a pinch whose socket was replaced mid-way sends no further move or end on the new one, and is unconfirmed', async () => {
      const pinch = client.pinch('sess-1', [[0.4, 0.5], [0.6, 0.5]], [[0.2, 0.5], [0.8, 0.5]], 800).catch((e: unknown) => e)
      await new Promise((r) => setTimeout(r, 50))
      relay.lastClient().close()
      await vi.waitFor(() => expect(client['ws']).toBeNull())
      await client.connect()
      const before = relay.sentMessages().length
      expect(String(await pinch)).toMatch(/could not confirm the input reached the device: the relay connection dropped during the pinch/i)
      await client.tap('sess-2', 0.1, 0.1)
      const after = relay.sentMessages().slice(before).filter((m) => m['sessionId'] === 'sess-1')
      expect(after).toEqual([])
    })

    it('a leave with no swipe open sends the leave alone', async () => {
      client.disconnectDevice('sess-1')
      await client.tap('sess-2', 0.1, 0.1)
      // Exactly the leave: an assertion on what precedes it would pass on a leave that was never sent.
      expect(relay.sentMessages().filter((m) => m['sessionId'] === 'sess-1').map((m) => m['type'])).toEqual(['session:leave'])
    })

    // CodeRabbit on #1190: frames already sent may have reached the device, so a drop mid-swipe is unconfirmed.
    it('a drop during the hold fails the swipe as unconfirmed, not as a product failure', async () => {
      const swipe = client.swipe('sess-1', 0.5, 0.7, 0.5, 0.3, 40, 2_000).catch((e: unknown) => e)
      await new Promise((r) => setTimeout(r, 150))
      relay.lastClient().close()
      const err = await swipe as Error
      expect(err.message).toMatch(/could not confirm/i)
      expect(err.message).toMatch(/may have landed/i)
      expect(err.message).toMatch(/do not repeat/i)
    })

    it('refuses a hold that is not a time, before sending anything', async () => {
      const before = relay.sentMessages().length
      await expect(client.swipe('sess-1', 0.5, 0.7, 0.5, 0.3, 40, Number.POSITIVE_INFINITY)).rejects.toThrow(/swipe hold/)
      await expect(client.swipe('sess-1', 0.5, 0.7, 0.5, 0.3, 40, -1)).rejects.toThrow(/swipe hold/)
      expect(relay.sentMessages().length).toBe(before)
    })

    it('holds still at the end point before the lift when asked to', async () => {
      await client.swipe('sess-1', 0.5, 0.7, 0.5, 0.3, 40, 100)
      await waitForMessage(relay, 'input:touch:end')
      const msgs = relay.sentMessages()
      const end = msgs.findIndex((m) => m['type'] === 'input:touch:end')
      // Ends on the end point before the lift; the cadence and the wobble are holdStill's own test (flow-runner).
      const last = msgs[end - 1]!
      expect(last['type']).toBe('input:touch:move')
      expect(Math.abs((last['payload'] as { y: number }).y - 0.3)).toBeLessThanOrEqual(0.0005 + 1e-9)
    })

    it('sends touch:start, multiple touch:move, and touch:end', async () => {
      await client.swipe('sess-1', 0, 0, 100, 100, 80)
      await waitForMessage(relay, 'input:touch:end')
      const msgs = relay.sentMessages()
      expect(msgs[0]).toMatchObject({ type: 'input:touch:start', payload: { x: 0, y: 0 } })
      expect(msgs[msgs.length - 1]).toMatchObject({ type: 'input:touch:end', payload: { x: 100, y: 100 } })
      const moves = msgs.filter((m) => m['type'] === 'input:touch:move')
      expect(moves.length).toBe(8)
      // Every agent lifts where the last move was: it must be the end, or the swipe stops an eighth short.
      expect(moves[moves.length - 1]).toMatchObject({ payload: { x: 100, y: 100 } })
    })

    // Exactly the end, not 1 × the path: 0.6 + (0.5 − 0.6) × 1 is 0.5000000000000001.
    it('ends its moves on the end point exactly', async () => {
      await client.swipe('sess-1', 0.6, 0.8, 0.5, 0.2, 80)
      await waitForMessage(relay, 'input:touch:end')
      const moves = relay.sentMessages().filter((m) => m['type'] === 'input:touch:move')
      expect(moves[moves.length - 1]!['payload']).toEqual({ x: 0.5, y: 0.2 })
    })
  })

  describe('typeText', () => {
    // Answered off the request rather than on a timer, because the reply must now carry the id the client
    // minted and that id is only knowable once the request has arrived.
    const answerType = (reply: (m: Record<string, unknown>) => Record<string, unknown>) => {
      const ws = relay.lastClient()
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as Record<string, unknown>
        if (msg['type'] === 'input:type') ws.send(JSON.stringify(reply(msg)))
      })
    }

    // CodeRabbit on #1413: the text left before the connection went, so it may have landed — the unconfirmed prefix,
    // which `run_flow` and a capture read, as `awaitInputAck` reports the other inputs.
    it('reports typing whose answer the dropped connection took as unconfirmed', async () => {
      const ws = relay.lastClient()
      ws.on('message', (data) => {
        if ((JSON.parse(String(data)) as Record<string, unknown>)['type'] === 'input:type') ws.close()
      })
      const err = await client.typeText('sess-1', 'hello').then(() => new Error('resolved'), (e: unknown) => e as Error)
      expect(err.message.startsWith(`${UNCONFIRMED_INPUT_PREFIX}: the relay connection dropped before the answer arrived`)).toBe(true)
      expect(err.message).toContain(REASON_ADVICE.unconfirmed)
    })

    it('sends input:type and resolves on input:type-done', async () => {
      answerType((m) => ({ type: 'input:type-done', sessionId: 'sess-1', requestId: m['requestId'] }))
      await expect(client.typeText('sess-1', 'hello')).resolves.toBeUndefined()
      const sent = await waitForMessage(relay, 'input:type')
      expect(sent).toMatchObject({ type: 'input:type', sessionId: 'sess-1', payload: { text: 'hello' } })
      // #1404: no `replace` unless asked, so the wire is as before.
      expect(sent['payload']).toEqual({ text: 'hello' })
    })

    it('sends replace when a flow step replaces the field (#1404)', async () => {
      answerType((m) => ({ type: 'input:type-done', sessionId: 'sess-1', requestId: m['requestId'] }))
      await client.typeText('sess-1', '1234', true)
      expect((await waitForMessage(relay, 'input:type'))['payload']).toEqual({ text: '1234', replace: true })
    })

    it('does not take the previous typing\'s reply', async () => {
      // Both tests here answer with the id the client minted, so dropping `requestId` from the predicate
      // matched either way — the echo made the assertion vacuous, which review measured. A **stale** reply
      // is what tells the two apart, and it is #499's shape for `input:type` specifically: a late
      // `input:type-done` from the previous call landing in this one's waiter.
      // The stale reply is an **error** and the real one a success, so which of the two resolved the call is
      // observable. A first version sent two successes and asserted the request count — 1 either way, so it
      // passed with the correlator check deleted. Asserting a property needs the mutation that removes it to
      // fail, and counting requests was not that.
      answerType((m) => {
        const ws = relay.lastClient()
        setTimeout(() => ws.send(JSON.stringify({
          type: 'input:type-done', sessionId: 'sess-1', requestId: m['requestId'],
        })), 20)
        return { type: 'input:type-error', sessionId: 'sess-1', requestId: 'a-previous-call', message: 'stale' }
      })
      await expect(client.typeText('sess-1', 'hello')).resolves.toBeUndefined()
    }, 20_000)

    it('throws on input:type-error', async () => {
      answerType((m) => ({ type: 'input:type-error', sessionId: 'sess-1', requestId: m['requestId'], message: 'No booted device' }))
      await expect(client.typeText('sess-1', 'x')).rejects.toThrow('No booted device')
    })

    // #1398: `tools.ts` reads the prefix — an environment failure in `run_flow`, "may not have landed" in a capture.
    it.each([
      ['unconfirmed', ''],
      ['invented-in-a-later-release', ' with a reason this build does not know ("invented-in-a-later-release")'],
    ])('reports a type that came back %s as unconfirmed, by the prefix', async (reason, said) => {
      answerType((m) => ({ type: 'input:type-error', sessionId: 'sess-1', requestId: m['requestId'], reason, message: 'could not confirm the text reached the field' }))
      const e = await client.typeText('sess-1', 'x').then(() => new Error('resolved'), (err: unknown) => err as Error)
      expect(e.message.startsWith(`${UNCONFIRMED_INPUT_PREFIX}: the agent answered${said}: could not confirm the text reached the field.`)).toBe(true)
      expect(e.message).toContain(REASON_ADVICE.unconfirmed)
      expect(e.message).not.toMatch(/reconnect/i)
    })
  })

  describe('pressKey', () => {
    it('sends the agent contract { code, modifiers } — not { key }', async () => {
      await client.pressKey('sess-1', 'Enter')
      const msg = await waitForMessage(relay, 'input:key')
      expect(msg).toMatchObject({ type: 'input:key', sessionId: 'sess-1', payload: { code: 'Enter', modifiers: 0 } })
      expect((msg as { payload: Record<string, unknown> }).payload).not.toHaveProperty('key')
    })

    it('maps the Return alias to Enter (no platform maps "Return")', async () => {
      await client.pressKey('sess-1', 'Return')
      const msg = await waitForMessage(relay, 'input:key')
      expect(msg).toMatchObject({ payload: { code: 'Enter', modifiers: 0 } })
    })

    it('passes other KeyboardEvent.code names through unchanged', async () => {
      await client.pressKey('sess-1', 'Backspace')
      const msg = await waitForMessage(relay, 'input:key')
      expect(msg).toMatchObject({ payload: { code: 'Backspace', modifiers: 0 } })
    })

    it('sends a flow\'s modifiers as the HID bitmap', async () => {
      await client.pressKey('sess-1', 'KeyZ', ['ctrl', 'shift'])
      const msg = await waitForMessage(relay, 'input:key')
      expect(msg).toMatchObject({ payload: { code: 'KeyZ', modifiers: 0x03 } })
    })
  })

  describe('longPress', () => {
    it('holds one point for the duration with no moves, and refuses a hold past a minute', async () => {
      const started = Date.now()
      await client.longPress('sess-1', 0.3, 0.7, 100)
      expect(Date.now() - started).toBeGreaterThanOrEqual(95)
      const msgs = relay.sentMessages().filter((m) => String(m['type']).startsWith('input:'))
      expect(msgs.map((m) => m['type'])).toEqual(['input:touch:start', 'input:touch:end'])
      expect(msgs[1]).toMatchObject({ payload: { x: 0.3, y: 0.7 } })
      await expect(client.longPress('sess-1', 0.3, 0.7, 60_001)).rejects.toThrow(/no greater than 60000ms/)
    })

    // Android's adb path replays the hold after the end arrives, so the ack comes that much later than a tap's.
    it('waits for its ack a hold longer than a tap does', async () => {
      const timeouts: number[] = []
      const real = globalThis.setTimeout
      const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
        timeouts.push(ms ?? 0)
        return real(fn, ms)
      }) as typeof setTimeout)
      try {
        await client.longPress('sess-1', 0.5, 0.5, 40)
      } finally {
        spy.mockRestore()
      }
      expect(timeouts).toContain(2_000 + 40)
    })

    // A swipe that stays put is replayed as a long press there too, as long as the swipe lasted.
    it('a swipe waits for its ack its own duration longer than a tap does', async () => {
      const timeouts: number[] = []
      const real = globalThis.setTimeout
      const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
        timeouts.push(ms ?? 0)
        return real(fn, ms)
      }) as typeof setTimeout)
      try {
        await client.swipe('sess-1', 0.5, 0.5, 0.5, 0.5, 80)
      } finally {
        spy.mockRestore()
      }
      expect(timeouts).toContain(2_000 + 80)
    })
  })

  describe('pinch', () => {
    // `pinch:end` carries no position, so the last move must be the end; and the agents inject each move as it
    // arrives, so the pace is set here.
    it('paces eight moves over the duration, ending on the end position', async () => {
      const started = Date.now()
      await client.pinch('sess-1', [[0.4, 0.5], [0.6, 0.5]], [[0.2, 0.5], [0.8, 0.5]], 80)
      expect(Date.now() - started).toBeGreaterThanOrEqual(75)
      const msgs = relay.sentMessages().filter((m) => String(m['type']).startsWith('input:pinch'))
      expect(msgs[0]).toMatchObject({ type: 'input:pinch:start', payload: { f0: { x: 0.4, y: 0.5 }, f1: { x: 0.6, y: 0.5 } } })
      const moves = msgs.filter((m) => m['type'] === 'input:pinch:move')
      expect(moves).toHaveLength(8)
      expect(moves.at(-1)).toMatchObject({ payload: { f0: { x: 0.2 }, f1: { x: 0.8 } } })
      expect(msgs.at(-1)!['type']).toBe('input:pinch:end')
    })
  })

  describe('chrome', () => {
    it('keeps the chrome the relay sent, and answers null when none comes', async () => {
      expect(await client.chrome('sess-1', 20)).toBeNull()
      relay.send({ type: 'session:chrome', sessionId: 'sess-1', payload: { buttons: [], streamType: 'h264' } })
      await settle(relay, client)
      expect(await client.chrome('sess-1', 1)).toEqual({ buttons: [], streamType: 'h264' })
    })
  })

  describe('setNetwork', () => {
    const sets = () => relay.sentMessages().filter((m) => m['type'] === 'network:set' || m['type'] === 'session:leave').map((m) => (m['payload'] as { offline: boolean } | undefined)?.offline ?? m['type'])
    const answerTo = async (type: string, rest: Record<string, unknown>) => {
      const { requestId } = await waitForMessage(relay, 'network:set')
      relay.send({ type, sessionId: 'sess-1', requestId, ...rest })
    }

    it('answers what the device says, remembers it, and brings the device online as it leaves', async () => {
      const going = client.setNetwork('sess-1', true)
      await answerTo('network:state', { payload: { offline: true, available: false, reason: 'awaiting-app' } })
      expect(await going).toEqual({ offline: true, available: false, reason: 'awaiting-app' })
      expect(client.isOffline('sess-1')).toBe(true)
      client.disconnectDevice('sess-1')
      await vi.waitFor(() => expect(sets()).toEqual([true, false, 'session:leave']))
      expect(client.isOffline('sess-1')).toBeUndefined()
    })

    it('does not take an unconfirmed online for one, and sends it again as it leaves', async () => {
      const answers = [{ offline: true, available: true }, { offline: false, available: false, reason: 'state-unconfirmed' }]
      for (const [i, payload] of answers.entries()) {
        const going = client.setNetwork('sess-1', i === 0)
        await vi.waitFor(() => expect(sets()).toHaveLength(i + 1))
        const { requestId } = relay.sentMessages().filter((m) => m['type'] === 'network:set')[i]!
        relay.send({ type: 'network:state', sessionId: 'sess-1', requestId, payload })
        await going
      }
      expect(client.isOffline('sess-1')).toBeUndefined()
      client.disconnectDevice('sess-1')
      await vi.waitFor(() => expect(sets()).toEqual([true, false, false, 'session:leave']))
    })

    it('keeps an offline to undo when an earlier online is answered after it was sent', async () => {
      const both = [client.setNetwork('sess-1', false), client.setNetwork('sess-1', true)]
      await vi.waitFor(() => expect(sets()).toEqual([false, true]))
      relay.sentMessages().filter((m) => m['type'] === 'network:set').forEach((m) => {
        relay.send({ type: 'network:state', sessionId: 'sess-1', requestId: m['requestId'], payload: { offline: (m['payload'] as { offline: boolean }).offline, available: true } })
      })
      await Promise.all(both)
      client.disconnectDevice('sess-1')
      await vi.waitFor(() => expect(sets()).toEqual([false, true, false, 'session:leave']))
    })

    it('is the environment\'s failure when it was refused', async () => {
      const going = client.setNetwork('sess-1', true).catch((e: unknown) => e)
      await answerTo('network:error', { message: 'No booted device' })
      const e = await going
      expect(e).toBeInstanceOf(EnvironmentStepError)
      expect((e as Error).message).toContain('No booted device')
    })

    it('has nothing to undo when the relay says the agent does not take the switch', async () => {
      const going = client.setNetwork('sess-1', true).catch((e: unknown) => e)
      await answerTo('network:error', { message: 'cannot switch', reason: 'unsupported' })
      const e = await going
      expect(e).toBeInstanceOf(NetworkUnsupportedError)
      client.disconnectDevice('sess-1')
      await vi.waitFor(() => expect(sets()).toEqual([true, 'session:leave']))
    })

    it('still undoes an offline the device took before one the relay refused', async () => {
      const first = client.setNetwork('sess-1', true)
      await answerTo('network:state', { payload: { offline: true, available: true } })
      await first
      const second = client.setNetwork('sess-1', true).catch((e: unknown) => e)
      await vi.waitFor(() => expect(sets()).toEqual([true, true]))
      const sent = relay.sentMessages().filter((m) => m['type'] === 'network:set')[1]!
      relay.send({ type: 'network:error', sessionId: 'sess-1', requestId: sent['requestId'], message: 'cannot switch', reason: 'unsupported' })
      expect(await second).toBeInstanceOf(NetworkUnsupportedError)
      client.disconnectDevice('sess-1')
      await vi.waitFor(() => expect(sets()).toEqual([true, true, false, 'session:leave']))
    })

    it('hears what it did not ask for: where a device is, and each time one came back by itself', async () => {
      relay.send({ type: 'network:state', sessionId: 'sess-1', payload: { offline: true, available: true } })
      await settle(relay, client)
      expect(client.isOffline('sess-1')).toBe(true)
      relay.send({ type: 'network:state', sessionId: 'sess-1', payload: { offline: false, available: false, reason: 'enforcement-lost' } })
      await settle(relay, client)
      expect([client.isOffline('sess-1'), client.networkLost('sess-1')]).toEqual([false, 1])
      // Not this client's doing, so a leave changes nothing.
      client.disconnectDevice('sess-1')
      await vi.waitFor(() => expect(sets()).toEqual(['session:leave']))
    })

    it('brings a device it took offline back before it closes, waiting for the answer', async () => {
      const going = client.setNetwork('sess-1', true)
      await answerTo('network:state', { payload: { offline: true, available: true } })
      await going
      let closed = false
      const closing = client.close(1_500).then(() => { closed = true })
      await vi.waitFor(() => expect(sets()).toEqual([true, false]))
      expect(closed).toBe(false)
      const { requestId } = relay.sentMessages().filter((m) => m['type'] === 'network:set')[1]!
      relay.send({ type: 'network:state', sessionId: 'sess-1', requestId, payload: { offline: false, available: true } })
      await closing
      expect(client.tookItOffline('sess-1')).toBe(false)
    })

    it('closes without the answer once it has waited, and at once with nothing to bring back', async () => {
      const at = Date.now()
      await client.close(5_000)
      expect(Date.now() - at).toBeLessThan(1_000)
      expect(sets()).toEqual([])
      const other = new TapflowClient(`ws://localhost:${relay.port}`, 'tflw_pat_test')
      await other.connect()
      void other.setNetwork('sess-1', true).catch(() => {})
      await other.close(50)
      await vi.waitFor(() => expect(sets()).toEqual([true, false]))
    })

    it('waits, as it joins, to hear where a running device is', async () => {
      const heard: unknown[] = []
      client.onNetworkState((id, s) => heard.push([id, s.offline]))
      const joined = (capabilities: string[], streaming = true) => echoReply(relay, 'session:start', { type: 'session:joined', sessionId: 'sess-1', capabilities, streaming })
      joined(['network-control'])
      setTimeout(() => relay.send({ type: 'network:state', sessionId: 'sess-1', payload: { offline: true, available: true } }), 100)
      await client.connectDevice('sess-1')
      expect([client.isOffline('sess-1'), heard]).toEqual([true, [['sess-1', true]]])
    })

    it('takes nothing offline once it is closing', async () => {
      const going = client.setNetwork('sess-1', true)
      await answerTo('network:state', { payload: { offline: true, available: true } })
      await going
      const closing = client.close(200)
      await expect(client.setNetwork('sess-1', true)).rejects.toThrow('stopping')
      await closing
      await vi.waitFor(() => expect(sets()).toEqual([true, false]))
    })

    it('still puts a device found offline back there while it is closing', async () => {
      echoReply(relay, 'session:start', { type: 'session:joined', sessionId: 'sess-2', capabilities: ['network-control'], streaming: true })
      setTimeout(() => relay.send({ type: 'network:state', sessionId: 'sess-2', payload: { offline: true, available: true } }), 100)
      await client.connectDevice('sess-2')
      // Another device's restore is what `close` waits for.
      void client.setNetwork('sess-1', true).catch(() => {})
      const closing = client.close(200)
      void client.setNetwork('sess-2', true).catch(() => {})
      await closing
      await vi.waitFor(() => expect(relay.sentMessages().filter((m) => m['type'] === 'network:set').map((m) => [m['sessionId'], (m['payload'] as { offline: boolean }).offline]))
        .toEqual([['sess-1', true], ['sess-1', false], ['sess-2', true]]))
    })

    it('leaves a switch its own answer while a join waits to hear where the device is', async () => {
      echoReply(relay, 'session:start', { type: 'session:joined', sessionId: 'sess-1', capabilities: ['network-control'], streaming: true })
      const joining = client.connectDevice('sess-1')
      await new Promise((r) => setTimeout(r, 150))
      const going = client.setNetwork('sess-1', true)
      await answerTo('network:state', { payload: { offline: true, available: true } })
      const answered = await Promise.race([going, new Promise((r) => setTimeout(() => r('no answer'), 500))])
      expect(answered).toEqual({ offline: true, available: true })
      await joining
    })

    it('fails a join whose session was left while it waited', async () => {
      echoReply(relay, 'session:start', { type: 'session:joined', sessionId: 'sess-1', capabilities: ['network-control'], streaming: true })
      const joining = client.connectDevice('sess-1').catch((e: unknown) => e)
      await new Promise((r) => setTimeout(r, 150))
      client.disconnectDevice('sess-1')
      expect(await joining).toBeInstanceOf(SessionLeftError)
    })

    it('joins a device that does not say where it is, after a second', async () => {
      echoReply(relay, 'session:start', { type: 'session:joined', sessionId: 'sess-1', capabilities: ['network-control'], streaming: true })
      const at = Date.now()
      await expect(client.connectDevice('sess-1')).resolves.toMatchObject({ streaming: true })
      expect(Date.now() - at).toBeGreaterThan(900)
      expect(client.isOffline('sess-1')).toBeUndefined()
    })

    it('leaves a device it found offline so, and owes one a boot or the agent brought online in between', async () => {
      for (const [rebooted, own] of [[false, false], [true, false], [false, true]]) {
        const c = new TapflowClient(`ws://localhost:${relay.port}`, 'tflw_pat_test'), id = `found-${rebooted}-${own}`
        await c.connect()
        const mine = () => relay.sentMessages().filter((m) => m['sessionId'] === id && m['type'] === 'network:set').map((m) => (m['payload'] as { offline: boolean }).offline)
        const says = (offline: boolean, requestId?: unknown) => relay.send({ type: 'network:state', sessionId: id, ...(requestId ? { requestId } : {}), payload: { offline, available: true } })
        const joining = setInterval(() => { relay.send({ type: 'session:joined', sessionId: id, capabilities: ['network-control'], streaming: true }) }, 10)
        setTimeout(() => says(true), 60)
        await c.connectDevice(id)
        clearInterval(joining)
        if (rebooted) { says(false); await vi.waitFor(() => expect(c.isOffline(id)).toBe(false)) }
        for (const to of [false, true]) {
          const n = mine().length
          const going = c.setNetwork(id, to)
          await vi.waitFor(() => expect(mine()).toHaveLength(n + 1))
          says(to, relay.sentMessages().filter((m) => m['sessionId'] === id && m['type'] === 'network:set').at(-1)!['requestId'])
          await going
          if (own && !to) c.forgetFoundOffline(id)
        }
        await c.close(50)
        await new Promise((r) => setTimeout(r, 30))
        expect(mine(), id).toEqual(rebooted || own ? [false, true, false] : [false, true])
      }
    })

    it('joins at once when the agent has no switch or the device is not running', async () => {
      for (const [capabilities, streaming] of [[[], true], [['network-control'], false]] as const) {
        const c = new TapflowClient(`ws://localhost:${relay.port}`, 'tflw_pat_test')
        await c.connect()
        const timer = setInterval(() => relay.send({ type: 'session:joined', sessionId: 'sess-9', capabilities, streaming }), 10)
        const at = Date.now()
        await c.connectDevice('sess-9')
        clearInterval(timer)
        expect(Date.now() - at).toBeLessThan(800)
        c.disconnect()
      }
    })
  })

  describe('setOrientation / setPosture', () => {
    const chrome = (bodyRotation: number) => ({ type: 'session:chrome', sessionId: 'sess-1', payload: { buttons: [], streamType: 'h264', bodyRotation } })

    it('sends nothing when already there, and otherwise waits for the chrome that names the target', async () => {
      relay.send(chrome(90))
      await settle(relay, client)
      await client.setOrientation('sess-1', 'landscape', 500)
      expect(relay.sentMessages().some((m) => m['type'] === 'input:rotate')).toBe(false)
      const turning = client.setOrientation('sess-1', 'portrait', 1000)
      await waitForMessage(relay, 'input:rotate')
      relay.send(chrome(90))
      relay.send(chrome(0))
      await turning
    })

    it('waits past an empty posture list, and refuses a device with none as one that lacks them', async () => {
      relay.send({ type: 'device:postures', sessionId: 'sess-1', payload: { postures: [], currentId: null } })
      await settle(relay, client)
      await expect(client.setPosture('sess-1', 'folded', 100)).rejects.toBeInstanceOf(DeviceLacksError)
      const folding = client.setPosture('sess-1', 'folded', 1000)
      // A second empty list while it waits must not end the wait either.
      relay.send({ type: 'device:postures', sessionId: 'sess-1', payload: { postures: [], currentId: null } })
      await settle(relay, client)
      relay.send({ type: 'device:postures', sessionId: 'sess-1', payload: { postures: [{ id: '1', label: 'Folded' }, { id: '2', label: 'Unfolded' }], currentId: '2' } })
      const sent = await waitForMessage(relay, 'input:posture')
      expect(sent).toMatchObject({ payload: { postureId: '1' } })
      relay.send({ type: 'device:postures', sessionId: 'sess-1', payload: { postures: [{ id: '1', label: 'Folded' }, { id: '2', label: 'Unfolded' }], currentId: '1' } })
      await folding
    })

    it('sends nothing when the device is already in that posture', async () => {
      relay.send({ type: 'device:postures', sessionId: 'sess-1', payload: { postures: [{ id: '1', label: 'Folded' }, { id: '2', label: 'Unfolded' }], currentId: '1' } })
      await settle(relay, client)
      await client.setPosture('sess-1', 'folded', 500)
      expect(relay.sentMessages().some((m) => m['type'] === 'input:posture')).toBe(false)
    })
  })

  describe('pressButton', () => {
    it('sends the agent contract { name } — not { button }', async () => {
      await client.pressButton('sess-1', 'home')
      const msg = await waitForMessage(relay, 'input:button')
      expect(msg).toMatchObject({ type: 'input:button', sessionId: 'sess-1', payload: { name: 'home' } })
      expect((msg as { payload: Record<string, unknown> }).payload).not.toHaveProperty('button')
      expect((msg as { payload: Record<string, unknown> }).payload).not.toHaveProperty('phase')
    })
  })

  // Reverting all four predicates from `requestId` back to `sessionId` left this suite green, because the
  // fixtures echo the id and both fields then agree. These distinguish the two: a reply with the right
  // session and the wrong correlator must not resolve, which is only true if the client matches on the
  // correlator.
  describe('correlator matching', () => {
    it('does not resolve installApp on a reply for another request', async () => {
      const ws = relay.lastClient()
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as Record<string, unknown>
        if (msg['type'] !== 'app:install') return
        ws.send(JSON.stringify({ type: 'app:install-done', sessionId: 'sess-1', requestId: 'someone-elses' }))
      })
      const pending = client.installApp('sess-1', 42)
      const settled = await Promise.race([
        pending.then(() => 'resolved').catch(() => 'rejected'),
        new Promise<string>((r) => setTimeout(() => r('still-waiting'), 150)),
      ])
      expect(settled).toBe('still-waiting')
    })

    it('does not resolve clearState on a reply for another request', async () => {
      // `clearState` had no test at all, which is why the plan's "seven fixtures to rewrite" became four.
      const ws = relay.lastClient()
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as Record<string, unknown>
        if (msg['type'] !== 'app:clear-state') return
        ws.send(JSON.stringify({ type: 'app:clear-state-done', sessionId: 'sess-1', requestId: 'someone-elses' }))
      })
      const settled = await Promise.race([
        client.clearState('sess-1', 'com.example.app').then(() => 'resolved').catch(() => 'rejected'),
        new Promise<string>((r) => setTimeout(() => r('still-waiting'), 150)),
      ])
      expect(settled).toBe('still-waiting')
    })

    // ── L5b′: the lifecycle pair, whose correlator is optional ─────────────────────────────────
    //
    // Different from the four above: an absent `requestId` is **accepted** here, because
    // `device:ready` and `device:boot-error` have producers that answer no request — the relay replays
    // a cached ready to a re-joining viewer, and an Android stream that dies mid-session reports it as
    // a boot error. What the correlator buys is the rejection of a *mismatched* id.

    it('mints a correlator on device:boot', async () => {
      setTimeout(() => relay.send({ type: 'device:ready', sessionId: 'sess-1' }), 10)
      await client.bootDevice('sess-1', 'dev-1')
      const bootMsg = await waitForMessage(relay, 'device:boot')
      expect(typeof bootMsg['requestId']).toBe('string')
      expect(bootMsg['requestId']).not.toBe('')
    })

    it('does not resolve a boot on a ready carrying another request\'s correlator', async () => {
      const ws = relay.lastClient()
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as Record<string, unknown>
        if (msg['type'] !== 'device:boot') return
        ws.send(JSON.stringify({ type: 'device:ready', sessionId: 'sess-1', requestId: 'someone-elses' }))
      })
      const settled = await Promise.race([
        client.bootDevice('sess-1', 'dev-1').then(() => 'resolved').catch(() => 'rejected'),
        new Promise<string>((r) => setTimeout(() => r('still-waiting'), 150)),
      ])
      expect(settled).toBe('still-waiting')
    })

    it('resolves a boot on the ready that answers it', async () => {
      const ws = relay.lastClient()
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as Record<string, unknown>
        if (msg['type'] !== 'device:boot') return
        ws.send(JSON.stringify({ type: 'device:ready', sessionId: 'sess-1', requestId: msg['requestId'] }))
      })
      await expect(client.bootDevice('sess-1', 'dev-1')).resolves.toBeUndefined()
    })

    it('rejects a boot on the boot-error that answers it, and not on one that does not', async () => {
      const ws = relay.lastClient()
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as Record<string, unknown>
        if (msg['type'] !== 'device:boot') return
        // A diagnosis for someone else's boot first. Accepting it would fail a boot that is still
        // perfectly capable of succeeding, which is the mirror image of the deadline defect.
        ws.send(JSON.stringify({ type: 'device:boot-error', sessionId: 'sess-1', requestId: 'not-mine', message: 'other' }))
        setTimeout(() => ws.send(JSON.stringify({
          type: 'device:boot-error', sessionId: 'sess-1', requestId: msg['requestId'], message: 'mine',
        })), 20)
      })
      await expect(client.bootDevice('sess-1', 'dev-1')).rejects.toThrow('mine')
    })

    it('accepts a ready with no correlator, and says so', async () => {
      // An agent predating the echo, and the relay's own replay. Dropping these would trade a
      // misattribution for a 30s hang, so the fallback stands — but silently falling back is how a
      // half-upgraded fleet stays invisible, so it is logged.
      const logged: string[] = []
      const spy = vi.spyOn(console, 'error').mockImplementation((m: unknown) => { logged.push(String(m)) })
      try {
        setTimeout(() => relay.send({ type: 'device:ready', sessionId: 'sess-1' }), 10)
        await expect(client.bootDevice('sess-1', 'dev-1')).resolves.toBeUndefined()
      } finally { spy.mockRestore() }
      expect(logged.some((l) => l.includes('device:ready') && l.includes('no requestId'))).toBe(true)
    })

    it('is not satisfied by the relay\'s replay, which carries no sessionId at all', async () => {
      // The replay frame is `{ type, payload }`. It is cached state addressed to a **join**, not an
      // answer to a **boot**, and `readySent` is cleared by nothing while an agent is wedged-but-
      // connected — which is exactly when a boot hangs, so the value is stalest when it would be
      // consumed. What keeps it out is the `sessionId` comparison, not the correlator: an optional
      // field can make a frame match more precisely, never make it fail to match.
      //
      // Staged genuinely mid-boot, which matters. In the ordinary sequence this client registers its
      // boot waiter only after `session:start` resolves, and the relay sends its replays during that
      // join — so the replay is dropped before any waiter exists and a test that merely joins first
      // would pass with the comparison deleted.
      const ws = relay.lastClient()
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as Record<string, unknown>
        if (msg['type'] !== 'device:boot') return
        ws.send(JSON.stringify({ type: 'device:ready', payload: { deviceId: 'dev-1' } }))
      })
      const settled = await Promise.race([
        client.bootDevice('sess-1', 'dev-1').then(() => 'resolved').catch(() => 'rejected'),
        new Promise<string>((r) => setTimeout(() => r('still-waiting'), 150)),
      ])
      expect(settled).toBe('still-waiting')
    })

    it('sends the one reply to the boot it answers, not to whichever waited first', async () => {
      // **The correlator\'s actual payoff on this pair, and it is not "both boots resolve".** A superseded
      // boot is answered by nothing at all — `bootSeq` makes every checkpoint in the agent return silently
      // — so one of two overlapping boots times out either way. What the correlator changes is which.
      // `dispatch` resolves the first waiter whose predicate matches and then stops, so on `sessionId` +
      // type alone that single reply went to the boot registered **first**, i.e. the superseded one, and
      // the boot that actually happened was reported as a failure.
      const ws = relay.lastClient()
      const ids: string[] = []
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as Record<string, unknown>
        if (msg['type'] !== 'device:boot') return
        ids.push(msg['requestId'] as string)
        // Answer only the second, the way a real agent does once `bootSeq` has moved on.
        if (ids.length === 2) {
          ws.send(JSON.stringify({ type: 'device:ready', sessionId: 'sess-1', requestId: ids[1] }))
        }
      })

      const first = client.bootDevice('sess-1', 'dev-1')
      const second = client.bootDevice('sess-1', 'dev-1')

      await expect(second).resolves.toBeUndefined()
      expect(await Promise.race([
        first.then(() => 'resolved').catch(() => 'rejected'),
        new Promise<string>((r) => setTimeout(() => r('still-waiting'), 150)),
      ])).toBe('still-waiting')
      first.catch(() => { /* it times out on its own deadline; nothing here waits for that */ })
    })

    it('mints a correlator on device:shutdown', async () => {
      // `bootDevice` has this and `shutdownDevice` did not, and the two tests either side of it cannot
      // stand in: `toMatchObject` ignores a key that is absent, and the mismatch case below still passes
      // against a hardcoded foreign id even when nothing was sent. Leave the id off the wire and the agent
      // has nothing to echo, so `correlatesWith` falls back and resolves `shutdown_device` on *any*
      // shutdown-done for the session — the relay's idle timer or the dashboard's unmount teardown can
      // satisfy a shutdown that has not happened. It also logs "carried no requestId" on every call,
      // blaming the agent for the client's omission.
      setTimeout(() => relay.send({ type: 'device:shutdown-done', sessionId: 'sess-1' }), 10)
      await client.shutdownDevice('sess-1', 'dev-1')
      const msg = await waitForMessage(relay, 'device:shutdown')
      expect(typeof msg['requestId']).toBe('string')
      expect(msg['requestId']).not.toBe('')
    })

    it('does not resolve a shutdown on a done carrying another request\'s correlator', async () => {
      const ws = relay.lastClient()
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as Record<string, unknown>
        if (msg['type'] !== 'device:shutdown') return
        ws.send(JSON.stringify({ type: 'device:shutdown-done', sessionId: 'sess-1', requestId: 'someone-elses' }))
      })
      const settled = await Promise.race([
        client.shutdownDevice('sess-1', 'dev-1').then(() => 'resolved').catch(() => 'rejected'),
        new Promise<string>((r) => setTimeout(() => r('still-waiting'), 150)),
      ])
      expect(settled).toBe('still-waiting')
    })

    it('resolves clearState on its own reply', async () => {
      const ws = relay.lastClient()
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as Record<string, unknown>
        if (msg['type'] !== 'app:clear-state') return
        ws.send(JSON.stringify({ type: 'app:clear-state-done', sessionId: 'sess-1', requestId: msg['requestId'] }))
      })
      await expect(client.clearState('sess-1', 'com.example.app')).resolves.toBeUndefined()
    })
  })

  describe('installApp', () => {
    it('sends app:install and resolves on app:install-done', async () => {
      echoReply(relay, 'app:install', { type: 'app:install-done', sessionId: 'sess-1' })
      await expect(client.installApp('sess-1', 42)).resolves.toBeUndefined()
      // Await the outbound message's arrival (same ws race as bootDevice above).
      expect(await waitForMessage(relay, 'app:install')).toMatchObject({ type: 'app:install', sessionId: 'sess-1', buildId: 42 })
    })

    it('throws on app:install-error', async () => {
      echoReply(relay, 'app:install', { type: 'app:install-error', sessionId: 'sess-1', message: 'Build not found' })
      await expect(client.installApp('sess-1', 99)).rejects.toThrow('Build not found')
    })
  })

  describe('launchApp', () => {
    it('sends app:launch and resolves on app:launch-done', async () => {
      echoReply(relay, 'app:launch', { type: 'app:launch-done', sessionId: 'sess-1' })
      await expect(client.launchApp('sess-1', 42)).resolves.toBeUndefined()
    })

    it('throws on app:launch-error', async () => {
      echoReply(relay, 'app:launch', { type: 'app:launch-error', sessionId: 'sess-1', message: 'Bundle ID not available' })
      await expect(client.launchApp('sess-1', 99)).rejects.toThrow('Bundle ID not available')
    })

    // #1047. An older relay strips the options and an older agent ignores them, and both still answer done.
    it('refuses a malformed applied as an environment failure', async () => {
      echoReply(relay, 'app:launch', { type: 'app:launch-done', sessionId: 'sess-1', applied: { arguments: ['a'] } })
      const err = await client.launchApp('sess-1', 42).catch((e: unknown) => e)
      expect((err as Error).message).toMatch(/malformed list of applied options/)
    })

    it('sends options to a relay that carries them and accepts the applied keys', async () => {
      echoReply(relay, 'agents:list', { type: 'agents:listed', sessions: [], features: ['launch-options'] })
      echoReply(relay, 'app:launch', { type: 'app:launch-done', sessionId: 'sess-1', applied: { arguments: ['flag'], env: [] } })
      const sent = waitForMessage(relay, 'app:launch')
      await expect(client.launchApp('sess-1', 42, { arguments: { flag: true } })).resolves.toEqual({ arguments: ['flag'], env: [] })
      expect(await sent).toMatchObject({ buildId: 42, arguments: { flag: true } })
    })

    it('refuses options before sending when the relay does not carry them', async () => {
      echoReply(relay, 'agents:list', { type: 'agents:listed', sessions: [] })
      const err = await client.launchApp('sess-1', 42, { arguments: { flag: true } }).catch((e: unknown) => e)
      expect((err as Error).message).toMatch(/relay is too old/)
      // run_flow reports it as an environment failure, as the CLI does.
      expect(isEnvironmentStepFailure(err)).toBe(true)
    })

    it('counts an agent-outdated refusal as an environment failure', async () => {
      echoReply(relay, 'agents:list', { type: 'agents:listed', sessions: [], features: ['launch-options'] })
      echoReply(relay, 'app:launch', { type: 'app:launch-error', sessionId: 'sess-1', message: 'agent too old', reason: 'agent-outdated' })
      const err = await client.launchApp('sess-1', 42, { arguments: { flag: true } }).catch((e: unknown) => e)
      expect((err as Error).message).toMatch(/agent too old/)
      expect(isEnvironmentStepFailure(err)).toBe(true)
    })

    it('fails a restart the relay strips or the agent does not name', async () => {
      echoReply(relay, 'agents:list', { type: 'agents:listed', sessions: [], features: ['launch-options'] })
      await expect(client.launchApp('sess-1', 42, { restart: true })).rejects.toThrow(/relay is too old to restart/)
    })

    it('sends a restart, and fails one the agent does not name', async () => {
      echoReply(relay, 'agents:list', { type: 'agents:listed', sessions: [], features: ['launch-options', 'launch-restart'] })
      echoReply(relay, 'app:launch', { type: 'app:launch-done', sessionId: 'sess-1', applied: { arguments: [], env: [] } })
      const sent = waitForMessage(relay, 'app:launch')
      const err = await client.launchApp('sess-1', 42, { restart: true }).catch((e: unknown) => e)
      expect(await sent).toMatchObject({ restart: true })
      expect((err as Error).message).toMatch(/did not say it restarted/)
      expect(isEnvironmentStepFailure(err)).toBe(true)
    })

    it('fails a launch answered without the applied keys', async () => {
      echoReply(relay, 'agents:list', { type: 'agents:listed', sessions: [], features: ['launch-options'] })
      echoReply(relay, 'app:launch', { type: 'app:launch-done', sessionId: 'sess-1' })
      await expect(client.launchApp('sess-1', 42, { arguments: { flag: true } })).rejects.toThrow(/without the launch arguments/)
    })
  })

  describe('screenshot', () => {
    it('calls REST endpoint with PAT and returns buffer', async () => {
      const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47])
      const origFetch = globalThis.fetch

      globalThis.fetch = async (url: RequestInfo | URL, init?: RequestInit) => {
        expect(String(url)).toContain('/api/v1/sessions/sess-1/screenshot')
        expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer tflw_pat_test')
        return new Response(fakePng, { status: 200, headers: { 'Content-Type': 'image/png' } })
      }

      try {
        const buf = await client.screenshot('sess-1')
        expect(buf).toEqual(fakePng)
      } finally {
        globalThis.fetch = origFetch
      }
    })

    it('uses jpeg format query param when requested', async () => {
      const origFetch = globalThis.fetch
      globalThis.fetch = async (url: RequestInfo | URL) => {
        expect(String(url)).toContain('format=jpeg')
        return new Response(Buffer.from([0xff, 0xd8]), { status: 200, headers: { 'Content-Type': 'image/jpeg' } })
      }
      try {
        await client.screenshot('sess-1', 'jpeg')
      } finally {
        globalThis.fetch = origFetch
      }
    })

    it('passes an abort signal to the screenshot request', async () => {
      const controller = new AbortController()
      const origFetch = globalThis.fetch
      globalThis.fetch = async (_url: RequestInfo | URL, init?: RequestInit) => {
        expect(init?.signal).toBe(controller.signal)
        return new Response(Buffer.from([0x89, 0x50, 0x4e, 0x47]), { status: 200 })
      }
      try {
        await client.screenshot('sess-1', 'png', controller.signal)
      } finally {
        globalThis.fetch = origFetch
      }
    })

    it('throws on 401', async () => {
      const origFetch = globalThis.fetch
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } })
      try {
        // Not the relay's bare "Unauthorized": the relay, where the token came from, and the fix.
        await expect(client.screenshot('sess-1')).rejects.toThrow('the relay at http://localhost:')
      } finally {
        globalThis.fetch = origFetch
      }
    })

    it('falls back to the response text when the error body is not JSON', async () => {
      const origFetch = globalThis.fetch
      globalThis.fetch = async () =>
        new Response('Bad Gateway', { status: 502, headers: { 'Content-Type': 'text/plain' } })
      try {
        await expect(client.screenshot('sess-1')).rejects.toThrow('Bad Gateway')
      } finally {
        globalThis.fetch = origFetch
      }
    })
  })

  describe('queryUITree', () => {
    const ELEMENTS = [
      {
        role: 'button',
        label: 'Login',
        identifier: 'com.example.app:id/login',
        frame: { x: 0.25, y: 0.5, width: 0.5, height: 0.0625 },
        enabled: true,
        rawRole: 'android.widget.Button',
      },
    ]

    it('calls the ui-tree REST endpoint with PAT and returns elements', async () => {
      const origFetch = globalThis.fetch
      globalThis.fetch = async (url: RequestInfo | URL, init?: RequestInit) => {
        expect(String(url)).toContain('/api/v1/sessions/sess-1/ui-tree')
        expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer tflw_pat_test')
        return new Response(JSON.stringify({ elements: ELEMENTS }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      try {
        const elements = await client.queryUITree('sess-1')
        expect(elements).toEqual(ELEMENTS)
      } finally {
        globalThis.fetch = origFetch
      }
    })

    it('passes an abort signal to the ui-tree request', async () => {
      const controller = new AbortController()
      const origFetch = globalThis.fetch
      globalThis.fetch = async (_url: RequestInfo | URL, init?: RequestInit) => {
        expect(init?.signal).toBe(controller.signal)
        return new Response(JSON.stringify({ elements: ELEMENTS }), { status: 200 })
      }
      try {
        await client.queryUITree('sess-1', controller.signal)
      } finally {
        globalThis.fetch = origFetch
      }
    })

    it.each([500, 502, 503, 504])('classifies %d as transient query error (retryable)', async (status) => {
      const origFetch = globalThis.fetch
      globalThis.fetch = async () => new Response(JSON.stringify({ error: 'temporary' }), { status })
      try {
        await expect(client.queryUITree('sess-1')).rejects.toBeInstanceOf(TransientQueryError)
      } finally {
        globalThis.fetch = origFetch
      }
    })

    // #1125: an `unknown` reach is a tap nobody checked, so a blip must be retried as a tree read is, not answered so.
    describe('reach', () => {
      const TARGET = { role: 'button' as const, label: 'Go', frame: { x: 0, y: 0, width: 0.5, height: 0.1 } }
      const reachWith = async (fetchImpl: typeof globalThis.fetch) => {
        const origFetch = globalThis.fetch
        globalThis.fetch = fetchImpl
        try {
          return await client.reach('sess-1', [TARGET])
        } finally {
          globalThis.fetch = origFetch
        }
      }

      it.each([500, 502, 503, 504])('classifies %d as transient, for the engine to retry', async (status) => {
        await expect(reachWith(async () => new Response(JSON.stringify({ error: 'temporary' }), { status }))).rejects.toBeInstanceOf(TransientQueryError)
      })

      it('classifies a dropped connection as transient', async () => {
        await expect(reachWith(async () => { throw new TypeError('fetch failed') })).rejects.toBeInstanceOf(TransientQueryError)
      })

      it.each([400, 401, 409])('fails %d as the environment', async (status) => {
        await expect(reachWith(async () => new Response(JSON.stringify({ error: 'refused' }), { status }))).rejects.toBeInstanceOf(EnvironmentStepError)
      })

      it('fails an unknown session as the environment', async () => {
        await expect(reachWith(async () => new Response(JSON.stringify({ error: 'Session not found' }), { status: 404 }))).rejects.toBeInstanceOf(EnvironmentStepError)
      })

      // A session the relay ended will not come back, so neither a 502 nor a dropped socket is worth waiting on.
      it.each([
        ['a 502', async () => new Response(JSON.stringify({ error: 'temporary' }), { status: 502 })],
        ['a dropped connection', async () => { throw new TypeError('fetch failed') }],
      ])('fails %s on an ended session as the environment', async (_, fetchImpl) => {
        relay.send({ type: 'session:terminated', sessionId: 'sess-1', reason: 'agent-disconnected' })
        await settle(relay, client)
        await expect(reachWith(fetchImpl as typeof globalThis.fetch)).rejects.toBeInstanceOf(EnvironmentStepError)
      })

      it('answers unknown from a relay without the route', async () => {
        expect(await reachWith(async () => new Response(JSON.stringify({ error: 'Not found' }), { status: 404 })))
          .toEqual([{ state: 'unknown', reason: 'this relay predates reach' }])
      })
    })

    // #1486: `assertField` polls this, so a blip is retried and a refusal or an older relay is told apart.
    describe('readField', () => {
      const readWith = async (fetchImpl: typeof globalThis.fetch) => {
        const origFetch = globalThis.fetch
        globalThis.fetch = fetchImpl
        try {
          return await client.readField('sess-1')
        } finally {
          globalThis.fetch = origFetch
        }
      }

      it('reads the field, dropping a secure value', async () => {
        expect(await readWith(async () => new Response(JSON.stringify({ field: { identifier: 'pw', placeholder: '', secure: true, value: 'x' } }), { status: 200 })))
          .toEqual({ field: { identifier: 'pw', placeholder: '', secure: true } })
      })

      it.each([502, 504])('classifies %d as transient', async (status) => {
        await expect(readWith(async () => new Response(JSON.stringify({ error: 'temporary' }), { status }))).rejects.toBeInstanceOf(TransientQueryError)
      })

      it.each([403, 409])('fails %d as the environment', async (status) => {
        await expect(readWith(async () => new Response(JSON.stringify({ error: 'refused' }), { status }))).rejects.toBeInstanceOf(EnvironmentStepError)
      })

      it('fails an unknown session as the environment', async () => {
        await expect(readWith(async () => new Response(JSON.stringify({ error: 'Session not found' }), { status: 404 }))).rejects.toBeInstanceOf(EnvironmentStepError)
      })

      // The read's deadline can run out between the headers and the body: retried, as a fetch that failed is.
      it.each([200, 404])('retries a %d whose body was cut off mid-read, never reading it as an old relay', async (status) => {
        const body = new ReadableStream({ start(c) { c.error(new Error('The operation was aborted')) } })
        await expect(readWith(async () => new Response(body, { status }))).rejects.toBeInstanceOf(TransientQueryError)
      })

      it('keeps a 403 whose body was cut off a refusal', async () => {
        const body = new ReadableStream({ start(c) { c.error(new Error('terminated')) } })
        await expect(readWith(async () => new Response(body, { status: 403 }))).rejects.toBeInstanceOf(EnvironmentStepError)
      })

      // 0.34–0.35 answer the route's 404; 0.33 and older answer the dashboard's page.
      it.each([
        ['a 404', async () => new Response(JSON.stringify({ error: 'Not found' }), { status: 404 })],
        ['the dashboard page', async () => new Response('<!doctype html><html></html>', { status: 200 })],
      ])('says a relay that answers %s predates the route', async (_, fetchImpl) => {
        expect(await readWith(fetchImpl as typeof globalThis.fetch)).toEqual({ field: null, reason: 'relay-predates' })
      })
    })

    it.each([
      {},
      { elements: [{}] },
      { elements: [{ role: 'button', label: 'x', frame: { x: 0, y: 0, width: 2, height: 1 }, enabled: true }] },
      { elements: [{ role: 'input', label: 'x', frame: { x: 0, y: 0, width: 1, height: 1 }, enabled: true, secure: 'true' }] },
      { elements: [{ role: 'input', label: 'x', frame: { x: 0, y: 0, width: 1, height: 1 }, enabled: true, focused: 1 }] },
    ])('rejects malformed successful ui-tree responses', async (body) => {
      const origFetch = globalThis.fetch
      globalThis.fetch = async () => new Response(JSON.stringify(body), { status: 200 })
      try {
        await expect(client.queryUITree('sess-1')).rejects.toThrow('invalid response shape')
      } finally {
        globalThis.fetch = origFetch
      }
    })

    it('falls back to the response text when the error body is not JSON', async () => {
      const origFetch = globalThis.fetch
      globalThis.fetch = async () =>
        new Response('Bad Gateway', { status: 502, headers: { 'Content-Type': 'text/plain' } })
      try {
        await expect(client.queryUITree('sess-1')).rejects.toThrow('Bad Gateway')
      } finally {
        globalThis.fetch = origFetch
      }
    })

    it('surfaces the relay error body (e.g. 502 dump failure) as an exception', async () => {
      const origFetch = globalThis.fetch
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ error: 'uiautomator dump produced no XML within 10s' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        })
      try {
        await expect(client.queryUITree('sess-1')).rejects.toThrow('uiautomator dump produced no XML')
      } finally {
        globalThis.fetch = origFetch
      }
    })
  })

  describe('listBuilds', () => {
    it('unwraps { items }, maps uploaded_at→createdAt, and pages through total', async () => {
      const origFetch = globalThis.fetch
      // 3 builds across 2 pages (limit=100 requested; server splits for the test)
      const allBuilds = [
        { id: 7, app_id: 1, version_name: '1.0', build_number: '42', platform: 'ios', status_label: null, uploaded_at: '2026-07-01' },
        { id: 8, app_id: 1, version_name: '1.1', build_number: '43', platform: 'ios', status_label: 'Done', uploaded_at: '2026-07-02' },
        { id: 9, app_id: 1, version_name: '1.2', build_number: '44', platform: 'ios', status_label: null, uploaded_at: '2026-07-03' },
      ]
      globalThis.fetch = async (url: RequestInfo | URL) => {
        const u = new URL(String(url))
        if (u.pathname.endsWith('/apps')) {
          // real server column is bundle_id_key, not bundle_id
          return new Response(JSON.stringify({ items: [{ id: 1, name: 'TheApp', bundle_id_key: 'com.example', platform: 'ios' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        }
        const page = Number(u.searchParams.get('page'))
        const items = page === 0 ? allBuilds.slice(0, 2) : allBuilds.slice(2)
        return new Response(JSON.stringify({ items, total: 3 }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      try {
        const apps = await client.listBuilds()
        expect(apps).toHaveLength(1)
        expect(apps[0].bundleId).toBe('com.example') // from bundle_id_key, not undefined
        // all three builds returned (not just the first page)
        expect(apps[0].builds.map((b) => b.id)).toEqual([7, 8, 9])
        expect(apps[0].builds[0].createdAt).toBe('2026-07-01')
      } finally {
        globalThis.fetch = origFetch
      }
    })

    // An agent writing a flow for an Android build needs that build's ID, not the app's iOS one (#1086).
    it('gives each build its own bundle ID, and the app its ID per platform', async () => {
      const origFetch = globalThis.fetch
      globalThis.fetch = async (url: RequestInfo | URL) => {
        const u = new URL(String(url))
        if (u.pathname.endsWith('/apps')) {
          return new Response(JSON.stringify({ items: [{ id: 1, name: 'Kupp', bundle_id_key: 'no.vg.lab.kupp', bundle_ids: { ios: 'no.vg.lab.kupp', android: 'com.vgkupp' }, platform: 'both' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        }
        const items = [{ id: 3, app_id: 1, version_name: '1.0', build_number: '1', platform: 'android', bundle_id: 'com.vgkupp', status_label: null, uploaded_at: '2026-10-30' }]
        return new Response(JSON.stringify({ items, total: 1 }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      try {
        const [app] = await client.listBuilds()
        expect(app!.bundleIds).toEqual({ ios: 'no.vg.lab.kupp', android: 'com.vgkupp' })
        expect(app!.builds[0]!.bundleId).toBe('com.vgkupp')
      } finally {
        globalThis.fetch = origFetch
      }
    })
  })

  // #512, finding 4. The relay reports a session's fate on three messages and sends them **without closing
  // the socket**, so before this the `close` handler never ran and no waiter was settled.
  //
  // Only `session:terminated` settles anything, and the two that do not are the part worth pinning: both
  // agents reconnect **without restarting the process**, so a request that finishes after the reconnect
  // still answers on the new socket, and rejecting on `rebound` or `agent-away` would fail requests that
  // succeed today. The relay's 15s grace exists to keep exactly those alive.
  describe('session lifecycle (#512, finding 4)', () => {
    const terminated = (sessionId: string) =>
      ({ type: 'session:terminated', sessionId, reason: 'agent-disconnected' })

    it('settles an in-flight install the moment the session is terminated', async () => {
      const install = client.installApp('sess-1', 42)
      await waitForMessage(relay, 'app:install')
      relay.send(terminated('sess-1'))
      const err = await install.catch((e: unknown) => e) as SessionEndedError
      expect(err).toBeInstanceOf(SessionEndedError)
      expect(err.reason).toBe('agent-disconnected')
    })

    // The session being gone is a fact the relay states. Whether the request reached the device before the
    // agent went is not knowable from here, and a message reading as a clean failure would invite a model
    // to repeat a command that may already have run.
    it('separates what is certain from what is not', async () => {
      const install = client.installApp('sess-1', 42)
      await waitForMessage(relay, 'app:install')
      relay.send(terminated('sess-1'))
      const err = await install.catch((e: unknown) => e) as Error
      expect(err.message).toMatch(/session is gone is certain/i)
      expect(err.message).toMatch(/whether the request reached the device is not/i)
      expect(err.message).toMatch(/check device state/i)
    })

    // The reason `Waiter` gained a `sessionId`. This is a long-lived stdio process and a model can hold
    // several sessions, so rejecting the whole array would fail commands on devices that are healthy.
    it("leaves another session's waiter alone", async () => {
      echoReply(relay, 'app:install', { type: 'app:install-done', sessionId: 'sess-1' })
      const install = client.installApp('sess-1', 42)
      relay.send(terminated('other-session'))
      await expect(install).resolves.toBeUndefined()
    })

    it('leaves a session-less waiter alone', async () => {
      const listing = client.listDevices()
      relay.send(terminated('sess-1'))
      relay.send({ type: 'agents:listed', sessions: [] })
      await expect(listing).resolves.toEqual([])
    })

    // **The mutation guard for the non-boot half of the design.** Rejecting a non-boot request here is
    // the obvious-looking change and it is a regression. Boots are answered by the relay rather than
    // settled here — see the #885 block below.
    it('does NOT settle an in-flight request on rebound — the reply can still arrive', async () => {
      echoReply(relay, 'app:install', { type: 'app:install-done', sessionId: 'sess-1' })
      const install = client.installApp('sess-1', 42)
      relay.send({ type: 'session:rebound', sessionId: 'sess-1', capabilities: [] })
      await expect(install).resolves.toBeUndefined()
    })

    it('does NOT settle an in-flight request on agent-away — the relay is still holding the session', async () => {
      echoReply(relay, 'app:install', { type: 'app:install-done', sessionId: 'sess-1' })
      const install = client.installApp('sess-1', 42)
      relay.send({ type: 'session:agent-away', sessionId: 'sess-1' })
      await expect(install).resolves.toBeUndefined()
    })

    // **The sharpest case in this change.** A session that has never acked takes the optimistic path, which
    // is the *first input after a boot* — and `agent-away` is exactly when its ack cannot come, because the
    // relay only refuses inputs sent after the agent went and this one is already in flight. Without the
    // away check this resolves, reporting a tap that could not have been delivered as landed: #457's defect
    // reached through a door this client can now see through.
    it('does not report an input as landed while the relay says the agent is away', async () => {
      relay.setInputAck('none')
      relay.send({ type: 'session:agent-away', sessionId: 'sess-1' })
      await settle(relay, client)
      const err = await client.tap('sess-1', 1, 2).catch((e: unknown) => e) as Error
      expect(err).toBeInstanceOf(Error)
      expect(err.message).toMatch(/could not confirm/i)
      expect(err.message).toMatch(/went away/i)
      expect(err.message).toMatch(/may have landed/i)
    }, 15_000)

    // A rebound session answers commands with `No booted device`, which is true and points a model nowhere:
    // the simulator is booted and the app is on screen. Saying the device reset would send it to reinstall
    // an app that is running.
    it('explains a later failure on a rebound session as a reconnect, not as a device reset', async () => {
      relay.send({ type: 'session:rebound', sessionId: 'sess-1', capabilities: [] })
      await settle(relay, client)
      echoReply(relay, 'app:launch', { type: 'app:launch-error', sessionId: 'sess-1', message: 'No booted device' })
      const err = await client.launchApp('sess-1', 42).catch((e: unknown) => e) as Error
      expect(err.message).toMatch(/No booted device/)
      expect(err.message).toMatch(/boot_device again/i)
      expect(err.message).not.toMatch(/reset/i)
    })

    // The relay answers an undispatchable shutdown as of #542, so this check is no longer the difference
    // between a diagnosis and 30s of nothing. What it still buys is a round trip and a better cause: the
    // relay's answer for a session it has dropped is `Session not found`, while this names *why* it was
    // dropped and throws the type the tool layer branches on.
    it('refuses a shutdown on a terminated session instead of waiting out 30s of silence', async () => {
      relay.send(terminated('sess-1'))
      await settle(relay, client)
      await expect(client.shutdownDevice('sess-1', 'dev-1')).rejects.toBeInstanceOf(SessionEndedError)
      expect(relay.sentMessages().find((m) => m['type'] === 'device:shutdown')).toBeUndefined()
    })

    it('takes all three with nothing pending', async () => {
      relay.send({ type: 'session:agent-away', sessionId: 'sess-1' })
      relay.send({ type: 'session:rebound', sessionId: 'sess-1', capabilities: [] })
      relay.send(terminated('sess-1'))
      const listing = client.listDevices()
      relay.send({ type: 'agents:listed', sessions: [] })
      await expect(listing).resolves.toEqual([])
    })

    // `SessionTerminatedReason` has one member, so anything else means a relay newer than this client. The
    // comment on that branch says inventing `agent-disconnected` for a cause we cannot name is what
    // `reason` exists to stop — and with every test sending `agent-disconnected`, collapsing the ternary to
    // that constant was green.
    it('reads a reason it does not know as unknown rather than inventing one', async () => {
      const install = client.installApp('sess-1', 42)
      await waitForMessage(relay, 'app:install')
      relay.send({ type: 'session:terminated', sessionId: 'sess-1', reason: 'evicted-by-something-newer' })
      const err = await install.catch((e: unknown) => e) as SessionEndedError
      expect(err.reason).toBe('unknown')
      expect(err.message).not.toMatch(/agent-disconnected/)
    })

    // **A join is not a boot.** A draft deleted the whole lifecycle entry on `session:joined`, which undid
    // `needsReboot` silently — and `connect_device` is a tool a model calls freely, with the relay letting a
    // socket re-join the session it already holds. The reason for every later failure went with it.
    it('keeps the reboot note across a re-join', async () => {
      relay.send({ type: 'session:rebound', sessionId: 'sess-1', capabilities: [] })
      await settle(relay, client)
      echoReply(relay, 'session:start', { type: 'session:joined', sessionId: 'sess-1', capabilities: [] })
      await client.connectDevice('sess-1')

      echoReply(relay, 'app:launch', { type: 'app:launch-error', sessionId: 'sess-1', message: 'No booted device' })
      const err = await client.launchApp('sess-1', 42).catch((e: unknown) => e) as Error
      expect(err.message).toMatch(/boot_device again/i)
    })

    // The half of a re-join that *does* reset: a socket that dropped inside the hold window missed whichever
    // outcome arrived while it was gone, so it starts from "not away" and lets the relay restate it.
    it('starts a re-join from not-away', async () => {
      relay.send({ type: 'session:agent-away', sessionId: 'sess-1' })
      await settle(relay, client)
      echoReply(relay, 'session:start', { type: 'session:joined', sessionId: 'sess-1', capabilities: [] })
      await client.connectDevice('sess-1')

      echoReply(relay, 'app:launch', { type: 'app:launch-error', sessionId: 'sess-1', message: 'nope' })
      const err = await client.launchApp('sess-1', 42).catch((e: unknown) => e) as Error
      expect(err.message).toBe('nope')
    })

    // `needsReboot` is cleared only by a boot, so a flapping agent has it and `away` set at once. Only
    // `away` is current, and advising `boot_device` there names a call the relay refuses with `agent offline`.
    it('reports a live agent-away over a stale rebound', async () => {
      relay.send({ type: 'session:agent-away', sessionId: 'sess-1' })
      relay.send({ type: 'session:rebound', sessionId: 'sess-1', capabilities: [] })
      relay.send({ type: 'session:agent-away', sessionId: 'sess-1' })
      await settle(relay, client)
      echoReply(relay, 'app:launch', { type: 'app:launch-error', sessionId: 'sess-1', message: 'nope' })
      const err = await client.launchApp('sess-1', 42).catch((e: unknown) => e) as Error
      expect(err.message).toMatch(/went away/i)
      expect(err.message).not.toMatch(/boot_device again/i)
    })

    // A boot is the one thing that answers what a rebound cost the session, so it is the one thing that
    // clears the note. Without this the model is told to boot again after every failure on a session it has
    // already booted — a loop the note itself invites. `flow-runner` had this test and this package did not.
    it('stops asking for a reboot once one has happened', async () => {
      relay.send({ type: 'session:rebound', sessionId: 'sess-1', capabilities: [] })
      await settle(relay, client)
      echoReply(relay, 'device:boot', { type: 'device:ready', sessionId: 'sess-1' })
      await client.bootDevice('sess-1', 'dev-1')

      echoReply(relay, 'app:launch', { type: 'app:launch-error', sessionId: 'sess-1', message: 'nope' })
      const err = await client.launchApp('sess-1', 42).catch((e: unknown) => e) as Error
      expect(err.message).toBe('nope')
    })

    // The note decorates seven refusals and only `app:launch-error` was covered, so six call sites could be
    // reverted to a bare error with the suite green. This is the one that matters most: a refused input is
    // what #512's third finding was about.
    it('explains a refused input on a rebound session too', async () => {
      relay.setInputAck('error')
      relay.send({ type: 'session:rebound', sessionId: 'sess-1', capabilities: [] })
      await settle(relay, client)
      const err = await client.tap('sess-1', 1, 2).catch((e: unknown) => e) as Error
      expect(err.message).toMatch(/device not booted/)
      expect(err.message).toMatch(/boot_device again/i)
    })

    // The one path in either client that rebuilds its own prose instead of wrapping the rejection, so the
    // one path where what the relay said about the session used to be dropped. A model whose input timed
    // out on a rebound session was told the ack went unanswered — true, and not the thing it can act on.
    it('names the rebound as the cause when an input times out on a rebound session', async () => {
      await client.tap('sess-1', 1, 2)          // acks, so the session is judged strictly from here
      relay.setInputAck('none')
      relay.send({ type: 'session:rebound', sessionId: 'sess-1', capabilities: [] })
      await settle(relay, client)
      const err = await client.tap('sess-1', 3, 4).catch((e: unknown) => e) as Error
      expect(err.message).toMatch(/could not confirm/i)
      expect(err.message).toMatch(/boot_device again/i)
      // The prose is rebuilt here, so nothing else carries the original rejection's stack.
      expect(err.cause).toBeInstanceOf(Error)
    }, 15_000)

    // `sessionNote`'s three branches are ordered and the terminated one sits on top, but nothing read it:
    // the rejection builds its own prose and `shutdownDevice` reads the field directly. The branch is
    // reached by a command issued *after* the termination, which is what a caller that missed the
    // rejection does next.
    it('explains a command issued after the session ended', async () => {
      relay.send({ type: 'session:terminated', sessionId: 'sess-1', reason: 'agent-disconnected' })
      await settle(relay, client)
      echoReply(relay, 'app:launch', { type: 'app:launch-error', sessionId: 'sess-1', message: 'Session not found' })
      const err = await client.launchApp('sess-1', 42).catch((e: unknown) => e) as Error
      expect(err.message).toMatch(/Session not found/)
      expect(err.message).toMatch(/relay ended this session \(agent-disconnected\)/)
      expect(err.message).toMatch(/list_devices/)
    })

    // **The narrowing is deliberate, so it is pinned in both directions.** The guard is `away`, not "any
    // lifecycle note": a rebound session is answering again — the agent replies `input:error`/`no-session`
    // to an input on it — so silence there is once more the agent's to explain, and a session that has
    // never acked keeps the exemption. Widening the guard to `sessionNote(...) !== undefined` would leave
    // the away test green and silently drop this.
    it('still reports optimistically on a rebound session that has never acked', async () => {
      relay.setInputAck('none')
      relay.send({ type: 'session:rebound', sessionId: 'sess-1', capabilities: [] })
      await settle(relay, client)
      await expect(client.tap('sess-1', 1, 2)).resolves.toBeUndefined()
    }, 15_000)

    // The deadline is the moment the state was held for: a waiter shorter than the relay's 15s grace never
    // hears the outcome message, so the note is the only thing that can say why it gave up. Nothing answers
    // `session:start` in this fixture, so the join runs its full 5s.
    it('carries the note on a deadline, not only on a refusal', async () => {
      relay.send({ type: 'session:agent-away', sessionId: 'sess-2' })
      await settle(relay, client)
      const err = await client.connectDevice('sess-2').catch((e: unknown) => e) as Error
      expect(err.message).toMatch(/Request timed out/)
      expect(err.message).toMatch(/went away/i)
    }, 15_000)

    // #885. A rebound settles nothing client-side: the relay answers the boots the rebind
    // stranded with a correlated `device:boot-error`, because it is the only layer that knows which
    // agent socket each boot went to. Settling here as well would fail a boot the new agent was
    // already handling. What the rebound still does is record `needsReboot`, so the relay's error
    // is classified with the cause attached.
    //
    // `true` when the promise is still pending after the window — long enough for a socket round
    // trip, orders shorter than any deadline under test.
    const stillPending = (p: Promise<unknown>, ms = 150): Promise<boolean> =>
      Promise.race([
        p.then(() => false, () => false),
        new Promise<boolean>((r) => setTimeout(() => r(true), ms)),
      ])

    it('leaves a pending boot alone on rebound — the relay answers it', async () => {
      const boot = client.bootDevice('sess-1', 'dev-1')
      const req = await waitForMessage(relay, 'device:boot')
      relay.send({ type: 'session:rebound', sessionId: 'sess-1', capabilities: [] })
      expect(await stillPending(boot)).toBe(true)
      // The relay's answer to the stranded boot, correlated to this request:
      relay.send({
        type: 'device:boot-error', sessionId: 'sess-1', requestId: req['requestId'],
        message: 'session sess-1 rebounded to a new agent while this boot was in flight',
      })
      const err = await boot.catch((e: unknown) => e) as Error
      expect(err).toBeInstanceOf(Error)
      // The session is alive, only its device binding is gone — never the terminated shape.
      expect(err).not.toBeInstanceOf(SessionEndedError)
      // The relay's prose, not the old client-side "Boot failed" prefix: this failure is built
      // from the correlated `device:boot-error` the relay sent, via `failed()`.
      expect(err.message).toContain('sess-1')
      expect(err.message).toMatch(/rebounded/)
      expect(err.message).toContain('the agent reconnected and cleared its device binding')
    })

    // The rejection above would be worthless if the tools layer read it as product. This feeds the
    // exact rejection through `makeFlowDriver`'s guard — the classifier every `run_flow` step failure
    // travels through — and holds the environmental retype there instead of trusting the prose.
    it('classifies a relay-settled stranded boot as environmental through the tools guard', async () => {
      const boot = client.bootDevice('sess-1', 'dev-1')
      const req = await waitForMessage(relay, 'device:boot')
      relay.send({ type: 'session:rebound', sessionId: 'sess-1', capabilities: [] })
      relay.send({
        type: 'device:boot-error', sessionId: 'sess-1', requestId: req['requestId'],
        message: 'session sess-1 rebounded to a new agent while this boot was in flight',
      })
      const bootErr = await boot.catch((e: unknown) => e)
      const fake = { tap: async (): Promise<never> => { throw bootErr } } as unknown as TapflowClient
      const err = await makeFlowDriver(fake, 'sess-1').tap(0.5, 0.5).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(EnvironmentStepError)
      expect(err).not.toBe(bootErr) // retyped, with the original kept as cause
      expect((err as Error).cause).toBe(bootErr)
    })

    // A boot issued *after* the rebound is the recovery boot that restores the binding. The rebound
    // settles nothing here, so this one must survive it and still be answerable — and the stranded
    // boot it replaces is answered by the relay, not by this dispatch.
    it('answers a boot issued after the rebound normally — it is the recovery boot', async () => {
      const stale = client.bootDevice('sess-1', 'dev-1')
      const staleReq = await waitForMessage(relay, 'device:boot')
      relay.send({ type: 'session:rebound', sessionId: 'sess-1', capabilities: [] })
      expect(await stillPending(stale)).toBe(true)
      relay.send({
        type: 'device:boot-error', sessionId: 'sess-1', requestId: staleReq['requestId'],
        message: 'session sess-1 rebounded to a new agent while this boot was in flight',
      })
      await expect(stale).rejects.toBeInstanceOf(Error)
      echoReply(relay, 'device:boot', { type: 'device:ready', sessionId: 'sess-1' })
      const recovery = client.bootDevice('sess-1', 'dev-1')
      await expect(recovery).resolves.toBeUndefined()
    })

    // `agent-away` is the relay's hold window, not an answer: the agent may come back on the same
    // binding, so even a boot keeps waiting through it.
    it('does not cancel a pending boot on agent-away — the grace may still answer it', async () => {
      echoReply(relay, 'device:boot', { type: 'device:ready', sessionId: 'sess-1' })
      const boot = client.bootDevice('sess-1', 'dev-1')
      relay.send({ type: 'session:agent-away', sessionId: 'sess-1' })
      await expect(boot).resolves.toBeUndefined()
    })

    it("leaves another session's boot waiter alone on rebound", async () => {
      const mine = client.bootDevice('sess-1', 'dev-1')
      const mineReq = await waitForMessage(relay, 'device:boot')
      const other = client.bootDevice('sess-2', 'dev-2')
      // `waitForMessage` returns the first match, which is this session's request — wait for the
      // other session's own request instead, or the ready below would carry the wrong correlator.
      const otherReq = await new Promise<Record<string, unknown>>((resolve, reject) => {
        const check = setInterval(() => {
          const found = relay.sentMessages().find((m) => m['type'] === 'device:boot' && m['sessionId'] === 'sess-2')
          if (found) { clearInterval(check); clearTimeout(timer); resolve(found) }
        }, 10)
        const timer = setTimeout(() => { clearInterval(check); reject(new Error('no sess-2 boot arrived')) }, 2000)
      })
      relay.send({ type: 'session:rebound', sessionId: 'sess-1', capabilities: [] })
      // Neither settles on the rebound itself; the other session's boot answers normally.
      expect(await stillPending(mine)).toBe(true)
      relay.send({ type: 'device:ready', sessionId: 'sess-2', requestId: otherReq['requestId'] })
      await expect(other).resolves.toBeUndefined()
      // And this session's stranded boot is answered by the relay, with the cause attached.
      relay.send({
        type: 'device:boot-error', sessionId: 'sess-1', requestId: mineReq['requestId'],
        message: 'session sess-1 rebounded to a new agent while this boot was in flight',
      })
      const err = await mine.catch((e: unknown) => e) as Error
      expect(err.message).toContain('the agent reconnected and cleared its device binding')
    })
  })
})

// The advice is what a language model acts on, so an entry that is missing, blank, or shared with a
// reason whose required action differs would send it the wrong way. `tsc` enforces that every reason
// has a key; none of the rest.
describe('REASON_ADVICE', () => {
  const reasons = Object.keys(REASON_ADVICE) as Array<keyof typeof REASON_ADVICE>

  it('gives every reason non-blank advice', () => {
    for (const r of reasons) expect(REASON_ADVICE[r].trim(), r).not.toBe('')
  })

  it('gives no two reasons the same advice', () => {
    const values = reasons.map((r) => REASON_ADVICE[r])
    expect(new Set(values).size).toBe(values.length)
  })

  // Absence means an agent older than the field: `channel-unavailable`. An unfamiliar value means one newer than this
  // build, which said something this one cannot name — `unconfirmed`, never silence (#1398): until then it was told to
  // reconnect, the wrong move for most reasons a later release adds. `toString` guards the `hasOwn`.
  it.each([undefined, ''])('resolves %j to the channel-unavailable advice', (r) => {
    expect(reasonAdvice(r)).toBe(REASON_ADVICE['channel-unavailable'])
  })

  it.each(['some-future-reason', 'toString'])('resolves %s to the unconfirmed advice', (r) => {
    expect(reasonAdvice(r)).toBe(REASON_ADVICE.unconfirmed)
  })

  it('resolves a known reason to its own advice', () => {
    expect(reasonAdvice('no-gesture')).toBe(REASON_ADVICE['no-gesture'])
  })

  // The one reason whose advice must warn about duplication: it covers both "nothing landed" and
  // "part of the gesture already landed", and a caller that repeats it may duplicate what did.
  it('warns that no-gesture may already have applied part of the input', () => {
    expect(REASON_ADVICE['no-gesture']).toMatch(/duplicate|already/i)
  })

  // Uniqueness alone lets two bodies be swapped, which is how a "retry this" could end up on a reason
  // that must never be retried. These pin the *direction* of each one without freezing its wording —
  // wording stays a judgement call, per the same rule the dashboard's notices follow.
  it.each([
    ['channel-starting', /again/i],          // the only reason whose action is to repeat the input
    ['dispatch-failed', /do not repeat/i],   // stricter than the protocol table, on purpose
    ['unsupported', /do not retry/i],
    ['malformed', /bug/i],
    ['not-booted', /boot_device/],
    ['channel-unavailable', /reconnect/i],
    ['unconfirmed', /before sending it again/i],
  ] as const)('points %s in the right direction', (reason, expected) => {
    expect(REASON_ADVICE[reason]).toMatch(expected)
  })

  // What every unknown reason reads as: it must hold whatever a later reason means, so it never says reconnect.
  it('does not send an unconfirmed input to a reconnect', () => {
    expect(REASON_ADVICE.unconfirmed).not.toMatch(/reconnect/i)
  })

  // And the two that must not be confusable: one says send it again, the other says never.
  it('does not tell the caller to repeat an input that may have doubled', () => {
    expect(REASON_ADVICE['dispatch-failed']).not.toMatch(/safe to send again|try it again/i)
  })
})

describe('the socket identifies its client to the relay (#527, #579)', () => {
  // **Nothing else holds this.** The diff that added ownership changed no test in this package, so
  // deleting the `client` parameter — or minting it per `connect()` instead of per instance — passes the
  // whole suite while costing this client the half of the change it is the beneficiary of: a reconnect
  // that re-joins its own sessions rather than contending with the socket it is replacing.
  it('sends a stable client id on the handshake, and the same one after a reconnect', async () => {
    const relay = createMockRelay()
    const seen: string[] = []
    relay.wss.on('connection', (_ws, req) => {
      seen.push(new URL(req.url ?? '/', 'http://x').searchParams.get('client') ?? '')
    })
    const client = new TapflowClient(`ws://localhost:${relay.port}`, '')
    await client.connect()
    // Disconnect between the two, which is what a reconnect is — and what keeps the first socket from
    // outliving the mock relay's `close()`, which waits on its clients.
    client.disconnect()
    await client.connect()
    client.disconnect()
    await relay.close()

    expect(seen).toHaveLength(2)
    expect(seen[0], 'no client id was sent').not.toBe('')
    expect(seen[1], 'a reconnect introduced itself as a different client').toBe(seen[0])
  })
})

describe('the relay socket', () => {
  let open: { relay: ReturnType<typeof createMockRelay>; client: TapflowClient } | undefined
  afterEach(async () => {
    open?.client.disconnect()
    await open?.relay.close()
  })

  async function connected(onConnection?: (ws: WebSocket, req: IncomingMessage) => void, token = 'tflw_pat_x') {
    const relay = createMockRelay()
    if (onConnection) relay.wss.on('connection', onConnection)
    const client = new TapflowClient(`ws://localhost:${relay.port}`, token)
    open = { relay, client }
    await client.connect()
    return { relay, client }
  }

  function clientClosed(client: TapflowClient): Promise<unknown> {
    const ws = (client as unknown as { ws?: WebSocket | null }).ws
    if (ws === undefined) throw new Error('clientClosed: TapflowClient has no `ws` field to wait on')
    // The client's own close listener was registered first, so it has run once this one fires.
    return ws ? new Promise((resolve) => ws.once('close', resolve)) : Promise.resolve()
  }

  const failure = (request: Promise<unknown>) => request.catch((e: unknown) => e) as Promise<Error>

  it.each([
    ['tflw_pat_test', 'Bearer tflw_pat_test'],
    ['', undefined],
  ])('token %j → Authorization %j on the handshake', async (token, expected) => {
    const seen: (string | undefined)[] = []
    await connected((_ws, req) => seen.push(req.headers.authorization), token)
    expect(seen).toEqual([expected])
  })

  // A relay refusing the token accepts the upgrade and closes 1008 right after, so `connect()` resolves and
  // the first request is what fails.
  describe('a relay close carries its code and reason', () => {
    const away = "the agent's connection to the relay went away, so nothing is reaching the device right now"
    const dropped = 'the relay connection dropped before the acknowledgement arrived (relay closed 1008: Unauthorized: X)'

    it('closed right after open, then a request → the error names the code and reason', async () => {
      const { client } = await connected((ws) => ws.close(1008, 'Unauthorized: X'))
      await clientClosed(client)
      expect((await failure(client.listDevices())).message).toBe('Not connected to relay (relay closed 1008: Unauthorized: X)')
    })

    it.each([
      ['with a reason', 'Unauthorized: X', 'WebSocket closed (relay closed 1008: Unauthorized: X)'],
      ['without a reason', undefined, 'WebSocket closed (relay closed 1008)'],
    ])('closed %s while a request is pending → the error names it', async (_label, reason, expected) => {
      const { client } = await connected((ws) => ws.on('message', () => ws.close(1008, reason)))
      expect((await failure(client.listDevices())).message).toBe(expected)
    })

    it('a reconnect forgets the previous socket\'s close', async () => {
      let connections = 0
      const { client } = await connected((ws) => {
        if (connections++ === 0) ws.close(1008, 'Unauthorized: X')
      })
      await clientClosed(client)
      await client.connect()
      client.disconnect()
      expect((await failure(client.listDevices())).message).toBe('Not connected to relay')
    })

    it('a close this client asked for is not reported as the relay\'s', async () => {
      const { client } = await connected()
      const closed = clientClosed(client)
      client.disconnect()
      await closed
      expect((await failure(client.listDevices())).message).toBe('Not connected to relay')
    })

    it('a close on a session with a note keeps both', async () => {
      const { relay, client } = await connected()
      relay.send({ type: 'session:agent-away', sessionId: 's1' })
      await settle(relay, client)
      const boot = failure(client.bootDevice('s1', 'd1'))
      relay.lastClient().close(1008, 'Unauthorized: X')
      expect((await boot).message).toBe(`WebSocket closed (relay closed 1008: Unauthorized: X) — ${away}`)
    })

    it.each([
      ['without a session note', false, dropped],
      ['with a session note', true, `${away}; ${dropped}`],
    ])('an input the relay closes on before its ack, %s → the error names the close', async (_label, isAway, cause) => {
      const { relay, client } = await connected()
      relay.setInputAck('none')
      if (isAway) {
        relay.send({ type: 'session:agent-away', sessionId: 's1' })
        await settle(relay, client)
      }
      const tap = failure(client.tap('s1', 1, 2))
      relay.lastClient().close(1008, 'Unauthorized: X')
      expect((await tap).message).toContain(`Could not confirm the input reached the device: ${cause}. Do not repeat`)
    })
  })
})

describe('disconnect_device settles what was waiting on the session (#514)', () => {
  let relay: ReturnType<typeof createMockRelay>
  let client: TapflowClient

  beforeEach(async () => {
    relay = createMockRelay()
    // Nothing acks here: every request has to run to its 30s deadline unless something else settles it,
    // which is the point — a test that waited for one would take half a minute.
    relay.setInputAck('none')
    client = new TapflowClient(`ws://localhost:${relay.port}`, '')
    await client.connect()
  })

  afterEach(async () => { client.disconnect(); await relay.close() })

  it('rejects a request that was in flight, instead of leaving it on its deadline', async () => {
    const boot = client.bootDevice('sess-1', 'dev-1').catch((e: unknown) => e)
    await waitForMessage(relay, 'device:boot')
    client.disconnectDevice('sess-1')
    expect(await boot).toBeInstanceOf(SessionLeftError)
  })

  it('names the caller as the cause, not the relay', async () => {
    const boot = client.bootDevice('sess-1', 'dev-1').catch((e: unknown) => e) as Promise<Error>
    await waitForMessage(relay, 'device:boot')
    client.disconnectDevice('sess-1')
    const err = await boot
    // Not `SessionEndedError`: nothing was terminated, and the two advise different next calls.
    expect(err).not.toBeInstanceOf(SessionEndedError)
    expect(err.message).toMatch(/left session sess-1/)
    expect(err.message).toMatch(/connect_device again/)
  })

  it("leaves another session's waiters alone", async () => {
    const a = client.bootDevice('sess-1', 'dev-1').catch(() => 'rejected')
    const b = client.bootDevice('sess-2', 'dev-2').catch(() => 'rejected')
    await waitForMessage(relay, 'device:boot')
    client.disconnectDevice('sess-1')
    expect(await a).toBe('rejected')
    // `sess-2` must still be pending. A leave that emptied the array would settle it too, and every other
    // assertion in this block would still pass.
    const outcome = await Promise.race([b, new Promise((r) => setTimeout(() => r('pending'), 60))])
    expect(outcome).toBe('pending')
  })

  it('a reply for the same session arriving after the leave settles nothing', async () => {
    // #514's measured defect: re-joining reproduces the `sessionId`, so the relay's replayed session state
    // could satisfy a predicate registered before the leave — `boot_device` answering success for a boot
    // the agent never performed. With the waiter gone there is nothing left to satisfy.
    const boot = client.bootDevice('sess-1', 'dev-1').catch((e: unknown) => e) as Promise<Error>
    await waitForMessage(relay, 'device:boot')
    client.disconnectDevice('sess-1')
    expect(await boot).toBeInstanceOf(SessionLeftError)

    // **Asserted on the waiter list, not on the promise.** A first version re-asserted the boot after the
    // late reply, which cannot fail: that promise settled two lines earlier, so a waiter left in the array
    // would `resolve` it to no observable effect. Deleting the `splice` and keeping the `reject` passed it
    // — the one behaviour in this change with the largest consequence, held by nothing.
    const waiters = (client as unknown as { waiters: unknown[] }).waiters
    expect(waiters, 'the leave left a waiter behind for a session it left').toHaveLength(0)

    relay.send({ type: 'device:ready', sessionId: 'sess-1', payload: { deviceId: 'dev-1' } })
    await new Promise((r) => setTimeout(r, 30))
    expect(waiters).toHaveLength(0)
  })

  it('keeps the "may have landed, do not repeat" warning on an input killed by the leave', async () => {
    // **The safety half, and the one a new error class silently removes.** `awaitInputAck` branches on
    // class: an unknown one falls through `if (!timedOut && !disconnected) throw e` and never reaches the
    // "Could not confirm" wording. A model told only that it left the session repeats the tap — the report
    // this package's AGENTS.md forbids, reached by adding a rejection source rather than editing a message.
    const tap = client.tap('sess-1', 100, 200).catch((e: unknown) => e) as Promise<Error>
    await waitForMessage(relay, 'input:touch:end')
    client.disconnectDevice('sess-1')
    const err = await tap
    expect(err.message).toMatch(/reached the device is unknown/)
    expect(err.message).toMatch(/do not repeat/)
    expect(err.message).toMatch(/left session sess-1/)
  })

  it('settles every waiter on the session, not every other one', async () => {
    // The walk splices while iterating, so it runs backwards. Forwards it would skip the element that
    // slides into the index it just removed — with one waiter per session every other test here passes
    // either way, and this is the shape that does not.
    const boot = client.bootDevice('sess-1', 'dev-1').catch(() => 'rejected')
    const url = client.openUrl('sess-1', 'https://example.test').catch(() => 'rejected')
    const clear = client.clearState('sess-1', 'com.example').catch(() => 'rejected')
    await waitForMessage(relay, 'app:clear-state')
    client.disconnectDevice('sess-1')
    expect(await Promise.all([boot, url, clear])).toEqual(['rejected', 'rejected', 'rejected'])
  })

  it('leaves an untagged waiter alone', async () => {
    // `agents:list` registers with no session tag, because it carries none on the wire. A filter widened
    // to `w.sessionId !== undefined && w.sessionId !== sessionId` sweeps it up, and every other test here
    // passes either way because they all use a second *tagged* session.
    const list = client.listDevices().catch(() => 'rejected')
    const boot = client.bootDevice('sess-1', 'dev-1').catch(() => 'rejected')
    await waitForMessage(relay, 'device:boot')
    client.disconnectDevice('sess-1')
    expect(await boot).toBe('rejected')
    const outcome = await Promise.race([list, new Promise((r) => setTimeout(() => r('pending'), 60))])
    expect(outcome).toBe('pending')
  })

  it('a leave that cannot be sent settles nothing, so the close handler still owns those waiters', async () => {
    // **The ordering, made observable.** The `disconnect()` test below cannot see it: the close handler has
    // already emptied the array by then, so both orders look identical. A socket in CLOSING is the state
    // that separates them — `send` throws, the close event has not fired, and the waiters are still there.
    //
    // Settling first would report a leave for a request the socket killed. The relay never saw the leave,
    // and `RelayClosedError` is the truthful diagnosis, so this waiter has to survive for the close
    // handler that is about to run.
    const boot = client.bootDevice('sess-1', 'dev-1').catch(() => 'rejected')
    await waitForMessage(relay, 'device:boot')
    const holder = client as unknown as { ws: { readyState: number } | null }
    const real = holder.ws!
    holder.ws = { readyState: WebSocket.CLOSING }
    try {
      expect(() => client.disconnectDevice('sess-1')).toThrow(/not connected/i)
      const outcome = await Promise.race([boot, new Promise((r) => setTimeout(() => r('pending'), 60))])
      expect(outcome, 'the failed leave settled a waiter it never left').toBe('pending')
    } finally {
      holder.ws = real
    }
  })

  it('a leave on a closed socket throws and settles nothing itself', async () => {
    const boot = client.bootDevice('sess-1', 'dev-1').catch(() => 'rejected')
    await waitForMessage(relay, 'device:boot')
    client.disconnect()
    // The close handler has already cleared every waiter, so `send` throwing must not be what settles
    // them — a leave that never left would otherwise take the waiters of a session it never left.
    expect(() => client.disconnectDevice('sess-1')).toThrow(/not connected/i)
    expect(await boot).toBe('rejected')
  })
})
