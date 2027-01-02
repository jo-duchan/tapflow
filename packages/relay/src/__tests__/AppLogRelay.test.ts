import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { APP_LOG_BACKPRESSURE_BYTES, AppLogRelay } from '../AppLogRelay'
import { SessionManager } from '../SessionManager'
import type { Session } from '../SessionManager'
import type { Inbound } from '../wire'

// Who an app's output reaches, and what becomes of it over a slow link. Over real sockets, with the installs and launches
// that start it, the same relay is driven in `appLogs.test.ts`.

type Fake = WebSocket & { send: ReturnType<typeof vi.fn>; bufferedAmount: number }
const socket = () => ({ readyState: WebSocket.OPEN, bufferedAmount: 0, send: vi.fn() }) as unknown as Fake
/** What `ws` has been sent since the last time it was asked. */
const heard = (ws: Fake) => ws.send.mock.calls.splice(0).map(([m]) => JSON.parse(String(m)) as Record<string, unknown>)

describe('an app\'s output', () => {
  let now: number
  let session: Session
  let agent: Fake
  let holder: Fake
  let logs: AppLogRelay
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    now = 1_000_000
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    ;[agent, holder] = [socket(), socket()]
    const sessions = new SessionManager()
    const [id] = sessions.create(agent, [{ id: 'devA', name: 'A', platform: 'ios', status: 'booted' }], 'mac', 'ios', undefined, ['app-log-watch'])
    session = sessions.get(id!)!
    Object.assign(session, { owner: 'tab', holderKind: 'dashboard', browserSocket: holder })
    logs = new AppLogRelay(sessions, () => null, () => now)
  })
  afterEach(() => { vi.restoreAllMocks() })

  const say = (of: { watchId: string } | { launchId: string }) => {
    const msg = { type: 'app:log', sessionId: session.id, text: 'line', ...of }
    logs.pass(agent, msg as Inbound<'app:log'>, msg)
  }
  const watching = () => {
    logs.sync(session, { bundleId: 'com.a' })
    return { watchId: heard(agent)[0]!['watchId'] as string }
  }
  const launched = () => {
    logs.launched(session.id, 'l1', holder)
    return { launchId: 'l1' }
  }

  describe.each([['watched', watching], ['of a launch', launched]])('%s', (_kind, begin) => {
    it('reaches the holder, and not over a socket that is closing', () => {
      const of = begin()
      say(of)
      expect(heard(holder)).toHaveLength(1)
      Object.assign(holder, { readyState: WebSocket.CLOSING })
      say(of)
      expect(heard(holder)).toEqual([])
    })

    it('is dropped for a full link, and warned of once a second with how much', () => {
      const of = begin()
      holder.bufferedAmount = APP_LOG_BACKPRESSURE_BYTES
      const drop = () => { say(of); return warn.mock.calls.splice(0).map((c: unknown[]) => /(\d+) app log chunk/.exec(c.join(' '))?.[1]) }
      expect(drop()).toEqual(['1'])
      now += 999
      expect([drop(), drop()]).toEqual([[], []])
      now += 1
      expect(drop()).toEqual(['3'])
      now += 1
      expect(drop()).toEqual([])
      expect(heard(holder)).toEqual([])
      holder.bufferedAmount = APP_LOG_BACKPRESSURE_BYTES - 1
      say(of)
      expect(heard(holder)).toHaveLength(1)
    })

    it('reaches nobody once the session is forgotten', () => {
      const of = begin()
      logs.forget(session.id)
      say(of)
      expect(heard(holder)).toEqual([])
    })
  })

  it('of an earlier launch reaches nobody, nor of this one somebody who did not launch it', () => {
    launched()
    say({ launchId: 'l0' })
    session.browserSocket = socket()
    say({ launchId: 'l1' })
    expect([...heard(holder), ...heard(session.browserSocket as Fake)]).toEqual([])
  })

  it('that is watched does not reach an AI client, even before the watch has been ended for it', () => {
    const of = watching()
    session.holderKind = 'mcp'
    say(of)
    expect(heard(holder)).toEqual([])
  })

  it('is asked for once, and again only for an agent that may have lost the watch', () => {
    const { watchId } = watching()
    logs.sync(session)
    expect(heard(agent)).toEqual([])
    logs.sync(session, { resend: true })
    expect(heard(agent)).toEqual([{ type: 'app:logs:watch', sessionId: session.id, watchId, bundleId: 'com.a' }])
  })

  it('is no longer asked for once forgotten', () => {
    const { watchId } = watching()
    logs.forget(session.id)
    expect(heard(agent)).toEqual([{ type: 'app:logs:unwatch', sessionId: session.id, watchId }])
  })
})
