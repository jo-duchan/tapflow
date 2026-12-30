import { describe, it, expect } from 'vitest'
import { describeConnectError } from '../connectError.js'
import { formatError } from '../errors.js'

describe('describeConnectError', () => {
  const fail = (code: string, host: string) => Object.assign(new Error(`connect ${code} ${host}:4000`), { code })
  // Node gives the aggregate the code of the first address it tried.
  const all = (...errors: Array<Error & { code: string }>) => Object.assign(new AggregateError(errors, ''), { code: errors[0]!.code })
  const hint = 'System Settings > Privacy & Security > Local Network'
  const v6 = 'fe80::1'
  const v4 = '192.168.0.9'

  it.each([
    ['one address', fail('EHOSTUNREACH', v4)],
    ['every address', all(fail('EHOSTUNREACH', v6), fail('EHOSTUNREACH', v4))],
    ['an address after one that failed otherwise', all(fail('ETIMEDOUT', v6), fail('EHOSTUNREACH', v4))],
    ['an error that quotes it', new Error('relay connection failed: connect EHOSTUNREACH', { cause: fail('EHOSTUNREACH', v4) })],
  ])('names the macOS setting once when the unreachable host is %s', (_name, err) => {
    const text = describeConnectError(err, 'darwin', {})
    expect(text.startsWith(`${formatError(err)}. `)).toBe(true)
    expect(text.split(hint)).toHaveLength(2)
  })

  it.each([
    ['another platform', fail('EHOSTUNREACH', v4), 'linux'],
    ['a refused connection', fail('ECONNREFUSED', v4), 'darwin'],
    ['a host that refused on one address', all(fail('EHOSTUNREACH', v6), fail('ECONNREFUSED', v4)), 'darwin'],
    ['an error with no code', new Error('relay handshake timed out'), 'darwin'],
  ])('is formatError alone for %s', (_name, err, platform) => {
    expect(describeConnectError(err, platform, {})).toBe(formatError(err))
  })

  // A secret that holds `wss://host` masks neither the host nor its address in a CI log.
  it.each([
    ['an address', fail('ECONNREFUSED', v4), 'connect ECONNREFUSED'],
    ['an address and the local one', new Error(`connect EHOSTUNREACH ${v4}:4000 - Local (192.168.0.2:51234)`), 'connect EHOSTUNREACH'],
    ['every address', all(fail('ETIMEDOUT', v6), fail('ECONNREFUSED', v4)), 'connect ETIMEDOUT'],
    ['a name', new Error('getaddrinfo ENOTFOUND relay.example.test'), 'getaddrinfo ENOTFOUND'],
    ['fetch\'s timeout', new Error('Connect Timeout Error (attempted address: relay.example.test:4000, timeout: 10000ms)'), '(timeout: 10000ms)'],
    ['fetch\'s timeout on every address', new Error('Connect Timeout Error (attempted addresses: 192.168.0.9:443, fe80::1:443, timeout: 10000ms)'), '(timeout: 10000ms)'],
    ['a certificate', new Error("Hostname/IP does not match certificate's altnames: Host: relay.example.test. is not in the cert's altnames: DNS:other.example.test"), "certificate's altnames"],
  ])('in CI keeps the cause and drops %s', (_name, err, kept) => {
    const text = describeConnectError(err, 'linux', { CI: 'true' })
    expect(text).toContain(kept)
    expect(text).not.toMatch(/example\.test|192\.168|fe80/)
  })
})
