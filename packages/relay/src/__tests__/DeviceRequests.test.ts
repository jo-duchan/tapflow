import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { DeviceRequests } from '../DeviceRequests'
import { SessionManager } from '../SessionManager'
import type { Session } from '../SessionManager'

// Every request and answer one at a time: what is kept of each, and what a refused one is told. Over real sockets they
// are driven in the tests of each feature (`clipboard`, `networkControl`, `clearState`, `reboundSettlesBoot`).

type Fake = WebSocket & { send: ReturnType<typeof vi.fn> }
const socket = () => ({ readyState: WebSocket.OPEN, send: vi.fn() }) as unknown as Fake
/** What `ws` has been sent since the last time it was asked. */
const heard = (ws: Fake) => ws.send.mock.calls.splice(0).map(([m]) => JSON.parse(String(m)) as Record<string, unknown>)

describe('a request to a device', () => {
  let agent: Fake
  let holder: Fake
  let session: Session
  let requests: DeviceRequests
  let refusal: string | null
  const deps = {
    captures: { recordInput: vi.fn(), recordNetwork: vi.fn(), noteAppDone: vi.fn() },
    watchers: { tellAction: vi.fn() },
    appLogs: { forgetLaunch: vi.fn() },
    installs: { forget: vi.fn() },
    pendingBoots: { remember: vi.fn(), settle: vi.fn() },
  }

  beforeEach(() => {
    vi.clearAllMocks()
    refusal = null
    ;[agent, holder] = [socket(), socket()]
    const sessions = new SessionManager()
    const [id] = sessions.create(agent, [{ id: 'devA', name: 'A', platform: 'ios', status: 'booted' }], 'mac', 'ios', undefined, ['keyboard-set', 'run-reset', 'network-control'])
    session = sessions.get(id!)!
    session.browserSocket = holder
    requests = new DeviceRequests({ ...deps, sessions, dispatchTarget: () => (refusal === null ? { ok: true, session } : { ok: false, message: refusal }) })
  })

  /** How each request is passed on, by its type, and the error its asker waits for. */
  const ROUTES = [
    ['open-url', 'openUrl', 'open-url:error', true],
    ['app:clear-state', 'clearState', 'app:clear-state-error', true],
    ['device:keyboard-set', 'setKeyboard', 'device:keyboard-set-error', false],
    ['device:run-reset', 'runReset', 'device:run-reset-error', false],
    ['clipboard:read', 'clipboard', 'clipboard:error', true],
    ['clipboard:write', 'clipboard', 'clipboard:error', true],
    ['network:set', 'setNetwork', 'network:error', true],
  ] as const
  const ask = (type: string, method: (typeof ROUTES)[number][1]) => {
    const msg = { type, sessionId: session.id, requestId: 'r1', payload: { apps: ['com.a'] } }
    ;(requests[method] as (ws: WebSocket, msg: unknown) => void)(holder, msg)
    return msg
  }

  it.each(ROUTES)('%s goes to the agent as it came, and is recorded only when it is a person\'s step', (type, method, _error, recorded) => {
    const msg = ask(type, method)
    expect(heard(agent)).toEqual([msg])
    expect(heard(holder)).toEqual([])
    expect(deps.captures.recordInput.mock.calls.map((c: unknown[]) => c[2])).toEqual(recorded ? [msg] : [])
  })

  it.each(ROUTES)('%s that cannot be sent is answered with the reason, and leaves nothing behind', (type, method, error) => {
    refusal = 'agent offline'
    ask(type, method)
    expect(heard(agent)).toEqual([])
    expect(heard(holder)).toEqual([{ type: error, sessionId: session.id, requestId: 'r1', message: 'agent offline' }])
    for (const each of [deps.captures.recordInput, deps.watchers.tellAction, deps.appLogs.forgetLaunch, deps.installs.forget, deps.pendingBoots.remember]) {
      expect(each).not.toHaveBeenCalled()
    }
  })

  describe('answered', () => {
    const answered = (type: string) => {
      const raw = { type, sessionId: session.id, requestId: 'r1', addedByANewerAgent: true }
      requests.answered(raw as unknown as Parameters<DeviceRequests['answered']>[0], raw)
      return raw
    }

    it.each([
      ['app:launch-done', { done: true }], ['app:launch-error', {}],
      ['open-url:done', {}], ['open-url:error', {}],
      ['app:clear-state-done', { done: true }], ['app:clear-state-error', {}],
      ['device:keyboard-set-done', { settled: true }], ['device:keyboard-set-error', { settled: true }],
      ['device:run-reset-done', { settled: true }], ['device:run-reset-error', { settled: true }],
      ['keyboard:toggled', {}],
    ] as [string, { done?: true; settled?: true }][])('%s reaches the holder as it arrived, after %j', (type, { done, settled }) => {
      const raw = answered(type)
      expect(heard(holder)).toEqual([raw])
      expect(deps.captures.noteAppDone).toHaveBeenCalledTimes(done ? 1 : 0)
      expect(deps.pendingBoots.settle).toHaveBeenCalledTimes(settled ? 1 : 0)
    })

    it('is not sent to a holder whose socket is closing', () => {
      Object.assign(holder, { readyState: WebSocket.CLOSING })
      answered('open-url:done')
      const raw = { type: 'clipboard:data' as const, sessionId: session.id, requestId: 'r1' }
      requests.answeredByOwnAgent(agent, raw, raw)
      expect(heard(holder)).toEqual([])
    })
  })
})
