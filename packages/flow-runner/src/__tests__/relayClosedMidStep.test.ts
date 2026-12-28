import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer } from 'ws'
import { describe, expect, it } from 'vitest'
import { RelayClient } from '../RelayClient.js'
import { RelayDriver } from '../RelayDriver.js'
import { runFlow } from '../engine.js'
import { parseFlow } from '../index.js'

const TIMEOUT_S = 5

/** One `assertVisible` on a relay that answers the first tree read, then does `atSecondRead` to the connection. */
async function runWith(atSecondRead: (wss: WebSocketServer) => void, step = `assertVisible: { text: Missing, timeout: ${TIMEOUT_S} }`, http200 = false) {
  let reads = 0
  const http = createServer((req, res) => {
    if (!/\/(ui-tree|field)$/.test(req.url ?? '')) { res.end('{}'); return }
    if (++reads >= 2) {
      if (reads === 2) atSecondRead(wss)
      if (!http200) { req.socket.destroy(); return }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(req.url?.endsWith('/field') ? { field: null } : { elements: [] }))
  })
  const wss = new WebSocketServer({ server: http })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  const client = new RelayClient(`ws://127.0.0.1:${(http.address() as AddressInfo).port}`, 't')
  try {
    await client.connect()
    const flow = parseFlow(`steps:\n  - ${step}\n`, 'f.yaml')
    const started = performance.now()
    const result = await runFlow(flow, new RelayDriver(client, 's1'))
    return { result, reads, seconds: (performance.now() - started) / 1000 }
  } finally {
    client.disconnect()
    for (const ws of wss.clients) ws.terminate()
    wss.close()
    http.closeAllConnections()
    await new Promise<void>((resolve) => http.close(() => resolve()))
  }
}

// #1250: a run never reconnects, so a read that fails after the relay's connection closed cannot succeed later.
describe('a relay connection that closes while a step waits', () => {
  it('ends the step at once and blames the environment, though the screen was read before', async () => {
    const { result, seconds } = await runWith((wss) => { for (const ws of wss.clients) ws.terminate() })
    expect(result.failureKind).toBe('environment')
    expect(result.steps[0]?.message).toContain('relay connection closed (relay closed 1006)')
    expect(seconds).toBeLessThan(TIMEOUT_S - 1)
  })

  // Reads go over HTTP: they can keep answering for a device the relay has since given to someone else.
  it.each([
    ['screen', `assertVisible: { text: Missing, timeout: ${TIMEOUT_S} }`],
    ['focused field', `assertField: { value: Missing, timeout: ${TIMEOUT_S} }`],
  ])('ends the step though the %s can still be read', async (_, step) => {
    const { result, reads, seconds } = await runWith((wss) => { for (const ws of wss.clients) ws.terminate() }, step, true)
    expect(reads).toBeGreaterThanOrEqual(2)
    expect(result.failureKind).toBe('environment')
    expect(result.steps[0]?.message).toContain('relay connection closed (relay closed 1006)')
    expect(seconds).toBeLessThan(TIMEOUT_S - 1)
  })

  it('does not count where a touch lands, answered after the connection closed', async () => {
    const http = createServer((_req, res) => { res.end(JSON.stringify({ results: [{ state: 'unknown', reason: 'x' }] })) })
    const wss = new WebSocketServer({ server: http })
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
    const client = new RelayClient(`ws://127.0.0.1:${(http.address() as AddressInfo).port}`, 't')
    try {
      await client.connect()
      const reach = () => client.reach('s1', [{} as never])
      expect(await reach()).toHaveLength(1)
      for (const ws of wss.clients) ws.terminate()
      await expect.poll(() => reach().then(() => '', (e: Error) => e.message)).toContain('relay connection closed')
    } finally {
      client.disconnect()
      wss.close()
      http.closeAllConnections()
      await new Promise<void>((resolve) => http.close(() => resolve()))
    }
  })

  it('gives the reason the relay closed it with', async () => {
    const { result } = await runWith((wss) => { for (const ws of wss.clients) ws.close(1008, 'token revoked') })
    expect(result.failureKind).toBe('environment')
    expect(result.steps[0]?.message).toContain('relay closed 1008: token revoked')
  })

  it('keeps polling through failed reads while the connection is open', async () => {
    const { result, reads } = await runWith(() => {})
    expect(reads).toBeGreaterThan(2)
    expect(result.failureKind).toBe('product')
  }, 10_000)
})
