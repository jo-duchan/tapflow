import { describe, expect, it } from 'vitest'
import { NetworkRequests } from '../NetworkRequests'

// Which device a request reaches, in what order, and who is told. `IOSAgent.test.ts` holds it through the relay, over the
// real `SimulatorNetwork`.

const tick = () => new Promise((r) => setTimeout(r, 0))

function setup() {
  const did: string[] = []
  const sent: unknown[] = []
  const world = { deviceFor: async (id: string): Promise<string | undefined> => id.slice(2), set: async (offline: boolean): Promise<unknown> => ({ offline }) }
  const sessions = new Map(['s-a', 's-b'].map((sessionId) => [sessionId, { deviceId: sessionId.slice(2), sessionId, boots: { seq: 0 } }]))
  const requests = new NetworkRequests({
    network: {
      state: (id) => ({ offline: true, of: id }) as never,
      setOffline: async (id, offline) => { did.push(`${id} ${offline}`); return await world.set(offline) as never },
    },
    sessions: () => sessions.values(),
    session: (id) => sessions.get(id),
    deviceFor: (id) => world.deviceFor(id),
    send: (m) => { sent.push(m) },
  })
  return { requests, world, sessions, did, sent, set: (sessionId: string, requestId: string, payload: unknown) => requests.set({ sessionId, requestId, payload }) }
}

const refused = (message: string, sessionId = 's-a') => ({ type: 'network:error', sessionId, requestId: 'r', message })

describe('NetworkRequests', () => {
  it('switches the device of the session and answers with what it became', async () => {
    const s = setup()
    await s.set('s-a', 'r', { offline: true })
    expect(s.did).toEqual(['a true'])
    expect(s.sent).toEqual([{ type: 'network:state', sessionId: 's-a', requestId: 'r', payload: { offline: true } }])
  })

  it.each([undefined, null, {}, { offline: 'yes' }])('answers a payload of %o, and switches nothing', async (payload) => {
    const s = setup()
    await s.set('s-a', 'r', payload)
    expect(s.did).toEqual([])
    expect(s.sent).toEqual([refused('network:set payload must carry a boolean `offline`.')])
  })

  it('looks devices up in the order asked, though an earlier one waits or fails', async () => {
    const s = setup()
    const first: Array<() => void> = []
    s.world.deviceFor = async (id) => {
      if (id === 's-a') await new Promise<void>((_, reject) => { first.push(() => reject(new Error('simctl'))) })
      return id.slice(2)
    }
    const failed = s.set('s-a', 'r1', { offline: false }).catch(() => 'failed')
    const set = s.set('s-b', 'r2', { offline: true })
    await tick()
    expect(s.did).toEqual([])
    first[0]!()
    expect(await failed).toBe('failed')
    await set
    expect(s.did).toEqual(['b true'])
  })

  it('refuses for no device, for one booted again meanwhile, and says why a switch failed', async () => {
    const s = setup()
    s.world.deviceFor = async () => undefined
    await s.set('s-a', 'r', { offline: true })
    s.world.deviceFor = async (id) => { s.sessions.get(id)!.boots.seq += 1; return 'a' }
    await s.set('s-a', 'r', { offline: true })
    expect(s.did).toEqual([])
    s.world.deviceFor = async () => 'a'
    s.world.set = async () => { throw new Error('no filter') }
    await s.set('s-a', 'r', { offline: true })
    expect(s.sent).toEqual([
      refused('No booted device — boot one before changing its network.'),
      refused('The device was restarted before its network was changed — try again.'),
      refused('no filter'),
    ])
  })

  it('reports to one session unasked, and nothing for a device that is down', async () => {
    const s = setup()
    await s.requests.report('s-a')
    s.world.deviceFor = async () => undefined
    await s.requests.report('s-b')
    expect(s.sent).toEqual([{ type: 'network:state', sessionId: 's-a', payload: { offline: true, of: 'a' } }])
  })

  it('tells every session of a device that stopped being held offline, at once', () => {
    const s = setup()
    s.sessions.set('s-a2', { deviceId: 'a', sessionId: 's-a2', boots: { seq: 0 } })
    s.requests.enforcementLost('a')
    expect(s.sent).toEqual(['s-a', 's-a2'].map((sessionId) => ({ type: 'network:state', sessionId, payload: { offline: true, of: 'a' } })))
  })
})
