import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import type { ServiceTier } from '@tapflowio/protocol'
import { DeviceLease } from '../admission/DeviceLease'
import { closeDb, getDb, initDb } from '../db'
import { SessionManager } from '../SessionManager'
import type { Session } from '../SessionManager'
import type { AgentResources } from '../types'

// Which devices a lease may take, what it says when it takes none, and what it asks of the join and the boot. Leases over
// real sockets, and who wins between Macs, are in `deviceLease.relay.test.ts`.

type Fake = WebSocket & { send: ReturnType<typeof vi.fn> }
type Load = { cpuOver: boolean; memOver: boolean } | null
const socket = () => ({ readyState: WebSocket.OPEN as number, send: vi.fn() }) as unknown as Fake
const LEAN: ServiceTier = { name: 'lean', keep: [] }

describe('DeviceLease', () => {
  let dir: string
  const builds: Record<string, number> = {}
  let sessions: SessionManager
  let client: Fake
  let order: string[]
  let owns: boolean
  let lease: DeviceLease
  const loads = new Map<string, Load>()
  const resources = new Map<WebSocket, AgentResources>()
  const starts = vi.fn()
  const boots = { loadOf: vi.fn(), wouldRefuseAutomated: vi.fn(), request: vi.fn() }
  const capacity = { devices: vi.fn(), isEvicting: vi.fn(), planFor: vi.fn(), freeOneForMemory: vi.fn() }

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-lease-'))
    initDb(path.join(dir, 'test.db'))
    const app = getDb().prepare(`INSERT INTO apps (name, platform) VALUES ('Demo', 'ios')`).run().lastInsertRowid
    const add = getDb().prepare(`INSERT INTO builds (app_id, platform, version_name, build_number, bundle_id, file_path) VALUES (?, ?, '1', '1', 'com.a', 'a')`)
    for (const platform of ['ios', 'android', null]) builds[String(platform)] = Number(add.run(app, platform).lastInsertRowid)
  })
  afterAll(() => { closeDb(); fs.rmSync(dir, { recursive: true }) })

  beforeEach(() => {
    vi.resetAllMocks()
    order = []
    owns = true
    loads.clear()
    resources.clear()
    client = socket()
    sessions = new SessionManager()
    starts.mockImplementation(() => { order.push('start') })
    boots.request.mockImplementation(() => { order.push('boot') })
    boots.loadOf.mockImplementation((s: Session) => loads.get(s.id) ?? null)
    boots.wouldRefuseAutomated.mockReturnValue(null)
    capacity.devices.mockReturnValue([])
    capacity.isEvicting.mockReturnValue(false)
    capacity.planFor.mockReturnValue({ ok: true })
    vi.spyOn(sessions, 'getResources').mockImplementation((a) => resources.get(a))
    lease = new DeviceLease({ sessions, capacity, boots, seats: { start: starts }, ownsSession: () => owns } as never, () => 7_000)
  })

  /** A device on a Mac of its own. */
  const device = (name: string, more: Partial<Session> = {}, platform = 'ios', mac = name): Session => {
    const [id] = sessions.create(socket(), [{ id: name, name: `The ${name}`, platform, status: 'shutdown' }], mac, platform, mac, [])
    return Object.assign(sessions.get(id!)!, more)
  }
  const ours = (at = 1): Partial<Session> => ({ deviceStatus: 'booted', lastBoot: { booterClass: 'automated', at } })
  const report = (s: Session, memUsedMB: number, cpuPercent: number, reportedAt = 1) =>
    resources.set(s.agentSocket, { cpuPercent, memUsedMB, memTotalMB: 100, reportedAt } as AgentResources)
  const ask = (payload: object = {}): Record<string, unknown> => {
    lease.request(client, { type: 'device:lease', requestId: 'r', payload: { platform: 'ios', ...payload } } as never)
    const [msg, ...more] = client.send.mock.calls.splice(0).map(([m]) => JSON.parse(String(m)) as Record<string, unknown>)
    expect(more).toEqual([])
    return msg!
  }

  it('says which device it is, seats the client, then boots it', () => {
    const s = device('a')
    client.send.mockImplementation(() => { order.push('leased') })
    expect(ask()).toEqual({ type: 'device:leased', requestId: 'r', sessionId: s.id, deviceId: 'a', deviceName: 'The a', platform: 'ios', source: 'boot' })
    expect(order).toEqual(['leased', 'start', 'boot'])
    expect(starts.mock.calls).toEqual([[client, { type: 'session:start', sessionId: s.id, clientKind: 'flow-runner' }]])
    expect(boots.request.mock.calls).toEqual([[client, { type: 'device:boot', sessionId: s.id, requestId: 'r', payload: { deviceId: 'a' } }]])
  })

  it('hands the join and the boot what was asked for', () => {
    device('a')
    ask({ stream: false, acceptH264: true, serviceTier: LEAN, runReset: { keyboard: true } })
    expect(starts.mock.calls[0]![1]).toMatchObject({ stream: false })
    expect((boots.request.mock.calls[0]![1] as { payload: unknown }).payload).toEqual({ deviceId: 'a', acceptH264: true, serviceTier: LEAN, runReset: { keyboard: true } })
  })

  it('boots nothing for a client the join did not seat', () => {
    device('a')
    owns = false
    ask()
    expect(order).toEqual(['start'])
  })

  describe('the platform', () => {
    it.each([['ios', 'android', 'a'], ['android', 'ios', 'b'], ['null', 'ios', 'a']])('is the build\'s, for a build for %s where %s was named', (build, platform, expected) => {
      device('a')
      device('b', {}, 'android')
      expect(ask({ buildId: builds[build], platform })).toMatchObject({ type: 'device:leased', deviceId: expected })
    })

    it('has to come from somewhere', () => {
      device('a')
      const refused = { type: 'device:lease-refused', reason: 'bad-request', retryable: false }
      expect(ask({ buildId: 999 })).toMatchObject({ ...refused, message: 'build 999 not found' })
      expect(ask({ platform: undefined })).toMatchObject(refused)
    })
  })

  it('tells no such device from none free: only the second is worth another try', () => {
    const s = device('a')
    expect(ask({ platform: 'android' })).toMatchObject({ reason: 'no-device', retryable: false })
    expect(ask({ exclude: [s.id] })).toMatchObject({ reason: 'no-device', retryable: false })
    s.owner = 'someone'
    expect(ask()).toMatchObject({ reason: 'all-held', retryable: true })
  })

  describe('a device it leaves alone', () => {
    it.each<[string, (s: Session) => void]>([
      ['whose agent is away', (s) => { (s.agentSocket as unknown as { readyState: number }).readyState = WebSocket.CLOSED }],
      ['that is no longer there', (s) => { s.deviceGone = true }],
      ['somebody holds', (s) => { s.owner = 'x' }],
      ['somebody watches', () => { vi.spyOn(sessions, 'watchersOf').mockReturnValue([client]) }],
      ['being shut down for room', () => { capacity.isEvicting.mockImplementation((_s, now) => now === 7_000) }],
      ['a boot is on its way to', (s) => { s.lastBootPending = { requestId: 'q', prev: undefined } }],
      ['a person may come back to', (s) => { s.idleTimer = setTimeout(() => {}, 0) }],
      ['a person started', (s) => { s.deviceStatus = 'booted'; s.lastBoot = { booterClass: 'interactive', at: 1 } }],
      ['started outside tapflow', (s) => { s.deviceStatus = 'booted' }],
      ['it started, now coming up or going down', (s) => { Object.assign(s, ours(), { deviceStatus: 'unknown' }) }],
    ])('%s', (_what, given) => {
      const s = device('a')
      given(s)
      expect(ask()).toMatchObject({ type: 'device:lease-refused', reason: 'all-held' })
      expect(order).toEqual([])
      if (s.idleTimer) clearTimeout(s.idleTimer)
    })

    // An unanswered boot expires where the cap counts devices, and a lease has to cause that before it looks.
    it('unless what kept it away has expired', () => {
      const s = device('a')
      s.lastBootPending = { requestId: 'q', prev: undefined }
      capacity.devices.mockImplementation((on: Session[]) => { for (const x of on) x.lastBootPending = undefined; return [] })
      expect(ask()).toMatchObject({ type: 'device:leased' })
    })
  })

  describe('between devices', () => {
    it('takes one that is already up, the one up longest first', () => {
      device('off')
      device('newer', ours(9))
      device('older', ours(3))
      expect(ask()).toMatchObject({ deviceId: 'older', source: 'pool' })
    })

    it('boots one of its own again onto another tier, by the rules for a boot', () => {
      device('a', { ...ours(), deviceServiceTier: LEAN })
      expect(ask({ serviceTier: LEAN })).toMatchObject({ source: 'pool' })
      expect(capacity.planFor).not.toHaveBeenCalled()
      expect(ask({ serviceTier: { name: 'full', keep: [] } })).toMatchObject({ source: 'boot' })
      expect(capacity.planFor).toHaveBeenCalled()
    })

    it('takes the Mac with more memory, then the idler, then the one automation uses less', () => {
      const [a, b] = [device('a'), device('b')]
      report(a, 50, 5)
      report(b, 40, 50)
      expect(ask()).toMatchObject({ deviceId: 'b' })
      report(b, 50, 4)
      expect(ask()).toMatchObject({ deviceId: 'b' })
      report(b, 50, 5)
      // A person's devices are not counted.
      capacity.devices.mockImplementation((on: Session[]) => on[0] === a ? [{ automated: true }] : [{ automated: false }, { automated: false }])
      expect(ask()).toMatchObject({ deviceId: 'b' })
      resources.clear()
      expect(ask()).toMatchObject({ deviceId: 'b' })
    })

    it('reads a Mac with two agents by the later report', () => {
      const a = device('a', {}, 'ios', 'two')
      const android = device('a2', {}, 'android', 'two')
      report(a, 10, 5, 1)
      report(android, 90, 5, 2)
      report(device('b'), 50, 5)
      expect(ask()).toMatchObject({ deviceId: 'b' })
    })
  })

  describe('a Mac with no room', () => {
    it.each<[string, Load, boolean]>([['CPU', { cpuOver: true, memOver: false }, true], ['memory', { cpuOver: false, memOver: true }, true], ['CPU, for a device already up', { cpuOver: true, memOver: false }, false]])('over its %s', (_what, load, off) => {
      const s = device('a', off ? {} : ours())
      loads.set(s.id, load)
      expect(ask()).toEqual({ type: 'device:lease-refused', requestId: 'r', reason: 'agent-resources-exhausted', message: 'Agent resources exhausted', retryable: true })
    })

    it('at the cap is not asked about the boot, and a device already up is not held to either', () => {
      const s = device('a')
      capacity.planFor.mockReturnValue({ ok: false })
      boots.wouldRefuseAutomated.mockReturnValue('host-booting')
      expect(ask()).toMatchObject({ reason: 'host-at-capacity', retryable: true })
      expect(boots.wouldRefuseAutomated).not.toHaveBeenCalled()
      Object.assign(s, ours())
      expect(ask()).toMatchObject({ type: 'device:leased' })
    })

    it('is given some when its memory is critical, the one that needs the least of several', () => {
      report(device('a'), 90, 5)
      const s = device('b')
      report(s, 80, 5)
      boots.wouldRefuseAutomated.mockReturnValue('host-booting')
      expect(ask()).toMatchObject({ reason: 'host-booting' })
      expect(capacity.freeOneForMemory).not.toHaveBeenCalled()
      boots.wouldRefuseAutomated.mockReturnValue('host-memory-critical')
      expect(ask()).toMatchObject({ reason: 'host-memory-critical' })
      expect(capacity.freeOneForMemory.mock.calls).toEqual([[s]])
    })
  })
})
