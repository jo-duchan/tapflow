import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

// #1348: RelayServer imports SessionManager before lib/config loads <dataDir>/.env, so reading
// IDLE_TIMEOUT_MS at import time saw only the shell value. Real config and real .env file here, no mocks.
describe('SessionManager idle timeout from the data directory .env', () => {
  let dataDir: string
  const clear = () => { delete process.env.IDLE_TIMEOUT_MS; delete process.env.TAPFLOW_DATA_DIR }

  beforeEach(() => {
    vi.resetModules()
    clear()
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-idle-env-'))
    fs.writeFileSync(path.join(dataDir, '.env'), 'IDLE_TIMEOUT_MS=120000\n', { mode: 0o600 })
    process.env.TAPFLOW_DATA_DIR = dataDir
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    clear()
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  it('honours IDLE_TIMEOUT_MS from .env, and an explicit idleTimeoutMs still wins', async () => {
    const { SessionManager } = await import('../SessionManager.js') // first, as RelayServer does
    const { loadedEnvPath } = await import('../lib/config.js')
    expect(loadedEnvPath).toBe(path.join(dataDir, '.env'))

    const idleTimeoutMs = (sm: object) => (sm as { idleTimeoutMs: number }).idleTimeoutMs
    expect(idleTimeoutMs(new SessionManager())).toBe(120000)
    expect(idleTimeoutMs(new SessionManager({ idleTimeoutMs: 5000 }))).toBe(5000)
  })
})
