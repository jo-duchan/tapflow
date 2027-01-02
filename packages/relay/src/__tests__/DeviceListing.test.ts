import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { closeDb, getDb, initDb } from '../db'
import { DeviceListing } from '../DeviceListing'
import { SessionManager } from '../SessionManager'

// That the listing is the asker's own. What it says of each device is `SessionManager.test.ts`, and the settings laid over
// it `devicePrefs.test.ts`.

describe('DeviceListing', () => {
  let dir: string
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-listing-'))
    initDb(path.join(dir, 'test.db'))
    for (const id of [1, 2]) getDb().prepare(`INSERT INTO users (id, email, role, password_hash) VALUES (?, ?, 'Admin', 'x')`).run(id, `u${id}@x`)
    getDb().prepare(`INSERT INTO device_favourites (user_id, agent_key, device_id) VALUES (1, 'mac', 'devA')`).run()
  })
  afterAll(() => { closeDb(); fs.rmSync(dir, { recursive: true }) })

  it('is the one of whoever asks, sent to them alone', () => {
    const socket = () => ({ readyState: WebSocket.OPEN, send: vi.fn() }) as unknown as WebSocket & { send: ReturnType<typeof vi.fn> }
    const [agent, ann, bob] = [socket(), socket(), socket()]
    const sessions = new SessionManager()
    const list = vi.spyOn(sessions, 'list')
    sessions.create(agent, [{ id: 'devA', name: 'A', platform: 'ios', status: 'booted' }], 'mac', 'ios', undefined, [])
    const users = new Map<WebSocket, string>([[ann, '1'], [bob, '2']])
    const isAlive = vi.fn(() => true)
    const macAdmission = vi.fn(() => ({}) as never)
    const listing = new DeviceListing(sessions, { macAdmission }, { isAlive }, { ownerOf: (ws) => `tab-${users.get(ws)}`, userOf: (ws) => users.get(ws)! })

    const favourites = (ws: typeof ann) => {
      listing.answer(ws)
      const [msg, ...more] = ws.send.mock.calls.splice(0).map(([m]) => JSON.parse(String(m)) as { type: string; features: string[]; sessions: Array<{ devices: Array<{ favourite?: boolean }> }> })
      expect(more).toEqual([])
      expect(msg!.type).toBe('agents:listed')
      expect(msg!.features).toContain('device-lease')
      return msg!.sessions.flatMap((s) => s.devices.map((d) => d.favourite ?? false))
    }
    expect(favourites(ann)).toEqual([true])
    expect(favourites(bob)).toEqual([false])
    expect(list.mock.calls.map(([owner, , , user]) => [owner, user])).toEqual([['tab-1', '1'], ['tab-2', '2']])
    expect(macAdmission).toHaveBeenCalled()
  })
})
