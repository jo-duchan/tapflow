import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { WebSocket } from 'ws'
import type { ParseFailure } from '@tapflowio/protocol/validate'
import { InboundRejections } from '../InboundRejections'

// What it writes, and when, on a clock of its own. That the relay calls it for each refused frame, on a real socket, is
// `inboundRejectionLog.test.ts`.

const MISMATCH: ParseFailure = { ok: false, reason: 'bad-shape', type: 'session:start', detail: 'sessionId: expected string' }
const UNKNOWN: ParseFailure = { ok: false, reason: 'unknown-type', type: 'made:up' }
const NOT_AN_OBJECT: ParseFailure = { ok: false, reason: 'not-an-object' }

describe('InboundRejections', () => {
  let at: number
  let rejections: InboundRejections
  let warn: ReturnType<typeof vi.spyOn>
  const socket = () => ({}) as WebSocket
  const warned = (): string[] => warn.mock.calls.map((c: unknown[]) => String(c[0]))

  beforeEach(() => {
    at = 1_000_000
    rejections = new InboundRejections(() => at)
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => { warn.mockRestore() })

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

  it('does not warn of an unknown type, which shares the window', () => {
    const ws = socket()
    rejections.log(ws, UNKNOWN)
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
