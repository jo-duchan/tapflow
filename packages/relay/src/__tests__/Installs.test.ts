import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { closeDb, getDb, initDb } from '../db'
import { Installs } from '../Installs'
import { SessionManager } from '../SessionManager'
import type { Session } from '../SessionManager'
import type { Inbound } from '../wire'

// What the relay keeps of an install on its way, where a real agent and browser cannot bring the case about on demand.
// Over real sockets the same class is driven in `appInstallKeepIfInstalled.test.ts` and `buildDeleteNow.test.ts`.

type Fake = WebSocket & { send: ReturnType<typeof vi.fn> }
const socket = () => ({ readyState: WebSocket.OPEN, send: vi.fn() }) as unknown as Fake
/** What `ws` has been sent since the last time it was asked. */
const heard = (ws: Fake) => ws.send.mock.calls.splice(0).map(([m]) => JSON.parse(String(m)) as Record<string, unknown>)
const error = (sessionId: string, requestId: string, message: string) => ({ type: 'app:install-error', sessionId, requestId, message })

describe('installs', () => {
  let dir: string
  let buildA: number
  let buildB: number
  let agent: Fake
  let holder: Fake
  let sessions: SessionManager
  let first: Session
  let second: Session
  let owns: boolean
  let installs: Installs
  const deps = {
    appLogs: { sync: vi.fn(), forgetLaunch: vi.fn() },
    captures: { recordInput: vi.fn(), noteAppDone: vi.fn() },
    watchers: { tellAction: vi.fn() },
  }

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-installs-'))
    initDb(path.join(dir, 'test.db'))
    const app = getDb().prepare(`INSERT INTO apps (name, platform) VALUES ('Demo', 'ios')`).run().lastInsertRowid
    const insert = (name: string) => {
      const file = path.join(dir, name)
      fs.writeFileSync(file, 'test build')
      return Number(getDb().prepare(`INSERT INTO builds (app_id, version_name, build_number, bundle_id, file_path) VALUES (?, '1', '1', ?, ?)`)
        .run(app, `com.${name}`, file).lastInsertRowid)
    }
    buildA = insert('a')
    buildB = insert('b')
  })
  afterAll(() => { closeDb(); fs.rmSync(dir, { recursive: true }) })

  beforeEach(() => {
    vi.clearAllMocks()
    owns = true
    ;[agent, holder] = [socket(), socket()]
    sessions = new SessionManager()
    const ids = sessions.create(agent, ['devA', 'devB'].map((id) => ({ id, name: id, platform: 'ios' as const, status: 'booted' as const })), 'mac', 'ios')
    ;[first, second] = ids.map((id) => sessions.get(id)!) as [Session, Session]
    for (const s of [first, second]) s.browserSocket = holder
    installs = new Installs({ ...deps, sessions, uploadsDir: dir, uploadedFiles: { ticketFor: () => 'ticket' }, ownsSession: () => owns })
  })

  const ask = (session: Session, requestId: string, buildId: number, more: { ws?: Fake; keepIfInstalled?: true } = {}) => {
    const { ws = holder, ...rest } = more
    installs.request(ws, { type: 'app:install', sessionId: session.id, requestId, buildId, ...rest } as Inbound<'app:install'>)
  }
  /** The agent says it is done. */
  const land = (session: Session, requestId: string, ws = agent) => {
    const raw = { type: 'app:install-done' as const, sessionId: session.id, requestId }
    installs.answered(ws, raw, raw)
  }

  it('sends nothing for a socket that does not hold the session', () => {
    owns = false
    ask(first, 'r1', buildA)
    expect(heard(agent)).toEqual([])
    expect(heard(holder)).toEqual([expect.objectContaining({ type: 'app:install-error', requestId: 'r1' })])
  })

  it('leaves the record of what is on the device alone when the agent is away', () => {
    ask(first, 'r1', buildA)
    land(first, 'r1')
    heard(holder)
    Object.assign(agent, { readyState: WebSocket.CLOSED })
    ask(first, 'r2', buildB)
    expect(heard(holder)).toEqual([error(first.id, 'r2', 'agent offline')])
    expect(first.installed?.buildId).toBe(buildA)
  })

  it('keeps nothing of an install that could not be sent, and tells nobody of it', () => {
    agent.send.mockImplementationOnce(() => { throw new Error('closed under us') })
    ask(first, 'r1', buildA)
    expect(heard(holder)).toEqual([error(first.id, 'r1', 'agent offline')])
    expect(first.pendingInstall).toBeUndefined()
    expect(installs.inUse(buildA)).toBe(false)
    expect(deps.captures.recordInput).not.toHaveBeenCalled()
    expect(deps.watchers.tellAction).not.toHaveBeenCalled()
  })

  it('tells the capture and the watchers of one that was sent', () => {
    ask(first, 'r1', buildA)
    expect(deps.captures.recordInput).toHaveBeenCalledOnce()
    expect(deps.watchers.tellAction).toHaveBeenCalledWith(first.id, { kind: 'install' })
  })

  it('does not join an install of another build', () => {
    ask(first, 'r1', buildA)
    ask(first, 'r2', buildB, { keepIfInstalled: true })
    expect(heard(agent).map((m) => m['requestId'])).toEqual(['r1', 'r2'])
  })

  it('takes an answer only from the agent the install went to', () => {
    ask(first, 'r1', buildA)
    land(first, 'r1', socket())
    expect([heard(holder), installs.inUse(buildA)]).toEqual([[], true])
    land(first, 'r1')
    expect([heard(holder).length, installs.inUse(buildA)]).toEqual([1, false])
  })

  it('has the answer passed on and noted even when it is no longer followed, and only while the holder listens', () => {
    land(first, 'of-an-earlier-relay')
    expect(heard(holder)).toEqual([expect.objectContaining({ requestId: 'of-an-earlier-relay' })])
    expect(deps.captures.noteAppDone).toHaveBeenCalledWith(first.id, expect.anything(), 'of-an-earlier-relay')
    Object.assign(holder, { readyState: WebSocket.CLOSING })
    land(first, 'of-an-earlier-relay')
    expect(heard(holder)).toEqual([])
  })

  it('of one session are left alone by what happens to another', () => {
    const returned = socket()
    ask(first, 'r1', buildA)
    ask(second, 'r1', buildB)
    installs.agentLost(new Set([first.id, second.id]), 'Agent disconnected')
    installs.rebound(first.id, returned)
    installs.coldReady(second)
    land(second, 'r1', returned)
    expect(installs.inUse(buildB)).toBe(true)
    land(first, 'r1', returned)
    land(second, 'r1')
    expect([first.installed?.buildId, second.installed]).toEqual([buildA, undefined])

    ask(first, 'r2', buildA)
    ask(second, 'r2', buildB)
    installs.forgetSession(first.id)
    expect([installs.inUse(buildA), installs.inUse(buildB)]).toEqual([false, true])
  })

  it('go with the agent they were sent to, or all at once', () => {
    const other = socket()
    ask(first, 'r1', buildA)
    ask(second, 'r1', buildB)
    installs.rebound(second.id, other)
    installs.forgetAgent(agent)
    expect([installs.inUse(buildA), installs.inUse(buildB)]).toEqual([false, true])
    installs.clear()
    expect(installs.inUse(buildB)).toBe(false)
  })

  describe('a build that is deleted', () => {
    it('ends its own installs, each answered once, and no other build\'s', () => {
      ask(first, 'r1', buildA)
      ask(second, 'r1', buildB)
      installs.buildDeleted(buildA)
      installs.buildDeleted(buildA)
      expect(heard(holder)).toEqual([error(first.id, 'r1', 'Build was deleted')])
      expect([installs.inUse(buildA), installs.inUse(buildB)]).toEqual([false, true])
      expect([first.pendingInstall, second.pendingInstall?.buildId]).toEqual([undefined, buildB])
    })

    it('is told to whoever holds the session now, when the socket that asked is gone', () => {
      const asked = socket()
      ask(first, 'r1', buildA, { ws: asked })
      Object.assign(asked, { readyState: WebSocket.CLOSED })
      installs.buildDeleted(buildA)
      expect(heard(holder)).toEqual([error(first.id, 'r1', 'Build was deleted')])
    })

    it('is not told to them of an install that another has replaced', () => {
      const asked = socket()
      ask(first, 'r1', buildA, { ws: asked })
      ask(first, 'r2', buildB)
      Object.assign(asked, { readyState: WebSocket.CLOSED })
      installs.buildDeleted(buildA)
      expect(heard(holder)).toEqual([])
    })
  })
})
