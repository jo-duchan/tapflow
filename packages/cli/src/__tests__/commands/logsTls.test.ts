import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import https from 'node:https'
import type { AddressInfo } from 'node:net'

// The relay config decides the default URL scheme, so the test owns it.
const state = vi.hoisted(() => ({
  config: {
    relay: { url: null as string | null },
    local: { port: 4000 },
    tls: null as unknown,
  },
}))

vi.mock('@tapflowio/relay', () => ({ config: state.config, assertInstallDir: vi.fn() }))

import { cmdLogs } from '../../commands/logs.js'
import { localRelayBase, relayFetch } from '../../lib/relayFetch.js'

// The relay's own test certificate is issued for tap.example.com, so it never matches `localhost`:
// the situation of a relay installed with `import-cert` for its domain.
const fixture = (name: string) => fs.readFileSync(new URL(`../../../../relay/src/__tests__/fixtures/${name}`, import.meta.url), 'utf-8')

describe('tapflow logs against an HTTPS relay on this host', () => {
  let server: https.Server
  let port: number
  let output: string[]

  beforeAll(async () => {
    server = https.createServer({ cert: fixture('tls-cert.pem'), key: fixture('tls-key.pem') }, (req, res) => {
      if (req.url?.startsWith('/api/v1/logs')) {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(['[2024-01-01T00:00:00.000Z] relay started over https']))
        return
      }
      res.statusCode = 404
      res.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

  beforeEach(() => {
    output = []
    state.config.local.port = port
    state.config.tls = { provider: 'import' }
    vi.spyOn(console, 'log').mockImplementation((...args) => output.push(args.join(' ')))
    vi.spyOn(console, 'error').mockImplementation((...args) => output.push(args.join(' ')))
    vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('process.exit') })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    state.config.tls = null
  })

  it('defaults to https://localhost when the config has tls', () => {
    expect(localRelayBase()).toBe(`https://localhost:${port}`)
    state.config.tls = null
    expect(localRelayBase()).toBe(`http://localhost:${port}`)
  })

  // The 403 hint names the command to run on the relay host, so it must use the scheme that relay
  // answers. Mutation: a hard-coded `http://localhost` in the hint turns this red.
  it('403 hint names https://localhost when the config has tls', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'nope' }), { status: 403 })))
    try {
      await expect(cmdLogs({ relay: 'http://remote:4000' })).rejects.toThrow('process.exit')
    } finally {
      vi.unstubAllGlobals()
    }
    const joined = output.join('\n')
    expect(joined).toContain(`--relay https://localhost:${port}`)
    expect(joined).not.toContain('--relay http://localhost:')
  })

  it('reads the logs with no --relay', async () => {
    await cmdLogs({})
    expect(output.join('\n')).toContain('relay started over https')
  })

  it('reads the logs with --relay https://localhost:<port>', async () => {
    await cmdLogs({ relay: `https://localhost:${port}` })
    expect(output.join('\n')).toContain('relay started over https')
  })

  // `0.0.0.0` reaches this test server without DNS, yet it is not one of the loopback names the exception covers
  // (`localhost`, `127.0.0.1`, `[::1]`), so the certificate must still be checked and refused.
  it.skipIf(process.platform === 'win32')('keeps certificate verification for any other address', async () => {
    const error = await relayFetch(`https://0.0.0.0:${port}/api/v1/logs`).then(() => null, (err: Error & { cause?: { code?: string } }) => err)
    expect(error).not.toBeNull()
    expect(error!.cause?.code ?? (error as { code?: string }).code).toMatch(/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/)
  })

  it('accepts the certificate on 127.0.0.1 too', async () => {
    const res = await relayFetch(`https://127.0.0.1:${port}/api/v1/logs`)
    expect(res.status).toBe(200)
  })
})
