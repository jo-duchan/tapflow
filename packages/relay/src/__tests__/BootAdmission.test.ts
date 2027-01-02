import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { WebSocket } from 'ws'
import { BootAdmission } from '../admission/BootAdmission'
import type { Session } from '../SessionManager'

// What the relay does with a boot around the gate's decision: what it adds to the frame, whom it answers, what it
// records before sending, and when it looks again. Whose turn it is, is `hostBootGate.test.ts`; the messages that reach
// it from a real relay are `hostBootGate.relay.test.ts`.

type Sent = Record<string, unknown>
interface Fake { readyState: number; sent: Sent[]; send: (data: string) => void }
const fakeSocket = (): Fake & WebSocket => {
  const sent: Sent[] = []
  return { readyState: WebSocket.OPEN, sent, send: (data: string) => { sent.push(JSON.parse(data) as Sent) } } as unknown as Fake & WebSocket
}

const WAIT = 60_000

describe('BootAdmission', () => {
  let order: string[]
  let agent: Fake & WebSocket
  let person: Fake & WebSocket
  let refusal: string | null
  let plan: { ok: true; evict: string[] } | { ok: false }
  let resources: { cpuPercent: number; memUsedMB: number; memTotalMB: number } | undefined
  let recording: boolean
  let armed: boolean
  let sessions: Map<string, Session>
  let boots: BootAdmission
  const remember = vi.fn(), bootSent = vi.fn(), forget = vi.fn(), evict = vi.fn(), free = vi.fn(), planFor = vi.fn(), noteBootSent = vi.fn()

  const device = (id: string, over: Partial<Record<keyof Session, unknown>> = {}): Session => {
    const s = {
      id, deviceId: `dev-${id}`, agentId: 'mac', agentName: 'mac', devicePlatform: 'ios', agentSocket: agent, agentCapabilities: [],
      deviceStatus: 'shutdown', holderKind: undefined, readySent: false, ...over,
    } as unknown as Session
    sessions.set(id, s)
    return s
  }
  const boot = (id: string, payload: Record<string, unknown> = {}, ws: WebSocket = person, requestId = `r-${id}`) =>
    boots.request(ws, { type: 'device:boot', sessionId: id, requestId, payload: { deviceId: `dev-${id}`, ...payload } } as never)
  const told = (ws: Fake, type: string) => ws.sent.filter((m) => m['type'] === type)

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 })
    order = []
    agent = fakeSocket()
    person = fakeSocket()
    refusal = null
    plan = { ok: true, evict: [] }
    resources = undefined
    recording = false
    armed = false
    sessions = new Map()
    for (const each of [remember, bootSent, forget, evict, free, planFor, noteBootSent]) each.mockReset()
    planFor.mockImplementation(() => plan)
    const note = (name: string) => () => { order.push(name) }
    remember.mockImplementation(note('remember')); noteBootSent.mockImplementation(note('noteBootSent')); bootSent.mockImplementation(note('bootSent'))
    forget.mockImplementation(note('forget')); evict.mockImplementation(note('evict'))
    const send = agent.send
    agent.send = (data: string) => { order.push(`send ${(JSON.parse(data) as Sent)['type'] as string}`); send(data) }
    boots = build()
  })
  const build = () =>
    new BootAdmission({
      sessions: { getResources: () => resources as never, noteBootSent },
      capacity: { planFor, evict, freeOneForMemory: free },
      pendingBoots: { remember },
      installs: { forget },
      captures: { isRecording: () => recording },
      captureRelay: { mcpArmed: () => armed, bootSent },
      dispatchTarget: (_ws, id) => (refusal === null ? { ok: true, session: sessions.get(id)! } : { ok: false, message: refusal }),
      isExternal: (ws) => ws !== person,
    })
  afterEach(() => { boots.stop(); vi.useRealTimers() })

  describe('the boot the agent is sent', () => {
    it('is the one asked for, with what only the relay knows', () => {
      device('a')
      boot('a', { acceptH264: true })
      expect(agent.sent).toEqual([{
        type: 'device:boot', sessionId: 'a', requestId: 'r-a',
        payload: { deviceId: 'dev-a', acceptH264: true, external: false, automation: false, touchObservations: true, observed: false },
      }])
    })

    it('says when the viewer is outside the network, and when automation is booting', () => {
      device('a', { holderKind: 'flow-runner' })
      boot('a', {}, fakeSocket())
      expect(agent.sent[0]?.['payload']).toMatchObject({ external: true, automation: true })
    })

    it.each([
      ['a person being recorded', undefined, true, false, true],
      ['an MCP client that armed observing', 'mcp', false, true, true],
      // It took the device from the person the recording is of: its own arming decides.
      ['an MCP client that did not, whatever is recorded', 'mcp', true, false, false],
    ])('is observed for %s', (_who, holderKind, isRecording, isArmed, observed) => {
      const s = device('a', { holderKind })
      recording = isRecording
      armed = isArmed
      boot('a')
      expect(agent.sent[0]?.['payload']).toMatchObject({ observed })
      expect(bootSent.mock.calls).toEqual([[s, 'r-a', observed]])
    })

    it('is remembered before it is sent, against the socket it goes to', () => {
      const s = device('a')
      boot('a')
      expect(order).toEqual(['remember', 'noteBootSent', 'bootSent', 'send device:boot'])
      expect(remember.mock.calls).toEqual([['a', 'r-a', agent]])
      expect(s.lastBoot).toEqual({ booterClass: 'interactive', at: 1_000_000 })
    })

    it('leaves who started a device alone when it is already up', () => {
      const s = device('a', { deviceStatus: 'booted' })
      boot('a')
      expect(agent.sent).toHaveLength(1)
      expect(s.lastBoot).toBeUndefined()
    })

    it('goes to a device that is already up even with automation at the cap', () => {
      device('a', { deviceStatus: 'booted', holderKind: 'flow-runner' })
      plan = { ok: false }
      boot('a')
      expect(agent.sent).toHaveLength(1)
    })

    it.each([
      [{ resetMode: 'full-erase' }, 1],
      [{ runReset: { uninstall: [], clear: [] } }, 1],
      [{ resetMode: 'app-only' }, 0],
    ])('forgets what was installed when it erases it: %o', (payload, times) => {
      device('a')
      boot('a', payload)
      expect(forget).toHaveBeenCalledTimes(times)
    })

    it('goes after a keyboard reset owed to an agent that can, once', () => {
      const s = device('a', { keyboardResetOwed: true, agentCapabilities: ['keyboard-reset'] })
      boot('a')
      expect(agent.sent.map((m) => m['type'])).toEqual(['device:keyboard-reset', 'device:boot'])
      expect(s.keyboardResetOwed).toBe(false)
      const old = device('b', { agentId: 'other', keyboardResetOwed: true })
      boot('b')
      expect(told(agent, 'device:keyboard-reset')).toHaveLength(1)
      expect(old.keyboardResetOwed).toBe(true)
      device('c', { agentId: 'third', agentCapabilities: ['keyboard-reset'] })
      boot('c')
      expect(told(agent, 'device:keyboard-reset')).toHaveLength(1)
    })
  })

  describe('a boot that does not go', () => {
    it('is answered with why, and never with another session\'s device', () => {
      device('a')
      boot('a', { deviceId: 'dev-b' })
      refusal = 'agent offline'
      boot('a')
      expect(agent.sent).toEqual([])
      expect(person.sent.map((m) => [m['type'], m['sessionId'], m['requestId']])).toEqual([['device:boot-error', 'a', 'r-a'], ['device:boot-error', 'a', 'r-a']])
      expect(person.sent[1]?.['message']).toBe('agent offline')
      expect(person.sent[0]?.['message']).not.toBe('agent offline')
    })

    it('is refused to automation over the cap before it is anyone\'s turn, and takes no turn', () => {
      device('a', { holderKind: 'flow-runner' })
      plan = { ok: false }
      boot('a')
      expect(person.sent).toMatchObject([{ type: 'device:boot-error', requestId: 'r-a', reason: 'host-at-capacity', message: expect.stringContaining('as many automation devices') as string }])
      expect(boots.wouldRefuseAutomated(sessions.get('a')!)).toBeNull()
    })

    it('never costs a person a cap', () => {
      device('a')
      plan = { ok: false }
      boot('a')
      expect(agent.sent).toHaveLength(1)
    })

    it('shuts down what makes room only when the boot goes, and after it', () => {
      device('a', { holderKind: 'flow-runner' })
      device('b', { holderKind: 'flow-runner' })
      plan = { ok: true, evict: ['x', 'y'] }
      boot('a')
      expect(evict.mock.calls).toEqual([['x'], ['y']])
      expect(order.indexOf('evict')).toBeGreaterThan(order.indexOf('send device:boot'))
      boot('b')
      expect(person.sent).toMatchObject([{ type: 'device:boot-error', requestId: 'r-b', reason: 'host-booting' }])
      expect(evict).toHaveBeenCalledTimes(2)
      expect(free).not.toHaveBeenCalled()
    })

    it('frees a device when it is refused for memory', () => {
      const s = device('a', { holderKind: 'flow-runner' })
      boots.sampled(s, { cpuPercent: 1, memoryPressure: 'critical' } as never)
      boot('a')
      expect(person.sent).toMatchObject([{ reason: 'host-memory-critical' }])
      expect(free.mock.calls).toEqual([[s]])
      boots.sampled(s, { cpuPercent: 1 } as never)
      expect(boots.wouldRefuseAutomated(s)).toBe('host-memory-critical')
      boots.sampled(s, { cpuPercent: 1, memoryPressure: 'normal' } as never)
      expect(boots.wouldRefuseAutomated(s)).toBeNull()
    })
  })

  describe('a boot waiting its turn', () => {
    let second: Fake & WebSocket
    beforeEach(() => {
      device('a')
      device('b')
      second = fakeSocket()
      boot('a')
      boot('b', {}, second)
    })

    it('is told until when, and goes then even if the Mac is still busy', () => {
      expect(second.sent).toEqual([{ type: 'device:boot-waiting', sessionId: 'b', requestId: 'r-b', until: 1_000_000 + WAIT, reason: 'host-booting' }])
      vi.advanceTimersByTime(WAIT - 1)
      expect(told(agent, 'device:boot')).toHaveLength(1)
      vi.advanceTimersByTime(1)
      expect(told(agent, 'device:boot').map((m) => m['sessionId'])).toEqual(['a', 'b'])
    })

    it('goes as soon as the boot before it is over', () => {
      boots.event({ kind: 'boot-error', sessionId: 'a', requestId: 'r-a' })
      expect(told(agent, 'device:boot').map((m) => m['sessionId'])).toEqual(['a', 'b'])
    })

    it('goes once the Mac has settled after the boot before it, by the CPU its agent reports', () => {
      const a = sessions.get('a')!
      boots.event({ kind: 'ready', hostKey: 'mac', sessionId: 'a', cold: true })
      // The first report after a ready is dropped, and three that agree are a settled Mac.
      for (let i = 0; i < 4; i++) {
        expect(told(agent, 'device:boot')).toHaveLength(1)
        boots.sampled(a, { cpuPercent: 10 } as never)
        vi.advanceTimersByTime(5_000)
      }
      expect(told(agent, 'device:boot').map((m) => m['sessionId'])).toEqual(['a', 'b'])
    })

    it('goes to whoever its session belongs to by then, and gives up its turn when it cannot', () => {
      refusal = 'not yours'
      boots.event({ kind: 'boot-error', sessionId: 'a', requestId: 'r-a' })
      expect(told(second, 'device:boot-error')).toMatchObject([{ requestId: 'r-b', message: 'not yours' }])
      expect(boots.wouldRefuseAutomated(sessions.get('b')!)).toBeNull()
    })

    it('is answered when its person leaves or asks again', () => {
      boot('b', {}, second, 'again')
      boots.event({ kind: 'browser-closed', sessionId: 'b' })
      expect(told(second, 'device:boot-error').map((m) => [m['requestId'], m['message']])).toEqual([
        ['r-b', 'Replaced by a newer boot request for this session'],
        ['again', 'The viewer left while this boot was waiting its turn on this Mac'],
      ])
    })

    it('leaves one wake-up at a time, and none once the relay stops', () => {
      boots.sampled(sessions.get('a')!, { cpuPercent: 1 } as never)
      expect(vi.getTimerCount()).toBe(1)
      boots.stop()
      expect(vi.getTimerCount()).toBe(0)
      boots.event({ kind: 'browser-closed', sessionId: 'a' })
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  describe('how loaded a Mac is', () => {
    it('is over on either half, past the limit and not at it', () => {
      const s = device('a')
      const load = (cpuPercent: number, memUsedMB: number) => { resources = { cpuPercent, memUsedMB, memTotalMB: 100 }; return boots.loadOf(s) }
      expect(load(80, 80)).toEqual({ cpuOver: false, memOver: false, over: false })
      expect(load(81, 80)).toEqual({ cpuOver: true, memOver: false, over: true })
      expect(load(80, 81)).toEqual({ cpuOver: false, memOver: true, over: true })
    })

    // The data directory's `.env` is loaded after some modules are, so the limit is read when the relay is built.
    it.each([['55', 56, true], ['55', 55, false], ['a lot', 81, true], ['a lot', 80, false]])('takes the limit the environment sets by then: %s', (value, cpuPercent, over) => {
      vi.stubEnv('TAPFLOW_RESOURCE_THRESHOLD_PERCENT', value)
      try {
        resources = { cpuPercent, memUsedMB: 1, memTotalMB: 100 }
        expect(build().loadOf(device('a'))?.over).toBe(over)
      } finally {
        vi.unstubAllEnvs()
      }
    })

    it('leaves the CPU out while a boot is what uses it', () => {
      const s = device('a')
      resources = { cpuPercent: 99, memUsedMB: 99, memTotalMB: 100 }
      boot('a')
      expect(boots.loadOf(s)).toEqual({ cpuOver: false, memOver: true, over: true })
    })

    it('is not known without a report, or from an agent that is away', () => {
      const s = device('a')
      expect(boots.loadOf(s)).toBeNull()
      resources = { cpuPercent: 99, memUsedMB: 99, memTotalMB: 100 }
      agent.readyState = WebSocket.CLOSED
      expect(boots.loadOf(s)).toBeNull()
      expect(boots.macAdmission([s])).toEqual({ booting: false, overloaded: false, memoryRefuses: [] })
    })

    it('sums a Mac up by what a person could still pick', () => {
      const off = device('a')
      const up = device('b', { readySent: true })
      resources = { cpuPercent: 1, memUsedMB: 99, memTotalMB: 100 }
      expect(boots.macAdmission([off, up])).toEqual({ booting: false, overloaded: false, memoryRefuses: ['dev-a'] })
      expect(boots.macAdmission([off])).toEqual({ booting: false, overloaded: true, memoryRefuses: ['dev-a'] })
      resources = { cpuPercent: 99, memUsedMB: 1, memTotalMB: 100 }
      expect(boots.macAdmission([off, up])).toEqual({ booting: false, overloaded: true, memoryRefuses: [] })
      boot('a')
      expect(boots.macAdmission([off, up])).toEqual({ booting: true, overloaded: false, memoryRefuses: [] })
    })
  })
})
