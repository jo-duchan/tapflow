import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import http from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import { initDb, closeDb } from '../db'

// On macOS another process can bind 127.0.0.1 on a port the relay holds dual-stack, and then takes every connection
// the tests make to 127.0.0.1: a stray 404 or "not found" from someone else's server. Tests pass `listenHost:
// '127.0.0.1'` so that bind fails instead. Mutations: ignore `listenHost` in start() (the second case fails); make
// it the default (the first case fails).

function bind(port: number): Promise<string> {
  const intruder = http.createServer()
  return new Promise((resolve) => {
    intruder.once('error', (err: NodeJS.ErrnoException) => resolve(err.code ?? 'error'))
    intruder.listen({ port, host: '127.0.0.1' }, () => intruder.close(() => resolve('bound')))
  })
}

describe('the address a relay listens on', () => {
  let tmpDir: string
  let server: RelayServer | null = null

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-listen-host-'))
    initDb(path.join(tmpDir, 'test.db'))
  })
  afterAll(() => {
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })
  afterEach(async () => {
    await server?.stop()
    server = null
  })

  it('is dual-stack by default, so LAN agents reach it over IPv4 and IPv6', async () => {
    server = new RelayServer({ port: 0 })
    await server.start()
    expect((server.address() as { address: string }).address).toBe('::')
  })

  it('with listenHost 127.0.0.1, no other server can bind 127.0.0.1 on the same port', async () => {
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1' })
    await server.start()
    const { address, port } = server.address() as { address: string; port: number }
    expect(address).toBe('127.0.0.1')
    expect(await bind(port)).toBe('EADDRINUSE')
  })
})
