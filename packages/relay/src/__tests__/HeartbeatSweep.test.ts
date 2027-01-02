import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { HeartbeatSweep } from '../HeartbeatSweep'
import { HEARTBEAT_MS } from '../SocketLiveness'

// When the sweep runs, what it does in which order, and what it says of itself. What it does to sockets is
// `RelayServer.heartbeat.test.ts`.

describe('HeartbeatSweep', () => {
  let order: string[]
  let lines: string[]
  let sweep: HeartbeatSweep
  let clock: number
  let clients: WebSocket[]
  const socket = (name: string, readyState: number = WebSocket.OPEN) =>
    ({ name, readyState, ping: () => { order.push(`ping ${name}`) }, terminate: () => { order.push(`end ${name}`) } }) as unknown as WebSocket
  const nameOf = (ws: WebSocket) => (ws as unknown as { name: string }).name

  beforeEach(() => {
    vi.useFakeTimers()
    ;[order, lines, clients, clock] = [[], [], [], 1_000]
    sweep = new HeartbeatSweep({
      clients: () => clients,
      roleOf: (ws) => ({ mac: 'agent', tab: 'browser' } as const)[nameOf(ws)],
      credentials: { revalidate: (sockets) => { order.push(`credentials of ${[...sockets].length}`) } },
      liveness: { isAlive: (ws) => nameOf(ws) === 'alive' || nameOf(ws) === 'closing' },
      agents: { terminated: (ws) => { order.push(`explained ${nameOf(ws)}`) } },
      deviceLists: { removeVacated: () => { order.push('vacated') } },
      log: { add: (line) => { lines.push(line) } },
    }, () => clock)
  })
  afterEach(() => { sweep.stop(); vi.useRealTimers() })

  it('checks credentials first, then who answers, then what can be let go', () => {
    clients = [socket('alive'), socket('closing', WebSocket.CLOSING), socket('mac'), socket('tab'), socket('new')]
    sweep.run()
    expect(order).toEqual(['credentials of 5', 'ping alive', 'explained mac', 'end mac', 'end tab', 'end new', 'vacated'])
    expect(lines).toEqual(['heartbeat terminated 1 browser, 1 unregistered socket(s)'])
  })

  it('runs every interval from when it is started until it is stopped, over whoever is there by then', () => {
    sweep.start()
    clients = [socket('alive')]
    vi.advanceTimersByTime(HEARTBEAT_MS - 1)
    expect(order).toEqual([])
    vi.advanceTimersByTime(1)
    expect(order).toEqual(['credentials of 1', 'ping alive', 'vacated'])
    sweep.stop()
    vi.advanceTimersByTime(HEARTBEAT_MS * 2)
    expect(order).toHaveLength(3)
  })

  // Late means the relay itself was held, or the machine slept: the pongs it judges were never read, so its terminations
  // say nothing about the clients.
  it('says so when it ran more than half an interval late, measured from the one before', () => {
    const tick = (after: number) => { clock += after; vi.advanceTimersByTime(HEARTBEAT_MS) }
    sweep.start()
    tick(HEARTBEAT_MS * 1.5)
    expect(lines).toEqual([])
    tick(HEARTBEAT_MS + 20_000)
    expect(lines).toEqual([expect.stringMatching(/^heartbeat sweep ran 20s late — the relay was stalled or the system slept/)])
    tick(HEARTBEAT_MS)
    expect(lines).toHaveLength(1)
  })
})
