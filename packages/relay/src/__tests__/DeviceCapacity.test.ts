import { describe, it, expect, beforeEach } from 'vitest'
import { WebSocket } from 'ws'
import { DeviceCapacity } from '../admission/DeviceCapacity'
import type { Session } from '../SessionManager'

// How the relay's sessions become the devices the cap counts, and how one is shut down. Which one goes is
// `capacity.test.ts`; the same rules over real sockets are `hostBootGate.relay.test.ts` and `deviceLease.relay.test.ts`.

interface Agent { readyState: number; sent: unknown[]; send: (data: string) => void }
const agentSocket = (readyState: number = WebSocket.OPEN): Agent => {
  const sent: unknown[] = []
  return { readyState, sent, send: (data) => { sent.push(JSON.parse(data)) } }
}

const GRACE = 60_000
const TTL = 180_000

describe('DeviceCapacity', () => {
  let at: number
  let all: Session[]
  let watched: Set<string>
  let resources: Map<unknown, { memTotalMB: number; reportedAt: number }>
  let noted: string[]
  let agent: Agent

  const device = (id: string, over: Partial<Record<keyof Session, unknown>> = {}): Session => {
    const s = {
      id, deviceId: `dev-${id}`, deviceName: id, agentId: 'mac', agentName: 'mac', devicePlatform: 'ios', agentSocket: agent,
      owner: null, deviceStatus: 'booted', readySent: true, lastBoot: { booterClass: 'automated', at: 1 }, ...over,
    } as unknown as Session
    all.push(s)
    return s
  }
  const capacity = (options: Partial<{ capOverride: number | null; evictionGraceMs: number }> = {}) =>
    new DeviceCapacity({
      get: (id: string) => all.find((s) => s.id === id),
      getAllOnHost: (key: string, keyOf: (s: Session) => string) => all.filter((s) => keyOf(s) === key),
      getResources: (ws: WebSocket) => resources.get(ws),
      watchersOf: (id: string) => (watched.has(id) ? [{}] : []),
      updateDeviceStatus: (id: string, status: string) => { all.find((s) => s.id === id)!.deviceStatus = status as never },
      setReadySent: (id: string, ready: boolean) => { all.find((s) => s.id === id)!.readySent = ready },
      noteShutdownSent: (id: string) => { noted.push(id) },
    } as never, { capOverride: null, bootTtlMs: TTL, ...options }, () => at)
  const view = (s: Session) => capacity().devices([s])[0]

  beforeEach(() => {
    at = 1_000_000
    all = []
    watched = new Set()
    resources = new Map()
    noted = []
    agent = agentSocket()
  })

  describe('devices', () => {
    it('reads an idle device automation left up', () => {
      expect(view(device('a', { devicePlatform: 'android', lastBoot: { booterClass: 'automated', at: 5 } }))).toEqual({
        sessionId: 'a', platform: 'android', automated: true, booted: true, inUse: false, reachable: true, bootedAt: 5,
      })
    })

    it.each([
      ['a person booted it', { lastBoot: { booterClass: 'interactive', at: 1 } }],
      ['nothing here booted it', { lastBoot: undefined }],
      ['it is off', { deviceStatus: 'shutdown' }],
    ])('does not count a device as automation\'s when %s', (_why, over) => {
      expect(view(device('a', over))?.automated).toBe(false)
    })

    it('counts one that automation is booting now, which is not up yet', () => {
      const s = device('a', { deviceStatus: 'shutdown', lastBoot: { booterClass: 'automated', at }, lastBootPending: { requestId: 'b', prev: undefined } })
      expect(view(s)).toMatchObject({ automated: true, booted: false })
    })

    it('does not take one that is booting again for one that can be shut down', () => {
      expect(view(device('a', { lastBoot: { booterClass: 'automated', at }, lastBootPending: { requestId: 'b', prev: undefined } }))?.booted).toBe(false)
    })

    it.each([
      ['held', { owner: 'someone' }],
      ['waiting for a person to come back', { waitingOwner: 'someone' }],
    ])('reads one %s as in use', (_how, over) => {
      expect(view(device('a', over))?.inUse).toBe(true)
    })

    it('reads a watched one as in use, and one whose agent is away as out of reach', () => {
      watched.add('a')
      expect(view(device('a', { agentSocket: agentSocket(WebSocket.CLOSED) }))).toMatchObject({ inUse: true, reachable: false })
    })

    it('leaves out a device on its way down, and takes it back as up when the agent never answers', () => {
      const s = device('a', { deviceStatus: 'shutdown', evictingAt: at })
      at += GRACE - 1
      expect(capacity().isEvicting(s, at)).toBe(true)
      expect(view(s)).toBeUndefined()
      at += 1
      expect(capacity().isEvicting(s, at)).toBe(false)
      expect(view(s)).toMatchObject({ automated: true, booted: true })
    })

    it('forgets a boot nobody answered within its deadline', () => {
      const s = device('a', { deviceStatus: 'shutdown', lastBoot: { booterClass: 'automated', at }, lastBootPending: { requestId: 'b', prev: undefined } })
      at += TTL - 1
      expect(view(s)?.automated).toBe(true)
      at += 1
      expect(view(s)?.automated).toBe(false)
    })
  })

  describe('planFor', () => {
    it('goes by the newest report of the Mac\'s agents, and has no cap before there is one', () => {
      const other = agentSocket()
      const me = device('me', { deviceStatus: 'shutdown', lastBoot: undefined })
      for (const id of ['a', 'b', 'c', 'd']) device(id, { owner: 'someone' })
      device('e', { owner: 'someone', agentSocket: other })
      expect(capacity().planFor(me)).toEqual({ ok: true, evict: [] })
      resources.set(other, { memTotalMB: 64 * 1024, reportedAt: 1 })
      resources.set(agent, { memTotalMB: 8 * 1024, reportedAt: 2 })
      expect(capacity().planFor(me)).toEqual({ ok: false })
      resources.set(other, { memTotalMB: 64 * 1024, reportedAt: 3 })
      expect(capacity().planFor(me)).toEqual({ ok: true, evict: [] })
    })

    it('goes by the cap someone set before the memory, and looks at its own Mac only', () => {
      resources.set(agent, { memTotalMB: 64 * 1024, reportedAt: 1 })
      const me = device('me', { deviceStatus: 'shutdown', lastBoot: undefined })
      device('elsewhere', { agentId: 'other', agentName: 'other', owner: 'someone' })
      expect(capacity({ capOverride: 1 }).planFor(me)).toEqual({ ok: true, evict: [] })
      device('idle')
      expect(capacity({ capOverride: 1 }).planFor(me)).toEqual({ ok: true, evict: ['idle'] })
    })
  })

  describe('evict', () => {
    it('marks the device down before its agent is told', () => {
      const s = device('a')
      let seen: unknown
      agent.send = (data) => { seen = { msg: JSON.parse(data), evictingAt: s.evictingAt, status: s.deviceStatus, ready: s.readySent, noted: [...noted] } }
      capacity().evict('a')
      expect(seen).toEqual({
        msg: { type: 'device:shutdown', sessionId: 'a', payload: { deviceId: 'dev-a' } },
        evictingAt: at, status: 'shutdown', ready: false, noted: ['a'],
      })
    })

    it('leaves a device whose agent is away as it was', () => {
      const s = device('a', { agentSocket: agentSocket(WebSocket.CLOSED) })
      capacity().evict('a')
      capacity().evict('gone')
      expect([s.evictingAt, s.deviceStatus, s.readySent, noted]).toEqual([undefined, 'booted', true, []])
    })
  })

  it('frees one idle device for memory at a time, never the asker\'s', () => {
    const me = device('me', { lastBoot: { booterClass: 'automated', at: 0 } })
    device('newer', { lastBoot: { booterClass: 'automated', at: 9 } })
    device('older', { lastBoot: { booterClass: 'automated', at: 5 } })
    const told = () => agent.sent.map((m) => (m as { sessionId: string }).sessionId)
    const cap = capacity({ evictionGraceMs: 100 })
    cap.freeOneForMemory(me)
    at += 99
    cap.freeOneForMemory(me)
    expect(told()).toEqual(['older'])
    all.find((s) => s.id === 'older')!.evictingAt = undefined
    cap.freeOneForMemory(me)
    cap.freeOneForMemory(me)
    expect(told()).toEqual(['older', 'newer'])
  })
})
