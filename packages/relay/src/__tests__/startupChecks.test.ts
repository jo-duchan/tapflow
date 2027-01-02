import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import type { LaunchDefaults } from '../lib/config'
import { closeDb, getDb, initDb } from '../db'

// What a relay says at start about its database and its config. Through `start()`, because being said at start is the
// point. The accounts that differ only in letter case are in `teamAccounts.test.ts`.

describe('RelayServer: what it warns of at start', () => {
  let dir: string
  let server: RelayServer | null = null

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-startup-'))
    initDb(path.join(dir, 'test.db'))
  })
  afterEach(async () => {
    await server?.stop()
    server = null
    vi.restoreAllMocks()
    closeDb()
    fs.rmSync(dir, { recursive: true })
  })

  async function warnedAtStart(launchDefaults?: LaunchDefaults): Promise<string[]> {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', ...(launchDefaults ? { launchDefaults } : {}) })
    await server.start()
    return warn.mock.calls.map((c) => String(c[0]))
  }

  const user = (id: number, role: string) => getDb()
    .prepare("INSERT INTO users (id, email, display_name, role, password_hash) VALUES (?, ?, 'U', ?, 'h')").run(id, `u${id}@test.local`, role)
  const token = (id: number, userId: number, scope: string, expiresAt: string | null = null) => getDb()
    .prepare('INSERT INTO personal_access_tokens (id, user_id, name, token_hash, scope, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, userId, `t${id}`, `hash${id}`, scope, expiresAt)
  const orphaned = (lines: string[]) => lines.filter((l) => l.includes('agent token(s) belong'))

  it('counts the agent tokens of members who are no longer Admins', async () => {
    user(1, 'Admin')
    user(2, 'QA')
    token(1, 1, 'agent')
    token(2, 2, 'agent')
    token(3, 2, 'view, agent', '2999-01-01T00:00:00.000Z')
    // Not an agent token, and one that has expired.
    token(4, 2, 'view')
    token(5, 2, 'agent', '2020-01-01T00:00:00.000Z')
    const lines = orphaned(await warnedAtStart())
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/(^|\D)2 agent token\(s\) belong to a member who is no longer an Admin/)
  })

  it('says nothing of agent tokens that Admins hold', async () => {
    user(1, 'Admin')
    token(1, 1, 'agent')
    expect(orphaned(await warnedAtStart())).toEqual([])
  })

  it('names the launch defaults that match no uploaded build', async () => {
    getDb().prepare("INSERT INTO apps (id, name, platform) VALUES (1, 'A', 'ios')").run()
    getDb().prepare("INSERT INTO builds (id, app_id, version_name, build_number, bundle_id, file_path) VALUES (1, 1, '1.0', '1', 'com.example.App', '/x')").run()
    const lines = (await warnedAtStart(new Map([['com.example.App', {}], ['com.example.app', {}], ['com.typo', {}]])))
      .filter((l) => l.includes('in tapflow.config.json'))
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('launch.com.example.app in tapflow.config.json matches no build; did you mean com.example.App?')
    expect(lines[1]).toContain('launch.com.typo in tapflow.config.json matches no uploaded build yet')
  })
})
