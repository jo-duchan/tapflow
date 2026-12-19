import { EventEmitter } from 'node:events'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('ws', () => ({
  WebSocket: vi.fn(),
}))

import { WebSocket } from 'ws'
import { TapflowClient } from '../client.js'
import { startClient } from '../startup.js'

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

const missingTokenFile = path.join(os.tmpdir(), 'tapflow-mcp-connect-error-no-creds.json')

describe('MCP client and startup WebSocket connect errors', () => {
  beforeEach(() => vi.resetAllMocks())
  afterEach(() => vi.restoreAllMocks())

  it('TapflowClient.connect turns an empty-message AggregateError into a readable Error preserving cause', async () => {
    const agg = dualStackEconnrefused(4000)
    mockWsError(agg)

    const client = new TapflowClient('ws://localhost:4000', 'tflw_pat_test')
    const err = await client.connect().catch((e: unknown) => e)

    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toBe(
      'connect ECONNREFUSED ::1:4000, connect ECONNREFUSED 127.0.0.1:4000',
    )
    expect((err as Error).cause).toBe(agg)
  })

  it('TapflowClient.connect preserves a standard non-empty Error verbatim', async () => {
    const original = new Error('Opening handshake has timed out')
    mockWsError(original)

    const client = new TapflowClient('ws://localhost:4000', 'tflw_pat_test')
    const err = await client.connect().catch((e: unknown) => e)

    expect(err).toBe(original)
  })

  it('startClient prints sub-error details instead of a blank error when localhost relay is down', async () => {
    mockWsError(dualStackEconnrefused(4000))

    const lines: string[] = []
    const client = await startClient(
      { TAPFLOW_RELAY_URL: 'ws://localhost:4000', TAPFLOW_TOKEN_FILE: missingTokenFile },
      (line) => lines.push(line),
    )

    expect(client).toBeNull()
    expect(lines).toEqual([
      'Failed to connect to relay at ws://localhost:4000: connect ECONNREFUSED ::1:4000, connect ECONNREFUSED 127.0.0.1:4000',
    ])
  })

  it('startClient formats a raw empty-message AggregateError even if client.connect rejects with it directly', async () => {
    vi.spyOn(TapflowClient.prototype, 'connect').mockRejectedValueOnce(dualStackEconnrefused(4000))

    const lines: string[] = []
    const client = await startClient(
      { TAPFLOW_RELAY_URL: 'ws://localhost:4000', TAPFLOW_TOKEN_FILE: missingTokenFile },
      (line) => lines.push(line),
    )

    expect(client).toBeNull()
    expect(lines).toEqual([
      'Failed to connect to relay at ws://localhost:4000: connect ECONNREFUSED ::1:4000, connect ECONNREFUSED 127.0.0.1:4000',
    ])
  })

  it('TapflowClient.reconnectIfClosed records sub-error details when reconnect hits an empty-message AggregateError', async () => {
    const firstSocket = new EventEmitter() as EventEmitter & { send: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn>; readyState: number }
    firstSocket.send = vi.fn()
    firstSocket.close = vi.fn()
    firstSocket.terminate = vi.fn()
    firstSocket.readyState = 1

    const secondSocket = new EventEmitter()
    let calls = 0
    vi.mocked(WebSocket).mockImplementation(function () {
      calls++
      if (calls === 1) {
        queueMicrotask(() => firstSocket.emit('open'))
        return firstSocket as unknown as WebSocket
      }
      queueMicrotask(() => secondSocket.emit('error', dualStackEconnrefused(4000)))
      return secondSocket as unknown as WebSocket
    })

    const client = new TapflowClient('ws://localhost:4000', 'tflw_pat_test')
    await client.connect()
    firstSocket.emit('close', 1006, Buffer.alloc(0))

    await expect(client.reconnectIfClosed()).rejects.toThrow(
      'connect ECONNREFUSED ::1:4000, connect ECONNREFUSED 127.0.0.1:4000',
    )
    await expect(client.listDevices()).rejects.toThrow(
      'Not connected to relay (relay closed 1006; reconnecting failed: connect ECONNREFUSED ::1:4000, connect ECONNREFUSED 127.0.0.1:4000)',
    )
  })
})
