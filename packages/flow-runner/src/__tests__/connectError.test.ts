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
    const text = describeConnectError(err, 'darwin')
    expect(text.startsWith(`${formatError(err)}. `)).toBe(true)
    expect(text.split(hint)).toHaveLength(2)
  })

  it.each([
    ['another platform', fail('EHOSTUNREACH', v4), 'linux'],
    ['a refused connection', fail('ECONNREFUSED', v4), 'darwin'],
    ['a host that refused on one address', all(fail('EHOSTUNREACH', v6), fail('ECONNREFUSED', v4)), 'darwin'],
    ['an error with no code', new Error('relay handshake timed out'), 'darwin'],
  ])('is formatError alone for %s', (_name, err, platform) => {
    expect(describeConnectError(err, platform)).toBe(formatError(err))
  })
})
