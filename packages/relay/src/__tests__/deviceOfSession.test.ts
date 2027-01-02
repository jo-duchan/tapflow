import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { WebSocket } from 'ws'
import { RelayServer } from '../RelayServer'
import { clientClaimOf } from '../Ownership'
import { DEVICE_NOT_SESSIONS } from '../refusals'
import { initDb, closeDb } from '../db'
import { waitForOpen, waitForType, waitForTypeOrNull } from '@tapflowio/test-utils'
import type { AgentRegistered, DeviceBoot, DeviceBootError, DeviceShutdown, DeviceShutdownError } from '@tapflowio/protocol'

// A `device:boot` or `device:shutdown` is judged by its `sessionId`, and the agent acts on its `payload.deviceId`.
// The relay holds the two together: a holder of one session must not reach another device on the same agent.
describe('boot and shutdown act only on the device of their session', () => {
  let server: RelayServer
  let port: number
  let tmpDir: string

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-device-of-session-'))
    initDb(path.join(tmpDir, 'test.db'))
  })
  afterAll(() => {
    closeDb()
    fs.rmSync(tmpDir, { recursive: true })
  })
  beforeEach(async () => {
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1' })
    await server.start()
    port = (server.address() as { port: number }).port
  })
  afterEach(async () => { await server.stop() })

  async function socket(suffix = '') {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${suffix}`)
    await waitForOpen(ws)
    return ws
  }

  async function setup() {
    const agent = await socket()
    agent.send(JSON.stringify({
      type: 'agent:register', platform: 'ios', agentName: 'deviceOfSession-1',
      devices: ['devA', 'devB'].map((id) => ({ id, name: id, platform: 'ios', status: 'booted' })),
    }))
    const reply = await waitForType<AgentRegistered>(agent, 'agent:registered')
    const sessionOf = (deviceId: string) => reply.registeredSessions.find((s) => s.deviceId === deviceId)!.sessionId
    const holder = await socket()
    holder.send(JSON.stringify({ type: 'session:start', sessionId: sessionOf('devA') }))
    await waitForType(holder, 'session:joined')
    return { agent, holder, sessionA: sessionOf('devA') }
  }

  it("refuses a shutdown that names another device, and the agent never sees it", async () => {
    const { agent, holder, sessionA } = await setup()
    const forwarded = waitForTypeOrNull(agent, 'device:shutdown', 300)
    const refused = waitForType<DeviceShutdownError>(holder, 'device:shutdown-error')
    holder.send(JSON.stringify({ type: 'device:shutdown', sessionId: sessionA, requestId: 'rq-1', payload: { deviceId: 'devB' } }))
    expect(await refused).toMatchObject({ sessionId: sessionA, requestId: 'rq-1', message: DEVICE_NOT_SESSIONS })
    expect(await forwarded).toBeNull()
    agent.close(); holder.close()
  })

  it('refuses a full-erase boot that names another device, and the agent never sees it', async () => {
    const { agent, holder, sessionA } = await setup()
    const forwarded = waitForTypeOrNull(agent, 'device:boot', 300)
    const refused = waitForType<DeviceBootError>(holder, 'device:boot-error')
    holder.send(JSON.stringify({ type: 'device:boot', sessionId: sessionA, requestId: 'rq-2', payload: { deviceId: 'devB', resetMode: 'full-erase' } }))
    expect(await refused).toMatchObject({ sessionId: sessionA, requestId: 'rq-2', message: DEVICE_NOT_SESSIONS })
    expect(await forwarded).toBeNull()
    agent.close(); holder.close()
  })

  it("still forwards a boot and a shutdown that name the session's own device", async () => {
    const { agent, holder, sessionA } = await setup()
    const boot = waitForType<DeviceBoot>(agent, 'device:boot')
    holder.send(JSON.stringify({ type: 'device:boot', sessionId: sessionA, requestId: 'rq-3', payload: { deviceId: 'devA' } }))
    expect((await boot).payload.deviceId).toBe('devA')
    const shutdown = waitForType<DeviceShutdown>(agent, 'device:shutdown')
    holder.send(JSON.stringify({ type: 'device:shutdown', sessionId: sessionA, requestId: 'rq-4', payload: { deviceId: 'devA' } }))
    expect((await shutdown).payload.deviceId).toBe('devA')
    agent.close(); holder.close()
  })
})

describe('the client id in the upgrade URL', () => {
  it('reads the query, and reads nothing from a target `new URL` rejects', () => {
    expect(clientClaimOf('/?client=abc')).toBe('abc')
    expect(clientClaimOf('/ws?x=1&client=k%20y')).toBe('k y')
    expect(clientClaimOf('/')).toBeNull()
    expect(clientClaimOf(undefined)).toBeNull()
    expect(clientClaimOf('//')).toBeNull()
    expect(clientClaimOf('//?client=x')).toBe('x')
    expect(clientClaimOf('/??client=x')).toBe('x')
  })

  it('keeps the relay up when a connection upgrades on `//`', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-upgrade-path-'))
    initDb(path.join(tmpDir, 'test.db'))
    const server = new RelayServer({ port: 0, listenHost: '127.0.0.1' })
    await server.start()
    const port = (server.address() as { port: number }).port
    // The old parse threw after the 101 had gone out, so the client still opened: what tells the two apart is the throw.
    const uncaught: unknown[] = []
    const onUncaught = (e: unknown) => { uncaught.push(e) }
    process.on('uncaughtException', onUncaught)
    try {
      for (const target of ['//', '///', '//?client=x', '//:']) {
        const ws = new WebSocket(`ws://127.0.0.1:${port}${target}`)
        await waitForOpen(ws)
        ws.close()
      }
      // The relay still answers: a fresh connection registers an agent.
      const agent = new WebSocket(`ws://127.0.0.1:${port}`)
      await waitForOpen(agent)
      agent.send(JSON.stringify({ type: 'agent:register', platform: 'ios', agentName: 'upgradePath-1', devices: [] }))
      await waitForType(agent, 'agent:registered')
      agent.close()
      expect(uncaught).toEqual([])
    } finally {
      process.off('uncaughtException', onUncaught)
      await server.stop()
      closeDb()
      fs.rmSync(tmpDir, { recursive: true })
    }
  })
})
