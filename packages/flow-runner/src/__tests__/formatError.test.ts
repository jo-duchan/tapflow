import { describe, it, expect } from 'vitest'
import { formatError } from '../errors.js'

describe('formatError', () => {
  it('returns non-empty Error messages verbatim', () => {
    expect(formatError(new Error('ECONNREFUSED'))).toBe('ECONNREFUSED')
    expect(formatError(new Error('  padded message  '))).toBe('  padded message  ')
    expect(formatError(new AggregateError([new Error('inner')], 'Outer summary'))).toBe('Outer summary')
  })

  it('joins distinct sub-error messages for an empty-message AggregateError', () => {
    const errV6 = Object.assign(new Error('connect ECONNREFUSED ::1:4000'), { code: 'ECONNREFUSED' })
    const errV4 = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:4000'), { code: 'ECONNREFUSED' })
    const agg = Object.assign(new AggregateError([errV6, errV4], ''), { code: 'ECONNREFUSED' })

    expect(formatError(agg)).toBe('connect ECONNREFUSED ::1:4000, connect ECONNREFUSED 127.0.0.1:4000')
  })

  it('deduplicates identical sub-error messages, including across nested AggregateErrors', () => {
    const dup = new AggregateError([
      new Error('connect ECONNREFUSED 127.0.0.1:4000'),
      new Error('connect ECONNREFUSED 127.0.0.1:4000'),
    ], '')
    expect(formatError(dup)).toBe('connect ECONNREFUSED 127.0.0.1:4000')

    const nested = new AggregateError([
      new AggregateError([
        new Error('connect ECONNREFUSED ::1:4000'),
        new Error('connect ECONNREFUSED 127.0.0.1:4000'),
      ], ''),
      Object.assign(
        new AggregateError([new Error('connect ECONNREFUSED ::1:4000')], ''),
        { code: 'ECONNREFUSED' },
      ),
    ], '')
    expect(formatError(nested)).toBe('connect ECONNREFUSED ::1:4000, connect ECONNREFUSED 127.0.0.1:4000')
  })

  it('skips empty sub-errors and falls back to code when no sub-error has detail', () => {
    const mixed = new AggregateError([
      new Error(''),
      null,
      undefined,
      new Error('connect ECONNREFUSED 127.0.0.1:4000'),
    ], '')
    expect(formatError(mixed)).toBe('connect ECONNREFUSED 127.0.0.1:4000')

    const emptySubsWithCode = Object.assign(new AggregateError([new Error('')], ''), { code: 'ECONNREFUSED' })
    expect(formatError(emptySubsWithCode)).toBe('ECONNREFUSED')

    const noSubsWithCode = Object.assign(new AggregateError([], ''), { code: 'ECONNREFUSED' })
    expect(formatError(noSubsWithCode)).toBe('ECONNREFUSED')
  })

  it('extracts detail from cause or code on empty/whitespace-message Errors', () => {
    const codeOnly = Object.assign(new Error('   '), { code: 'ECONNRESET' })
    expect(formatError(codeOnly)).toBe('ECONNRESET')

    const withCause = new Error('', {
      cause: new AggregateError([new Error('connect ECONNREFUSED ::1:4000')], ''),
    })
    expect(formatError(withCause)).toBe('connect ECONNREFUSED ::1:4000')

    const numericCode = Object.assign(new Error(''), { code: 123 })
    expect(formatError(numericCode)).toBe('Error')
  })

  it('falls back to error.name or Unknown error when no detail exists', () => {
    expect(formatError(new AggregateError([], ''))).toBe('AggregateError')
    expect(formatError(new Error(''))).toBe('Error')
    expect(formatError(Object.assign(new Error(''), { name: '' }))).toBe('Unknown error')
  })

  it('guards against cycles and exponential DAGs in errors and cause', () => {
    const selfAgg = Object.assign(new AggregateError([], ''), { code: 'ECONNREFUSED' })
    selfAgg.errors.push(selfAgg)
    expect(formatError(selfAgg)).toBe('ECONNREFUSED')

    const bareSelfAgg = new AggregateError([], '')
    bareSelfAgg.errors.push(bareSelfAgg)
    expect(formatError(bareSelfAgg)).toBe('AggregateError')

    const a: Error & { cause?: unknown } = new Error('')
    const b: Error & { cause?: unknown; code?: string } = new Error('')
    a.cause = b
    b.cause = a
    b.code = 'ETIMEDOUT'
    expect(formatError(a)).toBe('ETIMEDOUT')

    const shared = new Error('boom')
    const dag = new AggregateError([
      new Error('', { cause: shared }),
      Object.assign(new Error('', { cause: shared }), { code: 'SHOULD_NOT_APPEAR' }),
    ], '')
    expect(formatError(dag)).toBe('boom')

    let node: Error = new Error('')
    for (let i = 0; i < 30; i++) {
      node = new AggregateError([node, node], '')
    }
    expect(formatError(node)).toBe('AggregateError')
  })

  it('handles non-Error values and hostile objects safely without throwing', () => {
    expect(formatError('connection refused')).toBe('connection refused')
    expect(formatError('')).toBe('Unknown error')
    expect(formatError('   ')).toBe('Unknown error')
    expect(formatError(null)).toBe('null')
    expect(formatError(undefined)).toBe('undefined')
    expect(formatError(42)).toBe('42')
    expect(formatError(false)).toBe('false')
    expect(formatError(Symbol('err'))).toBe('Symbol(err)')
    expect(formatError({ message: 'plain object error' })).toBe('plain object error')
    expect(formatError({ message: '', code: 'E_PLAIN' })).toBe('E_PLAIN')
    expect(formatError({ errors: [{ message: 'one' }, { code: 'E_TWO' }] })).toBe('one, E_TWO')
    expect(formatError(Object.create(null))).toBe('Unknown error')
    expect(formatError(Object.assign(Object.create(null), { code: 'ECONNREFUSED' }))).toBe('ECONNREFUSED')

    const hostile = {
      get message() { throw new Error('getter failed') },
      get errors() { throw new Error('getter failed') },
      get cause() { throw new Error('getter failed') },
      get code() { throw new Error('getter failed') },
      get name() { throw new Error('getter failed') },
      toString() { throw new Error('toString failed') },
    }
    expect(formatError(hostile)).toBe('Unknown error')
  })

  describe('a host that cannot be reached', () => {
    const unreachable = (host: string) => Object.assign(new Error(`connect EHOSTUNREACH ${host}:4000`), { code: 'EHOSTUNREACH' })
    const hint = 'System Settings > Privacy & Security > Local Network'

    it('names the macOS local network setting once, after every address', () => {
      const agg = Object.assign(new AggregateError([unreachable('fe80::1'), unreachable('192.168.0.9')], ''), { code: 'EHOSTUNREACH' })
      const text = formatError(agg, 'darwin')
      expect(text).toMatch(/^connect EHOSTUNREACH fe80::1:4000, connect EHOSTUNREACH 192\.168\.0\.9:4000\. /)
      expect(text.split(hint)).toHaveLength(2)
      expect(formatError(unreachable('192.168.0.9'), 'darwin')).toContain(hint)
    })

    it('does not repeat it when an error that quotes the text is formatted again', () => {
      const inner = unreachable('192.168.0.9')
      const wrapped = new Error(`relay connection failed: ${formatError(inner, 'darwin')}`, { cause: inner })
      expect(formatError(wrapped, 'darwin').split(hint)).toHaveLength(2)
    })

    it('says nothing of it on another platform or for another error', () => {
      const refused = Object.assign(new Error('connect ECONNREFUSED 192.168.0.9:4000'), { code: 'ECONNREFUSED' })
      expect(formatError(unreachable('192.168.0.9'), 'linux')).toBe('connect EHOSTUNREACH 192.168.0.9:4000')
      expect(formatError(refused, 'darwin')).toBe('connect ECONNREFUSED 192.168.0.9:4000')
    })
  })
})
