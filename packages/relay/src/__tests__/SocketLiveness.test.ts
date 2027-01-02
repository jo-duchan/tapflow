import { describe, it, expect, beforeEach } from 'vitest'
import { EventEmitter } from 'events'
import type { WebSocket } from 'ws'
import { HEARTBEAT_MS, SocketLiveness } from '../SocketLiveness'

// The judgement alone, on a clock of its own. What the relay does with it is in `RelayServer.heartbeat.test.ts` (the
// sweep) and `sessionOwnershipSeam.test.ts` (taking a session whose holder went quiet).

describe('SocketLiveness', () => {
  let at: number
  let liveness: SocketLiveness
  const socket = () => new EventEmitter() as unknown as WebSocket

  beforeEach(() => {
    at = 1_000_000
    liveness = new SocketLiveness(() => at)
  })

  it('counts a socket alive up to one and a half intervals after it last answered', () => {
    const ws = socket()
    liveness.track(ws)
    at += HEARTBEAT_MS * 1.5
    expect(liveness.isAlive(ws)).toBe(true)
    at += 1
    expect(liveness.isAlive(ws)).toBe(false)
  })

  it('starts again at each pong, and for that socket only', () => {
    const [answers, silent] = [socket(), socket()]
    liveness.track(answers)
    liveness.track(silent)
    at += HEARTBEAT_MS
    answers.emit('pong')
    at += HEARTBEAT_MS
    expect(liveness.isAlive(answers)).toBe(true)
    expect(liveness.isAlive(silent)).toBe(false)
  })

  it('reads a socket it has not been told of as just connected, and its last pong as unknown', () => {
    expect(liveness.isAlive(socket())).toBe(true)
    expect(liveness.pongAgeSeconds(socket())).toBe('?')
  })

  it('gives the age of the last pong in whole seconds', () => {
    const ws = socket()
    liveness.track(ws)
    at += 51_600
    expect(liveness.pongAgeSeconds(ws)).toBe(52)
  })
})
