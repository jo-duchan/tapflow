import { EventEmitter } from 'node:events'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('ws', () => ({
  WebSocket: vi.fn(),
}))

import { WebSocket } from 'ws'
import { RelayClient, RelayUnavailableError } from '../RelayClient.js'

function mockWsError(error: unknown) {
  vi.mocked(WebSocket).mockImplementation(function () {
    const emitter = new EventEmitter()
    queueMicrotask(() => emitter.emit('error', error))
    return emitter as unknown as WebSocket
  })
}

function dualStackEconnrefused(port = 4000): AggregateError & { code: string } {
  const errV6 = Object.assign(new Error(`connect ECONNREFUSED ::1:${port}`), { code: 'ECONNREFUSED' })
  const errV4 = Object.assign(new Error(`connect ECONNREFUSED 127.0.0.1:${port}`), { code: 'ECONNREFUSED' })
  return Object.assign(new AggregateError([errV6, errV4], ''), { code: 'ECONNREFUSED' })
}

describe('RelayClient.connect error formatting', () => {
  beforeEach(() => vi.resetAllMocks())
  afterEach(() => vi.restoreAllMocks())

  it('surfaces sub-error details for Node dual-stack empty-message AggregateError', async () => {
    const agg = dualStackEconnrefused(4000)
    mockWsError(agg)

    const client = new RelayClient('ws://localhost:4000', 'tok')
    const err = await client.connect().catch((e: unknown) => e)

    expect(err).toBeInstanceOf(RelayUnavailableError)
    expect((err as Error).message).toBe(
      'relay connection failed: connect ECONNREFUSED ::1:4000, connect ECONNREFUSED 127.0.0.1:4000',
    )
    expect((err as Error).cause).toBe(agg)
  })

  it('falls back to error.code when AggregateError has empty message and no sub-errors', async () => {
    const agg = Object.assign(new AggregateError([], ''), { code: 'ECONNREFUSED' })
    mockWsError(agg)

    const client = new RelayClient('ws://localhost:4000', 'tok')
    await expect(client.connect()).rejects.toThrow('relay connection failed: ECONNREFUSED')
  })

  it('preserves standard non-empty error messages verbatim', async () => {
    mockWsError(new Error('Unexpected server response: 502'))

    const client = new RelayClient('ws://localhost:4000', 'tok')
    await expect(client.connect()).rejects.toThrow('relay connection failed: Unexpected server response: 502')
  })
})
