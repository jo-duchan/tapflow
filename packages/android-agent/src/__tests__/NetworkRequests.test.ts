import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NetworkRequests, type NetworkRequestsDeps, type NetworkSession } from '../NetworkRequests'

// What is asked of the device, in which order, what is remembered of it, and what goes to the viewer. What each answer
// means to a tester is held against a real relay in `AndroidAgent.test.ts` ("network control").

const SERIAL = 'emulator-5554'
type Write = { confirmed: boolean; offline: boolean }

function setup() {
  /** The device, its serial, and what the next read or write does instead of following it. */
  const world = {
    serial: SERIAL as string | undefined, offline: false,
    reads: [] as Array<() => Promise<boolean>>, writes: [] as Array<(on: boolean) => Promise<Write>>,
  }
  const asked: string[] = [], sent: Array<Record<string, unknown>> = []
  const adb = {
    getSerial: vi.fn(() => world.serial),
    airplaneMode: vi.fn(async (_serial: string) => { asked.push('read'); const next = world.reads.shift(); return next ? next() : world.offline }),
    setAirplaneMode: vi.fn(async (_serial: string, on: boolean) => {
      asked.push(on ? 'off' : 'on')
      const next = world.writes.shift()
      if (next) return next(on)
      world.offline = on
      return { confirmed: true, offline: on }
    }),
  }
  const session: NetworkSession = { sessionId: 's1', deviceId: 'd1', network: {} }
  const sessions = new Map([['s1', session]])
  const requests = new NetworkRequests({ adb, session: (id) => sessions.get(id), send: (m) => { sent.push(m as never) } } satisfies NetworkRequestsDeps)
  const set = (offline: unknown, requestId = 'r1') => { requests.set({ sessionId: 's1', requestId, payload: { offline } }) }
  return { world, adb, asked, sent, session, sessions, requests, set }
}
const settle = () => new Promise((r) => setTimeout(r, 0))
const fails = async (): Promise<never> => { throw new Error('gone') }
const held = <T>(value: T) => { let open!: () => void; return { wait: () => new Promise<T>((r) => { open = () => r(value) }), open: () => open() } }
const state = (payload: object, requestId?: string) => ({ type: 'network:state', sessionId: 's1', ...(requestId ? { requestId } : {}), payload })

describe('NetworkRequests', () => {
  let warn: ReturnType<typeof vi.spyOn>
  const warned = () => warn.mock.calls.flat().join(' ')
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  describe('a switch', () => {
    it('reads, writes, answers and remembers', async () => {
      const s = setup()
      s.set(true)
      await settle()
      expect(s.asked).toEqual(['read', 'off'])
      expect(s.adb.airplaneMode).toHaveBeenCalledWith(SERIAL)
      expect(s.adb.setAirplaneMode).toHaveBeenCalledWith(SERIAL, true)
      expect(s.sent).toEqual([state({ offline: true, available: true }, 'r1')])
      expect(s.session.network.offline).toBe(true)
    })

    it('answers a malformed one before it returns, and asks the device nothing', () => {
      const s = setup()
      for (const payload of [undefined, null, {}, { offline: 'true' }]) s.requests.set({ sessionId: 's1', requestId: 'r1', payload })
      expect(s.sent).toHaveLength(4)
      for (const m of s.sent) expect(m).toMatchObject({ type: 'network:error', requestId: 'r1', message: expect.stringContaining('boolean `offline`') as string })
      expect(s.asked).toEqual([])
    })

    it.each([
      ['no session', (s: ReturnType<typeof setup>) => s.sessions.clear()], ['no device', (s: ReturnType<typeof setup>) => { s.world.serial = undefined }],
    ])('with %s answers an error', async (_what, lose) => {
      const s = setup()
      lose(s)
      s.set(true)
      await settle()
      expect(s.sent).toMatchObject([{ type: 'network:error', requestId: 'r1', message: expect.stringContaining('No booted device') as string }])
      expect(s.asked).toEqual([])
    })

    it('that fails after a read that worked answers, and remembers, what was read', async () => {
      const s = setup()
      s.session.network.offline = false
      s.world.offline = true
      s.world.writes.push(fails)
      s.set(false)
      await settle()
      expect(s.sent).toEqual([state({ offline: true, available: false, reason: 'state-unconfirmed' }, 'r1')])
      expect(s.session.network.offline).toBe(true)
      expect(warned()).toContain('airplane mode write failed: gone')
    })

    it('that can neither read nor write answers what was last seen', async () => {
      const s = setup()
      s.session.network.offline = true
      s.world.reads.push(fails)
      s.world.writes.push(fails)
      s.set(false)
      await settle()
      expect(s.sent).toEqual([state({ offline: true, available: false, reason: 'state-unconfirmed' }, 'r1')])
    })

    it.each([[true, 'state-unconfirmed'], [false, 'unsupported-device']])('to offline seen as %s, unconfirmed, answers %s and remembers only the read', async (offline, reason) => {
      const s = setup()
      s.world.writes.push(async () => ({ confirmed: false, offline }))
      s.set(true)
      await settle()
      expect(s.sent).toEqual([state({ offline, available: false, reason }, 'r1')])
      expect(s.session.network.offline).toBe(false)
    })
  })

  describe('the order on a device', () => {
    it('one change or report at a time, and another device does not wait', async () => {
      const s = setup(), first = held({ confirmed: true, offline: true })
      s.sessions.set('s2', { sessionId: 's2', deviceId: 'd2', network: {} })
      s.world.writes.push(first.wait)
      s.set(true, 'r1')
      s.set(false, 'r2')
      s.requests.report('s1')
      s.requests.reportReady('d1', 's1', () => false)
      await settle()
      expect(s.asked).toEqual(['read', 'off'])
      s.requests.report('s2')
      await settle()
      expect(s.sent.map((m) => m.sessionId)).toEqual(['s2'])
      first.open()
      await settle()
      expect(s.sent.slice(1).map((m) => m.requestId)).toEqual(['r1', 'r2', undefined, undefined])
      expect(s.asked).toEqual(['read', 'off', 'read', 'read', 'on', 'read', 'read'])
    })

    it('the capability\'s switch waits its turn, and its read does not', async () => {
      const s = setup(), first = held({ confirmed: true, offline: true })
      s.world.writes.push(first.wait)
      s.set(true)
      await settle()
      const second = s.requests.switch(s.session, false)
      await settle()
      expect(s.asked).toEqual(['read', 'off'])
      expect(await s.requests.read(s.session, SERIAL)).toEqual({ offline: false, available: true })
      first.open()
      expect(await second).toEqual({ offline: false, available: true })
    })

    it.each([
      ['a boot\'s clear', (s: ReturnType<typeof setup>) => s.requests.clearAtBoot(s.session, () => false)], ['a replay\'s reset', (s: ReturnType<typeof setup>) => s.requests.resetForRun('d1', 's1')],
    ])('%s waits its turn', async (_what, run) => {
      const s = setup(), first = held({ confirmed: true, offline: true })
      s.world.writes.push(first.wait)
      s.set(true)
      await settle()
      const ran = run(s)
      await settle()
      expect(s.asked).toEqual(['read', 'off'])
      first.open()
      await ran
      expect(s.asked.slice(0, 3)).toEqual(['read', 'off', 'read'])
    })

    it('the capability\'s switch is null for a device that stopped while it waited', async () => {
      const s = setup(), first = held({ confirmed: true, offline: true })
      s.world.writes.push(first.wait)
      s.set(true)
      await settle()
      const second = s.requests.switch(s.session, false)
      s.world.serial = undefined
      first.open()
      expect(await second).toBeNull()
    })
  })

  describe('the capability\'s read', () => {
    it('remembers what it saw, and falls back to it', async () => {
      const s = setup()
      s.world.offline = true
      expect(await s.requests.read(s.session, SERIAL)).toEqual({ offline: true, available: true })
      s.world.reads.push(fails)
      expect(await s.requests.read(s.session, SERIAL)).toEqual({ offline: true, available: false, reason: 'state-unconfirmed' })
    })

    it('of a device never observed has no position, not an undefined one', async () => {
      const s = setup()
      s.world.reads.push(fails)
      expect(Object.keys(await s.requests.read(s.session, SERIAL)).sort()).toEqual(['available', 'reason'])
      expect(s.session.network.offline).toBeUndefined()
    })
  })

  describe('a boot\'s clear', () => {
    it('leaves a device on the network alone, and remembers it', async () => {
      const s = setup()
      await s.requests.clearAtBoot(s.session, () => false)
      expect(s.asked).toEqual(['read'])
      expect(s.session.network.offline).toBe(false)
      expect(s.sent).toEqual([])
    })

    it('brings back one left offline, and remembers that', async () => {
      const s = setup()
      s.world.offline = true
      await s.requests.clearAtBoot(s.session, () => false)
      expect(s.asked).toEqual(['read', 'on'])
      expect(s.session.network.offline).toBe(false)
    })

    it('keeps what it read when the clear was not confirmed', async () => {
      const s = setup()
      s.world.offline = true
      s.world.writes.push(async () => ({ confirmed: false, offline: false }))
      await s.requests.clearAtBoot(s.session, () => false)
      expect(s.session.network.offline).toBe(true)
    })

    it('asks nothing of a device that is not there', async () => {
      const s = setup()
      s.world.serial = undefined
      await s.requests.clearAtBoot(s.session, () => false)
      expect(s.asked).toEqual([])
    })

    it('asks nothing for a boot overtaken before its turn, and writes nothing for one overtaken at the read', async () => {
      const s = setup()
      await s.requests.clearAtBoot(s.session, () => true)
      expect(s.asked).toEqual([])
      let stale = false
      s.world.reads.push(async () => { stale = true; return true })
      await s.requests.clearAtBoot(s.session, () => stale)
      expect(s.asked).toEqual(['read'])
    })

    it.each([['reads'], ['writes']] as const)('does not fail the boot when one of its %s does', async (which) => {
      const s = setup()
      s.world.offline = true
      s.world[which].push(fails)
      await s.requests.clearAtBoot(s.session, () => false)
      expect(warned()).toContain('could not clear airplane mode on boot: gone')
      expect(s.session.network.offline).toBe(which === 'writes' ? true : undefined)
    })
  })

  describe('a replay\'s reset', () => {
    it('leaves a device on the network alone, and tells the viewer', async () => {
      const s = setup()
      await s.requests.resetForRun('d1', 's1')
      expect(s.asked).toEqual(['read', 'read'])
      expect(s.sent).toEqual([state({ offline: false, available: true })])
    })

    it('brings back one left offline', async () => {
      const s = setup()
      s.world.offline = true
      await s.requests.resetForRun('d1', 's1')
      expect(s.asked).toEqual(['read', 'on', 'read'])
      expect(s.sent).toEqual([state({ offline: false, available: true })])
    })

    it('fails when the device stays offline, after telling the viewer so', async () => {
      const s = setup()
      s.world.offline = true
      s.world.writes.push(async () => ({ confirmed: false, offline: true }))
      await expect(s.requests.resetForRun('d1', 's1')).rejects.toThrow('stayed in airplane mode')
      expect(s.sent).toEqual([state({ offline: true, available: true })])
    })

    it('reports what its write saw when the report cannot read, and does not remember it', async () => {
      const s = setup()
      s.session.network.offline = true
      s.world.offline = true
      s.world.writes.push(async () => ({ confirmed: false, offline: false }))
      s.world.reads.push(async () => true, fails)
      await s.requests.resetForRun('d1', 's1')
      expect(s.sent).toEqual([state({ offline: false, available: false, reason: 'state-unconfirmed' })])
      expect(s.session.network.offline).toBe(true)
    })

    it('fails for a device that is not running when its turn comes', async () => {
      const s = setup()
      s.world.serial = undefined
      await expect(s.requests.resetForRun('d1', 's1')).rejects.toThrow('the device is not running')
      expect(s.asked).toEqual([])
    })
  })

  describe('a report', () => {
    it('is what the device says, with no correlator, and is remembered', async () => {
      const s = setup()
      s.world.offline = true
      s.requests.report('s1')
      await settle()
      expect(s.sent).toEqual([state({ offline: true, available: true })])
      expect(Object.keys(s.sent[0]!)).not.toContain('requestId')
      expect(s.session.network.offline).toBe(true)
    })

    it('that cannot read is what was last seen', async () => {
      const s = setup()
      s.session.network.offline = true
      s.world.reads.push(fails)
      s.requests.report('s1')
      await settle()
      expect(s.sent).toEqual([state({ offline: true, available: false, reason: 'state-unconfirmed' })])
    })

    it('of a device never observed goes after a ready, and not to a viewer coming back', async () => {
      const s = setup()
      s.world.reads.push(fails, fails)
      s.requests.report('s1')
      await settle()
      expect(s.sent).toEqual([])
      s.requests.reportReady('d1', 's1', () => false)
      await settle()
      expect(s.sent).toEqual([state({ available: false, reason: 'state-unconfirmed' })])
      expect(Object.keys(s.sent[0]!.payload as object)).not.toContain('offline')
    })

    it.each([
      ['its session is gone', (s: ReturnType<typeof setup>) => s.sessions.clear()], ['the device is gone', (s: ReturnType<typeof setup>) => { s.world.serial = undefined }],
    ])('is silent when %s by its turn', async (_what, lose) => {
      const s = setup(), first = held({ confirmed: true, offline: true })
      s.world.writes.push(first.wait)
      s.set(true)
      s.requests.report('s1')
      s.requests.reportReady('d1', 's1', () => false)
      await settle()
      lose(s)
      first.open()
      await settle()
      expect(s.sent.map((m) => m.requestId)).toEqual(['r1'])
      s.requests.report('s1')
      await settle()
      expect(s.sent).toHaveLength(1)
    })

    it('after the ready is not sent for a boot overtaken before its turn', async () => {
      const s = setup(), first = held({ confirmed: true, offline: true })
      let stale = false
      s.world.writes.push(first.wait)
      s.set(true)
      s.requests.reportReady('d1', 's1', () => stale)
      await settle()
      stale = true
      first.open()
      await settle()
      expect(s.sent).toHaveLength(1)
    })
  })
})
