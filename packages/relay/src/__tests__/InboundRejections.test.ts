import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { WebSocket } from 'ws'
import type { ParseFailure } from '@tapflowio/protocol/validate'
import { InboundRejections } from '../InboundRejections'

// The logger fixes its level when it loads, so a debug line is seen here and not on the console.
const logger = vi.hoisted(() => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }))
vi.mock('@tapflowio/agent-core', async (original) => ({ ...await original<object>(), createLogger: () => logger }))

// What it writes, and when, on a clock of its own. That the relay calls it for each refused frame, on a real socket, is
// `inboundRejectionLog.test.ts`.

const MISMATCH: ParseFailure = { ok: false, reason: 'bad-shape', type: 'session:start', detail: 'sessionId: expected string' }
const UNKNOWN: ParseFailure = { ok: false, reason: 'unknown-type', type: 'made:up' }
const NOT_AN_OBJECT: ParseFailure = { ok: false, reason: 'not-an-object' }

describe('InboundRejections', () => {
  let at: number
  let rejections: InboundRejections
  const socket = () => ({}) as WebSocket
  const warned = (): string[] => logger.warn.mock.calls.map((c) => String(c[0]))

  beforeEach(() => {
    at = 1_000_000
    rejections = new InboundRejections(() => at)
    for (const level of Object.values(logger)) level.mockClear()
  })

  it('holds a socket to one line until a second has passed, and the next line counts what it held', () => {
    const ws = socket()
    rejections.log(ws, MISMATCH)
    at += 999
    rejections.log(ws, MISMATCH)
    expect(warned()).toHaveLength(1)
    at += 1
    rejections.log(ws, MISMATCH)
    expect(warned()).toHaveLength(2)
    expect(warned()[0]).not.toContain('more from this socket')
    expect(warned()[1]).toContain('(+1 more from this socket in the last second)')
    // The count starts again with each line.
    at += 1_000
    rejections.log(ws, MISMATCH)
    expect(warned()[2]).not.toContain('more from this socket')
  })

  it('opens the window on a frame it has nothing to say about', () => {
    const ws = socket()
    rejections.log(ws, NOT_AN_OBJECT)
    rejections.log(ws, MISMATCH)
    expect(warned()).toEqual([])
    at += 1_000
    rejections.log(ws, MISMATCH)
    expect(warned()[0]).toContain('(+1 more')
  })

  it('leaves an unknown type at debug, and it shares the window', () => {
    const ws = socket()
    rejections.log(ws, UNKNOWN)
    expect(logger.debug.mock.calls).toEqual([['[tapflow] inbound frame of unknown type made:up — dropped']])
    expect(logger.info).not.toHaveBeenCalled()
    rejections.log(ws, MISMATCH)
    expect(warned()).toEqual([])
    // Another socket's window is its own.
    rejections.log(socket(), MISMATCH)
    expect(warned()).toHaveLength(1)
  })

  it('says whether the sender was told', () => {
    rejections.log(socket(), MISMATCH)
    rejections.log(socket(), { ok: false, reason: 'bad-payload', type: 'device:boot', sessionId: 's', requestId: 'r', detail: 'deviceId: Too small' })
    expect(warned()[0]).toContain('session:start does not match the contract — dropped:\nsessionId: expected string')
    expect(warned()[1]).toContain('— refused, and the sender told:')
  })
})
