import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import type { LaunchOptions } from '@tapflowio/protocol'
import { closeDb, getDb, initDb } from '../db'
import { Launches } from '../Launches'
import { SessionManager } from '../SessionManager'
import type { Session } from '../SessionManager'
import type { Inbound } from '../wire'

// What a launch is refused for, and what is said of defaults an agent cannot take. What the agent is sent for each kind
// of launch is driven over real sockets in `appCommandErrors.test.ts`.

type Fake = WebSocket & { send: ReturnType<typeof vi.fn> }
const socket = () => ({ readyState: WebSocket.OPEN, send: vi.fn() }) as unknown as Fake
/** What `ws` has been sent since the last time it was asked. */
const heard = (ws: Fake) => ws.send.mock.calls.splice(0).map(([m]) => JSON.parse(String(m)) as Record<string, unknown>)

describe('a launch', () => {
  let dir: string
  const builds: Record<string, number> = {}
  let agent: Fake
  let holder: Fake
  let session: Session
  let owns: boolean
  let launches: Launches
  let warn: ReturnType<typeof vi.spyOn>
  const defaults = new Map<string, LaunchOptions>([
    ['com.a', { arguments: { a: 1 }, env: { X: 'd' } }],
    ['com.b', { arguments: { a: 1 }, env: { X: 'd' } }],
  ])
  const deps = { appLogs: { sync: vi.fn(), launched: vi.fn() }, captures: { recordInput: vi.fn() }, watchers: { tellAction: vi.fn() } }

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-launches-'))
    initDb(path.join(dir, 'test.db'))
    const app = getDb().prepare(`INSERT INTO apps (name, platform) VALUES ('Demo', 'ios')`).run().lastInsertRowid
    for (const bundle of ['com.a', 'com.b']) {
      builds[bundle] = Number(getDb().prepare(`INSERT INTO builds (app_id, version_name, build_number, bundle_id, file_path) VALUES (?, '1', '1', ?, ?)`)
        .run(app, bundle, bundle).lastInsertRowid)
    }
  })
  afterAll(() => { closeDb(); fs.rmSync(dir, { recursive: true }) })

  beforeEach(() => {
    vi.clearAllMocks()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    owns = true
    ;[agent, holder] = [socket(), socket()]
    const sessions = new SessionManager()
    const [id] = sessions.create(agent, [{ id: 'devA', name: 'A', platform: 'ios', status: 'booted' }], 'mac', 'ios', undefined, ['launch-options', 'launch-env'])
    session = sessions.get(id!)!
    session.browserSocket = holder
    launches = new Launches({ ...deps, sessions, launchDefaults: defaults, ownsSession: () => owns })
  })
  afterEach(() => { warn.mockRestore() })

  const launch = (bundle = 'com.a', more: object = {}) =>
    launches.request(holder, { type: 'app:launch', sessionId: session.id, requestId: 'r1', buildId: builds[bundle], ...more } as Inbound<'app:launch'>)
  const refused = () => {
    expect(heard(agent)).toEqual([])
    expect(deps.captures.recordInput).not.toHaveBeenCalled()
    expect(deps.watchers.tellAction).not.toHaveBeenCalled()
    return heard(holder).map((m) => m['message'])
  }

  it('is sent, recorded and told to the watchers', () => {
    launch()
    expect(heard(agent)).toEqual([expect.objectContaining({ type: 'app:launch', requestId: 'r1', payload: { bundleId: 'com.a', arguments: { a: 1 }, env: { X: 'd' }, defaultsOnly: true } })])
    expect(deps.captures.recordInput).toHaveBeenCalledOnce()
    expect(deps.watchers.tellAction).toHaveBeenCalledWith(session.id, { kind: 'launch' })
  })

  it('is refused to a socket that does not hold the session', () => {
    owns = false
    launch()
    expect(refused()).toEqual(['session held by another client'])
  })

  it('is refused for an option no agent takes, before what this agent lacks', () => {
    session.agentCapabilities = []
    launch('com.a', { env: { 'NOT A NAME': 'x' } })
    expect(refused()).toEqual([expect.stringContaining('NOT A NAME')])
  })

  it('without the defaults its agent cannot take warns once for each app and kind', () => {
    const warned = (bundle: string, capabilities: string[]) => {
      session.agentCapabilities = capabilities
      launch(bundle)
      return warn.mock.calls.splice(0).map((c: unknown[]) => /(com\.\w): launched without its (env|launch) defaults/.exec(c.join(' '))?.slice(1))
    }
    expect(warned('com.a', ['launch-options', 'launch-env'])).toEqual([])
    expect(warned('com.a', ['launch-options'])).toEqual([['com.a', 'env']])
    expect(warned('com.a', ['launch-options'])).toEqual([])
    expect(warned('com.b', ['launch-options'])).toEqual([['com.b', 'env']])
    expect(warned('com.a', [])).toEqual([['com.a', 'launch']])
    expect(warned('com.a', [])).toEqual([])
  })
})
