import { describe, expect, it } from 'vitest'
import { expireLastBoot, forgetLastBoot, noteColdBoot, settleLastBoot, undoLastBoot } from '../admission/lastBoot'
import { SessionManager, type Session } from '../SessionManager'
import { WebSocket } from 'ws'

// Who started a device decides whether automation's cap may shut it down. Getting it wrong shuts down a person's.

const BY_A_PERSON = { booterClass: 'interactive', at: 1 } as const

function session(before?: Session['lastBoot']): Session {
  const sessions = new SessionManager()
  const [id] = sessions.create({} as WebSocket, [{ id: 'devA', name: 'A', platform: 'ios', status: 'shutdown' }])
  const s = sessions.get(id!)!
  s.lastBoot = before
  return s
}
const record = (s: Session) => ({ last: s.lastBoot, pending: s.lastBootPending, expired: s.lastBootExpired })

describe('who started a device', () => {
  it('is whoever sent the cold boot, from when it is sent', () => {
    const s = session()
    noteColdBoot(s, 'rq-1', 'automated', 10)
    expect(record(s)).toEqual({ last: { booterClass: 'automated', at: 10 }, pending: { requestId: 'rq-1', prev: undefined }, expired: undefined })
    settleLastBoot(s, 'rq-1', true, 20)
    expect(record(s)).toEqual({ last: { booterClass: 'automated', at: 10 }, pending: undefined, expired: undefined })
  })

  it('stays as sent when the agent does not say whether the boot was cold', () => {
    const s = session(BY_A_PERSON)
    noteColdBoot(s, 'rq-1', 'automated', 10)
    settleLastBoot(s, 'rq-1', undefined, 20)
    expect(record(s)).toEqual({ last: { booterClass: 'automated', at: 10 }, pending: undefined, expired: undefined })
  })

  it.each([
    ['the device was already up', (s: Session) => settleLastBoot(s, 'rq-1', false, 20)],
    ['the boot failed', (s: Session) => undoLastBoot(s, 'rq-1')],
  ])('goes back to what it was when %s', (_why, answer) => {
    const s = session(BY_A_PERSON)
    noteColdBoot(s, 'rq-1', 'automated', 10)
    answer(s)
    expect(record(s)).toEqual({ last: BY_A_PERSON, pending: undefined, expired: undefined })
  })

  it('goes back to before the first of two boots that are both out', () => {
    const s = session(BY_A_PERSON)
    noteColdBoot(s, 'rq-1', 'automated', 10)
    noteColdBoot(s, 'rq-2', 'automated', 11)
    undoLastBoot(s, 'rq-2')
    expect(s.lastBoot).toEqual(BY_A_PERSON)
  })

  it('goes back to nobody when nobody was known before the first of two', () => {
    const s = session()
    noteColdBoot(s, 'rq-1', 'automated', 10)
    noteColdBoot(s, 'rq-2', 'automated', 11)
    undoLastBoot(s, 'rq-2')
    expect(s.lastBoot).toBeUndefined()
  })

  it('is not changed by the failure or the warm answer of another boot', () => {
    const s = session(BY_A_PERSON)
    noteColdBoot(s, 'rq-2', 'automated', 10)
    const before = record(s)
    undoLastBoot(s, 'rq-1')
    undoLastBoot(s, undefined)
    settleLastBoot(s, 'rq-1', false, 20)
    settleLastBoot(s, 'rq-1', undefined, 20)
    expect(record(s)).toEqual(before)
  })

  it('is an earlier boot that did start it, when the newer one then finds it up', () => {
    const s = session(BY_A_PERSON)
    noteColdBoot(s, 'rq-1', 'automated', 10)
    noteColdBoot(s, 'rq-2', 'automated', 11)
    settleLastBoot(s, 'rq-1', true, 20)
    settleLastBoot(s, 'rq-2', false, 21)
    expect(s.lastBoot).toEqual({ booterClass: 'interactive', at: 20 })
  })

  it.each([
    ['mcp', 'automated'],
    ['dashboard', 'interactive'],
  ] as const)('is the holder (%s) when a boot sent as warm had to start the device', (holderKind, booterClass) => {
    const s = session()
    s.holderKind = holderKind
    settleLastBoot(s, 'rq-1', true, 20)
    expect(s.lastBoot).toEqual({ booterClass, at: 20 })
  })

  it('goes back when nobody answers in time, and not a moment before', () => {
    const s = session(BY_A_PERSON)
    noteColdBoot(s, 'rq-1', 'automated', 10)
    expireLastBoot(s, 109, 100)
    expect(s.lastBootPending).toBeDefined()
    expireLastBoot(s, 110, 100)
    expect(record(s)).toEqual({ last: BY_A_PERSON, pending: undefined, expired: { requestId: 'rq-1', booterClass: 'automated' } })
  })

  it('does not expire once answered', () => {
    const s = session()
    noteColdBoot(s, 'rq-1', 'automated', 10)
    settleLastBoot(s, 'rq-1', true, 20)
    expireLastBoot(s, 10_000, 100)
    expect(record(s)).toEqual({ last: { booterClass: 'automated', at: 10 }, pending: undefined, expired: undefined })
  })

  it('is who sent the boot when the answer comes after it expired, whoever holds the device by then', () => {
    const s = session()
    s.holderKind = 'dashboard'
    noteColdBoot(s, 'rq-1', 'automated', 10)
    expireLastBoot(s, 110, 100)
    settleLastBoot(s, 'rq-1', true, 120)
    expect(s.lastBoot).toEqual({ booterClass: 'automated', at: 120 })
  })

  it('is the holder when what comes after an expired boot is the answer to another', () => {
    const s = session()
    s.holderKind = 'dashboard'
    noteColdBoot(s, 'rq-1', 'automated', 10)
    expireLastBoot(s, 110, 100)
    settleLastBoot(s, 'rq-2', true, 120)
    expect(s.lastBoot).toEqual({ booterClass: 'interactive', at: 120 })
  })

  it('is nobody once the device is down', () => {
    const s = session()
    noteColdBoot(s, 'rq-1', 'automated', 10)
    expireLastBoot(s, 110, 100)
    s.lastBoot = BY_A_PERSON
    forgetLastBoot(s)
    expect(record(s)).toEqual({ last: undefined, pending: undefined, expired: undefined })
  })

  it('is kept when a boot went out after the shutdown that is only now answered', () => {
    const s = session()
    noteColdBoot(s, 'rq-1', 'automated', 10)
    expireLastBoot(s, 110, 100)
    noteColdBoot(s, 'rq-2', 'automated', 120)
    forgetLastBoot(s)
    expect(record(s)).toEqual({ last: { booterClass: 'automated', at: 120 }, pending: { requestId: 'rq-2', prev: undefined }, expired: undefined })
  })
})
