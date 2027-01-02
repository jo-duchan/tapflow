import { describe, it, expect, vi, beforeEach } from 'vitest'
import { WebSocket } from 'ws'
import type { ServiceTier } from '@tapflowio/protocol'
import { DeviceLifecycle } from '../DeviceLifecycle'
import { DEVICE_NOT_SESSIONS } from '../refusals'
import { SessionManager } from '../SessionManager'
import type { Session } from '../SessionManager'

// What each word from an agent about its device changes, and when a shutdown is passed on. The same over real sockets is
// spread over `RelayServer.test.ts`, `agentDevices.test.ts`, `shutdownRequester.test.ts` and `hostBootGate.relay.test.ts`.

type Fake = WebSocket & { send: ReturnType<typeof vi.fn> }
const socket = (readyState: number = WebSocket.OPEN) => ({ readyState, send: vi.fn() }) as unknown as Fake
const heard = (ws: WebSocket | null) => (ws as Fake).send.mock.calls.splice(0).map(([m]) => JSON.parse(String(m)) as Record<string, unknown>)

describe('DeviceLifecycle', () => {
  let sessions: SessionManager
  let session: Session
  let agent: Fake
  let holder: Fake
  let may: boolean
  let order: string[]
  let lifecycle: DeviceLifecycle
  const spy = (name: string) => vi.fn((..._args: unknown[]) => { order.push(name) })
  const deps = {
    boots: { event: spy('event') },
    pendingBoots: { settle: spy('settle') },
    installs: { forget: spy('forget'), coldReady: spy('coldReady') },
    captures: { seal: spy('seal') },
    captureRelay: { bootReady: spy('bootReady') },
    appLogs: { sync: spy('sync'), forgetLaunch: spy('forgetLaunch') },
    watchers: { forward: spy('watchers') },
    shutdownRequesters: { remember: spy('remember'), answer: spy('answer') },
  }
  const TIER: ServiceTier = { name: 'lean', keep: [] }

  /** The agent says `type`, with `more` beside the session. */
  const say = (method: 'booting' | 'bootFailed' | 'ready' | 'shutdownDone' | 'shutdownFailed', more: Record<string, unknown> = {}, sessionId: string | undefined = session.id) => {
    const raw = { type: method, sessionId, addedByANewerAgent: true, ...more }
    ;(lifecycle[method] as (msg: unknown, raw: unknown) => void)({ sessionId, requestId: more['requestId'], payload: more['payload'] }, raw)
    return raw
  }

  beforeEach(() => {
    vi.clearAllMocks()
    order = []
    may = true
    ;[agent, holder] = [socket(), socket()]
    sessions = new SessionManager()
    const [id] = sessions.create(agent, [{ id: 'devA', name: 'A', platform: 'ios', status: 'shutdown' }], 'mac', 'ios', 'mac', [])
    session = sessions.get(id!)!
    session.browserSocket = holder
    lifecycle = new DeviceLifecycle({
      ...deps,
      sessions,
      mayShutDown: () => may,
      reachableTargetWithoutOwnership: (sessionId) => {
        const found = sessions.get(sessionId)
        if (!found) return { ok: false, message: 'Session not found' }
        return found.agentSocket.readyState === WebSocket.OPEN ? { ok: true, session: found } : { ok: false, message: 'agent offline' }
      },
      whoIs: () => ({ user: 'u1', label: 'someone', name: 'Someone' }),
    }, () => 5_000)
  })

  it('does nothing for a session that has gone, except for what waits on the boot itself', () => {
    for (const method of ['booting', 'bootFailed', 'ready', 'shutdownDone', 'shutdownFailed'] as const) say(method, { requestId: 'r' }, 'gone')
    expect(heard(holder)).toEqual([])
    expect(deps.pendingBoots.settle.mock.calls).toEqual([['gone', 'r'], ['gone', 'r']])
    expect(deps.boots.event.mock.calls.map(([e]) => (e as { kind: string }).kind)).toEqual(['boot-error', 'shutdown-done'])
    expect(new Set(order)).toEqual(new Set(['settle', 'event']))
  })

  it('forgets what it knew of the device when a boot begins', () => {
    session.chromeData = {} as never
    session.deviceServiceTier = TIER
    const raw = say('booting')
    expect([session.chromeData, session.deviceServiceTier]).toEqual([undefined, undefined])
    expect(heard(holder)).toEqual([raw])
    expect(deps.watchers.forward.mock.calls).toEqual([[session.id, raw]])
  })

  describe('ready', () => {
    it('makes the device up, and is passed on after everything it changes', () => {
      session.lastBootPending = { requestId: 'r', prev: undefined }
      session.lastBoot = { booterClass: 'automated', at: 1 }
      let seen: unknown
      holder.send.mockImplementation(() => { seen = [session.deviceStatus, session.readySent, session.deviceServiceTier, [...order]] })
      const raw = say('ready', { requestId: 'r', payload: { deviceId: 'devA', cold: true, serviceTier: TIER } })
      expect(heard(holder)).toEqual([raw])
      expect(seen).toEqual(['booted', true, TIER, ['settle', 'coldReady', 'seal', 'event', 'sync', 'bootReady']])
      expect(deps.boots.event.mock.calls).toEqual([[{ kind: 'ready', hostKey: 'mac', sessionId: session.id, cold: true }]])
      expect(deps.appLogs.sync.mock.calls).toEqual([[session, { resend: true }]])
      expect(deps.captureRelay.bootReady.mock.calls).toEqual([[session, 'r']])
      expect(deps.watchers.forward.mock.calls).toEqual([[session.id, raw]])
      expect([session.lastBootPending, session.lastBoot]).toEqual([undefined, { booterClass: 'automated', at: 1 }])
    })

    it('tells the gate once it has settled who started the device', () => {
      session.lastBootPending = { requestId: 'r', prev: undefined }
      let pending: unknown = 'not asked'
      deps.boots.event.mockImplementationOnce(() => { pending = session.lastBootPending })
      say('ready', { requestId: 'r', payload: { deviceId: 'devA', cold: true } })
      expect(pending).toBeUndefined()
    })

    it.each([[true, 1], [undefined, 1], [false, 0]])('starts over what was installed and recorded unless the device was up: cold %s', (cold, times) => {
      say('ready', { payload: { deviceId: 'devA', ...(cold === undefined ? {} : { cold }) } })
      expect(deps.installs.coldReady).toHaveBeenCalledTimes(times)
      expect(deps.captures.seal).toHaveBeenCalledTimes(times)
    })

    it('keeps the tier it knew when the agent does not say, and records who holds a boot nobody tracked', () => {
      session.deviceServiceTier = TIER
      session.holderKind = 'flow-runner'
      say('ready', { payload: { deviceId: 'devA', cold: true } })
      expect(session.deviceServiceTier).toBe(TIER)
      expect(session.lastBoot).toEqual({ booterClass: 'automated', at: 5_000 })
    })

    it('is nobody\'s without a session', () => {
      lifecycle.ready({ type: 'device:ready', payload: { deviceId: 'devA' } } as never, {})
      expect(order).toEqual([])
    })
  })

  describe('a failed boot', () => {
    it('puts back who started the device, and reaches the viewer without a reason an agent gave', () => {
      session.lastBoot = { booterClass: 'automated', at: 1 }
      session.lastBootPending = { requestId: 'r', prev: undefined }
      session.readySent = true
      const { reason: _reason, ...rest } = say('bootFailed', { requestId: 'r', message: 'no', reason: 'host-booting' }) as Record<string, unknown>
      expect(heard(holder)).toEqual([rest])
      expect([session.lastBoot, session.readySent]).toEqual([undefined, true])
      expect(deps.boots.event.mock.calls).toEqual([[{ kind: 'boot-error', sessionId: session.id, requestId: 'r' }]])
    })

    it('with no id is a stream that died: the device no longer streams', () => {
      session.readySent = true
      say('bootFailed', { message: 'stream died' })
      expect(session.readySent).toBe(false)
    })
  })

  describe('a shutdown', () => {
    it('that happened clears what belonged to the running device, then answers who asked', () => {
      Object.assign(session, { deviceStatus: 'booted', readySent: true, deviceServiceTier: TIER, lastBoot: { booterClass: 'automated', at: 1 }, evictingAt: 1 })
      const settled = vi.spyOn(sessions, 'settleShutdown')
      const raw = say('shutdownDone', { requestId: 'r' })
      expect([session.deviceStatus, session.readySent, session.deviceServiceTier, session.lastBoot, session.evictingAt]).toEqual(['shutdown', false, undefined, undefined, undefined])
      expect(deps.installs.forget.mock.calls).toEqual([[session, 'The device shut down']])
      expect(settled).toHaveBeenCalledWith(session.id)
      expect(heard(holder)).toEqual([raw])
      expect(deps.shutdownRequesters.answer.mock.calls).toEqual([[session, 'r', raw]])
      expect(deps.boots.event.mock.calls).toEqual([[{ kind: 'shutdown-done', sessionId: session.id }]])
    })

    it.each([[1, 'booted'], [undefined, 'shutdown']])('that failed makes only a device shut down for room up again: %s', (evictingAt, status) => {
      session.evictingAt = evictingAt
      const undone = vi.spyOn(sessions, 'undoShutdown')
      const raw = say('shutdownFailed', { requestId: 'r', message: 'no' })
      expect([session.evictingAt, session.deviceStatus]).toEqual([undefined, status])
      expect(undone).toHaveBeenCalledWith(session.id)
      expect(heard(holder)).toEqual([raw])
      expect(deps.shutdownRequesters.answer.mock.calls).toEqual([[session, 'r', raw]])
    })
  })

  describe('a client asking for a shutdown', () => {
    const ask = (ws: WebSocket, requestId: string | undefined = 'r', deviceId = 'devA', sessionId = session.id) => {
      const msg = { type: 'device:shutdown', sessionId, ...(requestId === undefined ? {} : { requestId }), payload: { deviceId } }
      lifecycle.requestShutdown(ws, msg as never)
      return msg
    }

    it('reaches the agent once it is known who asked', () => {
      const noted = vi.spyOn(sessions, 'noteShutdown')
      agent.send.mockImplementation(() => { order.push('send') })
      const msg = ask(holder)
      expect(heard(agent)).toEqual([msg])
      expect(heard(holder)).toEqual([])
      expect(order).toEqual(['remember', 'seal', 'forgetLaunch', 'send'])
      expect(deps.shutdownRequesters.remember.mock.calls).toEqual([[holder, session.id, 'r']])
      expect(noted).toHaveBeenCalledWith(session.id, { user: 'u1', label: 'someone', name: 'Someone' })
    })

    it.each([
      ['watches the device', () => { vi.spyOn(sessions, 'isWatching').mockReturnValue(true) }, 'watching the session'],
      ['may not', () => { may = false }, 'held by another client'],
      ['names a session that has gone', () => {}, 'Session not found', 'devA', 'gone'],
      ['reaches no agent', () => { (agent as unknown as { readyState: number }).readyState = WebSocket.CLOSED }, 'agent offline'],
      ['names another device', () => {}, DEVICE_NOT_SESSIONS, 'devB'],
    ])('that %s is told so, with the id it sent if it sent one, and nothing is done', (_why, given, message, deviceId = 'devA', sessionId?: string) => {
      given()
      const noted = vi.spyOn(sessions, 'noteShutdown')
      const asker = socket()
      ask(asker, 'r', deviceId, sessionId)
      lifecycle.requestShutdown(asker, { type: 'device:shutdown', sessionId: sessionId ?? session.id, payload: { deviceId } } as never)
      const [first, second, ...rest] = heard(asker)
      expect(first).toEqual({ type: 'device:shutdown-error', sessionId: sessionId ?? session.id, requestId: 'r', message: expect.stringContaining(message) as string })
      expect(second).not.toHaveProperty('requestId')
      expect(rest).toEqual([])
      expect(heard(agent)).toEqual([])
      expect(noted).not.toHaveBeenCalled()
      expect(order).toEqual([])
    })
  })

  describe('nobody coming back', () => {
    it('shuts the device down', () => {
      const noted = vi.spyOn(sessions, 'noteShutdownSent')
      lifecycle.idleShutdown(session.id)
      expect(heard(agent)).toEqual([{ type: 'device:shutdown', sessionId: session.id, payload: { deviceId: 'devA' } }])
      expect(noted).toHaveBeenCalledWith(session.id)
    })

    it('ends the recording even with the agent away', () => {
      (agent as unknown as { readyState: number }).readyState = WebSocket.CLOSED
      const noted = vi.spyOn(sessions, 'noteShutdownSent')
      lifecycle.idleShutdown(session.id)
      expect(deps.captures.seal.mock.calls).toEqual([[session.id]])
      expect(heard(agent)).toEqual([])
      expect(noted).not.toHaveBeenCalled()
    })
  })
})
