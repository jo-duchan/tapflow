import { describe, it, expect, beforeEach } from 'vitest'
import { ConnectionRejections } from '../ConnectionRejections'

// The throttle on a clock of its own. That a refused socket reaches it is `authRevalidation.test.ts`.

describe('ConnectionRejections', () => {
  let at: number
  let lines: string[]
  let rejections: ConnectionRejections
  beforeEach(() => {
    at = 1_000_000
    lines = []
    rejections = new ConnectionRejections({ add: (line) => { lines.push(line) } }, () => at)
  })

  it('holds a token to one line until a minute has passed, and the next line counts what it held', () => {
    rejections.log('1.2.3.4', 'why', 7)
    at += 59_999
    rejections.log('1.2.3.4', 'why', 7)
    expect(lines).toEqual(['WS connection rejected from 1.2.3.4 — why'])
    at += 1
    rejections.log('1.2.3.4', 'why', 7)
    at += 60_000
    rejections.log('1.2.3.4', 'why', 7)
    expect(lines.slice(1)).toEqual([
      'WS connection rejected from 1.2.3.4 — why (+1 more in the last minute)',
      'WS connection rejected from 1.2.3.4 — why',
    ])
  })

  it('counts by token when there is one, wherever it comes from, and by address when there is none', () => {
    rejections.log('1.1.1.1', 'why', 7)
    rejections.log('2.2.2.2', 'why', 7)
    rejections.log('1.1.1.1', 'why', 8)
    rejections.log('1.1.1.1', 'why', undefined)
    rejections.log('2.2.2.2', 'why', undefined)
    rejections.log('2.2.2.2', 'why', undefined)
    expect(lines).toHaveLength(4)
  })

  // An address costs the sender nothing, so what is kept for each must not grow without end.
  it('lets go of addresses whose minute has passed once there are many, and keeps the others', () => {
    const kept = (rejections as unknown as { refused: Map<string, unknown> }).refused
    for (let i = 0; i < 1001; i++) rejections.log(`old-${i}`, 'why', undefined)
    at += 30_000
    rejections.log('recent', 'why', undefined)
    expect(kept.size).toBe(1002)
    at += 30_000
    rejections.log('new', 'why', undefined)
    expect([...kept.keys()]).toEqual(['addr:recent', 'addr:new'])
  })
})
