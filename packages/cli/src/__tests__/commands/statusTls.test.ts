import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The relay config decides the default URL scheme, and the socket options decide whether a
// loopback certificate is accepted, so the test owns both.
const state = vi.hoisted(() => ({
  config: {
    relay: { url: null as string | null },
    local: { port: 4000 },
    tls: null as unknown,
  },
  sockets: [] as Array<{ url: string; options?: { rejectUnauthorized?: boolean } }>,
}))

vi.mock('@tapflowio/relay', () => ({ config: state.config, assertInstallDir: vi.fn() }))

vi.mock('ws', () => {
  class FakeWebSocket {
    handlers: Record<string, (arg?: unknown) => void> = {}

    constructor(
      public url: string,
      public options?: { rejectUnauthorized?: boolean },
    ) {
      state.sockets.push(this)
      // `cmdStatus` attaches its handlers right after the constructor, then waits for `open`.
      queueMicrotask(() => this.handlers.open?.())
    }

    on(event: string, cb: (arg?: unknown) => void) {
      this.handlers[event] = cb
      return this
    }

    send() {
      this.handlers.message?.({
        toString: () => JSON.stringify({ type: 'agents:listed', sessions: [] }),
      })
    }

    close() {}
    terminate() {}
  }

  return { WebSocket: FakeWebSocket }
})

import { cmdStatus } from '../../commands/status.js'

describe('cmdStatus relay URL and TLS', () => {
  beforeEach(() => {
    state.sockets.length = 0
    state.config.relay.url = null
    state.config.tls = null
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => vi.restoreAllMocks())

  it('defaults to ws://localhost when the config has no tls block', async () => {
    await cmdStatus({})
    expect(state.sockets[0].url).toBe('ws://localhost:4000')
    expect(state.sockets[0].options).toBeUndefined()
  })

  it('defaults to wss://localhost and accepts that certificate when the config has a tls block', async () => {
    state.config.tls = { mode: 'import-cert', certPath: '/cert.pem', keyPath: '/key.pem' }
    await cmdStatus({})
    expect(state.sockets[0].url).toBe('wss://localhost:4000')
    expect(state.sockets[0].options).toEqual({ rejectUnauthorized: false })
  })

  it('keeps full certificate verification for a remote relay', async () => {
    await cmdStatus({ relay: 'wss://tap.example.com' })
    expect(state.sockets[0].url).toBe('wss://tap.example.com')
    expect(state.sockets[0].options).toBeUndefined()
  })

  it('turns an https relay URL into wss and keeps verification', async () => {
    await cmdStatus({ relay: 'https://tap.example.com' })
    expect(state.sockets[0].url).toBe('wss://tap.example.com')
    expect(state.sockets[0].options).toBeUndefined()
  })

  it('leaves a loopback wss relay from --relay unverified too', async () => {
    await cmdStatus({ relay: 'wss://127.0.0.1:4000' })
    expect(state.sockets[0].options).toEqual({ rejectUnauthorized: false })
  })
})
