import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { WebSocket } from 'ws'
import { RelayServer } from '../RelayServer'
import { closeDb, getDb, initDb } from '../db'
import { barrier, waitForOpen, waitForType, waitForTypeOrNull } from '@tapflowio/test-utils'
import type { AgentRegistered, AppLogsUnwatch, AppLogsWatch, BrowserInbound } from '@tapflowio/protocol'

describe('app log routing', () => {
  let server: RelayServer
  let port: number
  let tmpDir: string
  let buildFile: string

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-app-logs-'))
    buildFile = path.join(tmpDir, 'demo.app.zip')
    fs.writeFileSync(buildFile, 'test build')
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

  afterEach(async () => {
    await server.stop()
  })

  function insertBuild(bundleId = 'com.example.logs'): number {
    const db = getDb()
    db.prepare(`INSERT INTO apps (name, platform) VALUES ('Demo', 'ios')`).run()
    const app = db.prepare('SELECT id FROM apps ORDER BY id DESC LIMIT 1').get() as { id: number }
    const result = db.prepare(`
      INSERT INTO builds (app_id, version_name, build_number, bundle_id, file_path)
      VALUES (?, '1.0.0', '1', ?, ?)
    `).run(app.id, bundleId, buildFile)
    return Number(result.lastInsertRowid)
  }

  it('delivers text to the holder and refuses a different agent claiming that session', async () => {
    const open = async () => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}`)
      await waitForOpen(socket)
      return socket
    }
    const register = async (name: string) => {
      const agent = await open()
      agent.send(
        JSON.stringify({
          type: 'agent:register',
          platform: 'ios',
          agentName: name,
          devices: [{ id: 'device-1', name: 'iPhone', platform: 'ios', status: 'booted' }],
        })
      )
      const registered = await waitForType<AgentRegistered>(agent, 'agent:registered')
      return { agent, sessionId: registered.registeredSessions[0]!.sessionId }
    }

    const first = await register('app-log-owner')
    const other = await register('app-log-outsider')
    const browser = await open()
    browser.send(JSON.stringify({ type: 'session:start', sessionId: first.sessionId }))
    await waitForType(browser, 'session:joined')

    const buildId = insertBuild()
    const forwardedLaunch = waitForType(first.agent, 'app:launch')
    browser.send(JSON.stringify({ type: 'app:launch', requestId: 'launch-1', sessionId: first.sessionId, buildId }))
    await forwardedLaunch
    const launchDone = waitForType(browser, 'app:launch-done')
    first.agent.send(JSON.stringify({ type: 'app:launch-done', requestId: 'launch-1', sessionId: first.sessionId }))
    await launchDone

    const text = 'raw app output\nnext line\t\u0000🚀'
    first.agent.send(JSON.stringify({ type: 'app:log', sessionId: first.sessionId, launchId: 'launch-1', text }))
    const delivered = await waitForType<BrowserInbound>(browser, 'app:log')
    expect(delivered).toEqual({ type: 'app:log', sessionId: first.sessionId, launchId: 'launch-1', text })

    other.agent.send(
      JSON.stringify({ type: 'app:log', sessionId: first.sessionId, launchId: 'launch-1', text: 'spoofed' })
    )
    await barrier(other.agent)
    await barrier(browser)
    expect(await waitForTypeOrNull(browser, 'app:log', 0)).toBeNull()

    first.agent.close()
    other.agent.close()
    browser.close()
  })

  describe('app log watch', () => {
    const open = async () => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}`)
      await waitForOpen(socket)
      return socket
    }
    const register = async (capabilities: string[] = ['app-logs', 'app-log-watch']) => {
      const agent = await open()
      agent.send(JSON.stringify({
        type: 'agent:register', platform: 'ios', agentName: 'watcher', capabilities,
        devices: [{ id: 'device-1', name: 'iPhone', platform: 'ios', status: 'booted' }],
      }))
      const registered = await waitForType<AgentRegistered>(agent, 'agent:registered')
      return { agent, sessionId: registered.registeredSessions[0]!.sessionId, features: registered.features }
    }
    const join = async (sessionId: string, clientKind: 'dashboard' | 'mcp' | 'flow-runner' = 'dashboard') => {
      const browser = await open()
      browser.send(JSON.stringify({ type: 'session:start', sessionId, clientKind }))
      await waitForType(browser, 'session:joined')
      return browser
    }
    /** Installs a build through the relay and answers it from the agent, as a dashboard does after a boot. */
    const install = async (agent: WebSocket, browser: WebSocket, sessionId: string) => {
      const buildId = insertBuild()
      const forwarded = waitForType(agent, 'app:install')
      browser.send(JSON.stringify({ type: 'app:install', requestId: 'install-1', sessionId, buildId }))
      await forwarded
      const done = waitForType(browser, 'app:install-done')
      agent.send(JSON.stringify({ type: 'app:install-done', requestId: 'install-1', sessionId }))
      await done
      return buildId
    }

    it('says it takes watches, and watches the installed app for a dashboard holder', async () => {
      const { agent, sessionId, features } = await register()
      expect(features).toContain('app-log-watch')
      const browser = await join(sessionId)
      const watch = waitForType<AppLogsWatch>(agent, 'app:logs:watch')
      await install(agent, browser, sessionId)
      const { watchId, bundleId } = await watch
      expect(bundleId).toBe('com.example.logs')

      agent.send(JSON.stringify({ type: 'app:log:run', sessionId, watchId, event: 'started', pid: 4521 }))
      expect(await waitForType(browser, 'app:log:run')).toEqual({ type: 'app:log:run', sessionId, watchId, event: 'started', pid: 4521 })
      agent.send(JSON.stringify({ type: 'app:log', sessionId, watchId, text: 'hello\n' }))
      expect(await waitForType(browser, 'app:log')).toEqual({ type: 'app:log', sessionId, watchId, text: 'hello\n' })

      // Another watch's output, from before an install changed it or from a confused agent, is not this one's.
      agent.send(JSON.stringify({ type: 'app:log', sessionId, watchId: 'stale', text: 'old\n' }))
      agent.send(JSON.stringify({ type: 'app:log:run', sessionId, watchId: 'stale', event: 'exited', pid: 1 }))
      await barrier(agent)
      await barrier(browser)
      expect(await waitForTypeOrNull(browser, 'app:log', 0)).toBeNull()
      expect(await waitForTypeOrNull(browser, 'app:log:run', 0)).toBeNull()
      agent.close(); browser.close()
    })

    it('sends the same watch again on a warm ready, since a restarted agent has lost it', async () => {
      const { agent, sessionId } = await register()
      const browser = await join(sessionId)
      const first = waitForType<AppLogsWatch>(agent, 'app:logs:watch')
      await install(agent, browser, sessionId)
      const { watchId } = await first
      const again = waitForType<AppLogsWatch>(agent, 'app:logs:watch')
      agent.send(JSON.stringify({ type: 'device:ready', sessionId, payload: { cold: false } }))
      expect((await again).watchId).toBe(watchId)
      agent.close(); browser.close()
    })

    it('watches for an MCP holder, whose failed flows quote the output, but not for a flow runner', async () => {
      const { agent, sessionId } = await register()
      const mcp = await join(sessionId, 'mcp')
      const watch = waitForType<AppLogsWatch>(agent, 'app:logs:watch')
      await install(agent, mcp, sessionId)
      const { watchId, bundleId } = await watch
      expect(bundleId).toBe('com.example.logs')
      agent.send(JSON.stringify({ type: 'app:log', sessionId, watchId, text: 'boom\n' }))
      expect(await waitForType(mcp, 'app:log')).toEqual({ type: 'app:log', sessionId, watchId, text: 'boom\n' })
      // A CI session still streams nothing: no watch starts when a flow runner takes the device.
      const unwatch = waitForType<AppLogsUnwatch>(agent, 'app:logs:unwatch')
      mcp.send(JSON.stringify({ type: 'session:leave', sessionId }))
      await barrier(mcp)
      expect((await unwatch).watchId).toBe(watchId)
      const runner = await join(sessionId, 'flow-runner')
      await barrier(agent)
      expect(await waitForTypeOrNull(agent, 'app:logs:watch', 0)).toBeNull()
      agent.send(JSON.stringify({ type: 'app:log', sessionId, watchId, text: 'ci\n' }))
      await barrier(agent)
      await barrier(runner)
      expect(await waitForTypeOrNull(runner, 'app:log', 0)).toBeNull()
      agent.close(); mcp.close(); runner.close()
    })

    it('does not watch for an agent without the capability, which keeps the per-launch stream', async () => {
      const { agent, sessionId } = await register(['app-logs'])
      const browser = await join(sessionId)
      await install(agent, browser, sessionId)
      await barrier(agent)
      expect(await waitForTypeOrNull(agent, 'app:logs:watch', 0)).toBeNull()
      agent.close(); browser.close()
    })

    it('watches before a Launch when nothing installed through this relay named the app', async () => {
      const { agent, sessionId } = await register()
      const browser = await join(sessionId)
      const buildId = insertBuild()
      const order: string[] = []
      agent.on('message', (data) => {
        const type = (JSON.parse(String(data)) as { type: string }).type
        if (type === 'app:logs:watch' || type === 'app:launch') order.push(type)
      })
      const launched = waitForType(agent, 'app:launch')
      browser.send(JSON.stringify({ type: 'app:launch', requestId: 'launch-1', sessionId, buildId }))
      await launched
      expect(order).toEqual(['app:logs:watch', 'app:launch'])
      agent.close(); browser.close()
    })

    it('keeps the watch over a cold boot, which clears the install record but not the app the agent watches', async () => {
      const { agent, sessionId } = await register()
      const browser = await join(sessionId)
      const first = waitForType<AppLogsWatch>(agent, 'app:logs:watch')
      await install(agent, browser, sessionId)
      const { watchId } = await first
      const again = waitForType<AppLogsWatch>(agent, 'app:logs:watch')
      agent.send(JSON.stringify({ type: 'device:ready', sessionId, payload: { cold: true } }))
      expect((await again).watchId).toBe(watchId)
      expect(await waitForTypeOrNull(agent, 'app:logs:unwatch', 0)).toBeNull()
      agent.close(); browser.close()
    })

    it('watches again for an MCP client borrowing the device, and for the person who takes it back', async () => {
      const { agent, sessionId } = await register()
      const person = await join(sessionId)
      const first = waitForType<AppLogsWatch>(agent, 'app:logs:watch')
      await install(agent, person, sessionId)
      const { watchId } = await first
      person.send(JSON.stringify({ type: 'session:leave', sessionId }))
      await barrier(person)
      // The person's watch ended when they left; the MCP holder gets a watch of its own, under a new id.
      const borrowedWatch = waitForType<AppLogsWatch>(agent, 'app:logs:watch')
      const mcp = await join(sessionId, 'mcp')
      const borrowed = await borrowedWatch
      expect(borrowed.watchId).not.toBe(watchId)
      agent.send(JSON.stringify({ type: 'app:log', sessionId, watchId: borrowed.watchId, text: 'while borrowed\n' }))
      agent.send(JSON.stringify({ type: 'app:log:run', sessionId, watchId: borrowed.watchId, event: 'started', pid: 1 }))
      expect(await waitForType(mcp, 'app:log')).toEqual({ type: 'app:log', sessionId, watchId: borrowed.watchId, text: 'while borrowed\n' })
      expect(await waitForType(mcp, 'app:log:run')).toEqual({ type: 'app:log:run', sessionId, watchId: borrowed.watchId, event: 'started', pid: 1 })
      mcp.send(JSON.stringify({ type: 'session:leave', sessionId }))
      await barrier(mcp)
      const backWatch = waitForType<AppLogsWatch>(agent, 'app:logs:watch')
      const back = await join(sessionId)
      const backAgain = await backWatch
      agent.send(JSON.stringify({ type: 'app:log', sessionId, watchId: backAgain.watchId, text: 'back again\n' }))
      expect(await waitForType(back, 'app:log')).toEqual({ type: 'app:log', sessionId, watchId: backAgain.watchId, text: 'back again\n' })
      agent.close(); mcp.close(); person.close(); back.close()
    })

    it('drops text for a full socket but never a run boundary', async () => {
      const { agent, sessionId } = await register()
      const browser = await join(sessionId)
      const watch = waitForType<AppLogsWatch>(agent, 'app:logs:watch')
      await install(agent, browser, sessionId)
      const { watchId } = await watch
      const held = (server as unknown as { sessions: { get(id: string): { browserSocket: WebSocket } } }).sessions.get(sessionId).browserSocket
      Object.defineProperty(held, 'bufferedAmount', { get: () => 1 << 30 })
      agent.send(JSON.stringify({ type: 'app:log', sessionId, watchId, text: 'dropped\n' }))
      agent.send(JSON.stringify({ type: 'app:log:run', sessionId, watchId, event: 'exited', pid: 7 }))
      expect(await waitForType(browser, 'app:log:run')).toMatchObject({ event: 'exited', pid: 7 })
      expect(await waitForTypeOrNull(browser, 'app:log', 0)).toBeNull()
      agent.close(); browser.close()
    })

    it('starts no watch for an install that finishes after its person left', async () => {
      const { agent, sessionId } = await register()
      const browser = await join(sessionId)
      const buildId = insertBuild()
      const forwarded = waitForType(agent, 'app:install')
      browser.send(JSON.stringify({ type: 'app:install', requestId: 'install-1', sessionId, buildId }))
      await forwarded
      browser.send(JSON.stringify({ type: 'session:leave', sessionId }))
      await barrier(browser)
      agent.send(JSON.stringify({ type: 'app:install-done', requestId: 'install-1', sessionId }))
      await barrier(agent)
      expect(await waitForTypeOrNull(agent, 'app:logs:watch', 0)).toBeNull()
      agent.close(); browser.close()
    })

    it('keeps watching the app a Launch chose when the person joins again', async () => {
      const { agent, sessionId } = await register()
      const browser = await join(sessionId)
      const first = waitForType<AppLogsWatch>(agent, 'app:logs:watch')
      await install(agent, browser, sessionId)
      expect((await first).bundleId).toBe('com.example.logs')
      const other = insertBuild('com.example.other')
      const moved = waitForType<AppLogsWatch>(agent, 'app:logs:watch')
      browser.send(JSON.stringify({ type: 'app:launch', requestId: 'launch-b', sessionId, buildId: other }))
      expect((await moved).bundleId).toBe('com.example.other')
      browser.send(JSON.stringify({ type: 'session:start', sessionId, clientKind: 'dashboard' }))
      await waitForType(browser, 'session:joined')
      const again = waitForType<AppLogsWatch>(agent, 'app:logs:watch')
      agent.send(JSON.stringify({ type: 'device:ready', sessionId, payload: { cold: false } }))
      expect((await again).bundleId).toBe('com.example.other')
      agent.close(); browser.close()
    })

    it('does not take a reused build id for the app on the device', async () => {
      const { agent, sessionId } = await register()
      const browser = await join(sessionId)
      const first = waitForType<AppLogsWatch>(agent, 'app:logs:watch')
      const buildId = await install(agent, browser, sessionId)
      await first
      // The build was deleted and its id handed to another upload.
      getDb().prepare(`UPDATE builds SET bundle_id = 'com.example.other', file_path = '/elsewhere.zip' WHERE id = ?`).run(buildId)
      browser.send(JSON.stringify({ type: 'session:leave', sessionId }))
      await barrier(browser)
      const back = await join(sessionId)
      await barrier(agent)
      expect(await waitForTypeOrNull(agent, 'app:logs:watch', 0)).toBeNull()
      agent.close(); browser.close(); back.close()
    })

    it('ends the watch when the session ends', async () => {
      const { agent, sessionId } = await register()
      const browser = await join(sessionId)
      const watch = waitForType<AppLogsWatch>(agent, 'app:logs:watch')
      await install(agent, browser, sessionId)
      const { watchId } = await watch
      const unwatch = waitForType<AppLogsUnwatch>(agent, 'app:logs:unwatch')
      browser.send(JSON.stringify({ type: 'session:end', sessionId }))
      expect((await unwatch).watchId).toBe(watchId)
      agent.close(); browser.close()
    })
  })
})

