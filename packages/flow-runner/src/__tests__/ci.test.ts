import { describe, expect, it } from 'vitest'
import { withoutRelayAddress } from '../ci.js'

describe('withoutRelayAddress', () => {
  it.each([
    ['as typed', 'wss://relay.example.com', 'at wss://relay.example.com: no', 'at ***: no'],
    ['as another scheme, in any case', 'wss://relay.example.com', 'GET https://Relay.example.com:8443/api failed', 'GET ***/api failed'],
    ['alone, with a port', 'wss://relay.example.com', 'host relay.example.com:443 left', 'host *** left'],
    ['a name under it', 'wss://example.com', 'at api.example.com, busy', 'at ***, busy'],
    ['typed with a trailing dot', 'wss://relay.example.com.', 'host relay.example.com left', 'host *** left'],
    ['an IPv6 address, bracketed or not', 'ws://[fd00::5]:4000', 'fd00::5:4000 and [fd00::5]:4000', '*** and ***'],
    ['an address it resolved to', 'wss://relay.example.com', 'connect ECONNREFUSED 203.0.113.9:443', 'connect ECONNREFUSED'],
    ['another Mac dialled, for a relay on this machine', 'ws://localhost:4000', 'connect ECONNREFUSED 10.0.0.5:4000', 'connect ECONNREFUSED'],
    ['whose name starts as this machine\'s does', 'wss://localhost.example.com', 'GET https://localhost.example.com/x: getaddrinfo ENOTFOUND localhost.example.com', 'GET ***/x: getaddrinfo ENOTFOUND'],
    ['whose name starts as a loopback address does', 'wss://127.example.com', 'GET https://127.example.com/x: getaddrinfo ENOTFOUND 127.example.com', 'GET ***/x: getaddrinfo ENOTFOUND'],
    ['the URL of a one-word host, and not the word', 'ws://mac:4000', 'the mac at http://mac:4000/x', 'the mac at ***/x'],
  ])('takes out the relay %s', (_what, relay, text, out) => {
    expect(withoutRelayAddress(text, relay)).toBe(out)
  })

  it('stays fast on a long text with no break in it', () => {
    const text = 'a'.repeat(50_000)
    const started = performance.now()
    expect(withoutRelayAddress(text, 'wss://relay.example.com')).toBe(text)
    expect(performance.now() - started).toBeLessThan(500)
  })

  it.each([
    ['another host', 'wss://relay.example.com', 'http://relay.example.community/x'],
    ['anything, for a relay on this machine', 'ws://localhost:4000', 'ws://localhost:4000: connect ECONNREFUSED 127.0.0.1:4000'],
    ['its IPv6 form too', 'ws://localhost:4000', 'connect ECONNREFUSED ::1:4000, connect ECONNREFUSED 127.0.0.1:4000'],
    ['words that only look like an error', 'wss://relay.example.com', 'no element matches "connect WIFI first"'],
    ['another URL, for an address with no scheme', 'relay.example.com:4000', 'see http://foo.com/x'],
    ['anything, without a relay', '', 'see http://foo.com/x'],
  ])('leaves %s', (_what, relay, text) => {
    expect(withoutRelayAddress(text, relay)).toBe(text)
  })
})
