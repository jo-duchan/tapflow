import { describe, it, expect, vi, afterEach } from 'vitest'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { registerTools, PROGRESS_HEARTBEAT_MS } from '../tools.js'
import type { TapflowClient } from '../client.js'

// #1496, through the SDK's own client and server: the token a client sends with `onprogress` reaches the wrapper, and a
// heartbeat keeps a client that resets its timeout on progress from giving up on a call that outlasts that timeout.
// Fake timers stand in for the SDK's timeout and the default heartbeat alike, so nothing waits in real time.
async function connect(listBuilds: () => Promise<unknown[]>) {
  const server = new McpServer({ name: 'tapflow', version: '0' })
  registerTools(server, { reconnectIfClosed: async () => {}, releasedByReconnect: () => undefined, listBuilds } as unknown as TapflowClient)
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  const client = new Client({ name: 'test', version: '0' })
  await client.connect(b)
  return client
}

afterEach(() => { vi.useRealTimers() })

describe('progress over the SDK', () => {
  it('keeps a call alive past the client\'s timeout when the client resets it on progress', async () => {
    vi.useFakeTimers()
    let answer!: (v: unknown[]) => void
    const client = await connect(() => new Promise((r) => { answer = r }))
    const progress: Array<{ progress: number }> = []
    const call = client.callTool({ name: 'list_builds', arguments: {} }, undefined, {
      timeout: 2 * PROGRESS_HEARTBEAT_MS, resetTimeoutOnProgress: true, onprogress: (p) => { progress.push(p) },
    })
    await vi.advanceTimersByTimeAsync(5 * PROGRESS_HEARTBEAT_MS)
    answer([])
    const res = await call
    expect(res.isError).toBeFalsy()
    expect(progress.map((p) => p.progress)).toEqual([1, 2, 3, 4, 5])
    // Stopped with the call: no beat after the answer.
    await vi.advanceTimersByTimeAsync(3 * PROGRESS_HEARTBEAT_MS)
    expect(progress).toHaveLength(5)
  })

  it('still times out a client that does not ask for progress', async () => {
    vi.useFakeTimers()
    const client = await connect(() => new Promise(() => {}))
    const call = client.callTool({ name: 'list_builds', arguments: {} }, undefined, { timeout: 2 * PROGRESS_HEARTBEAT_MS, resetTimeoutOnProgress: true })
    const settled = call.then(() => 'answered', (e: unknown) => String(e))
    await vi.advanceTimersByTimeAsync(3 * PROGRESS_HEARTBEAT_MS)
    expect(await settled).toMatch(/timed out/i)
  })
})
