import { describe, expect, it } from 'vitest'
import { SessionBoots } from '../SessionBoots'

describe('SessionBoots', () => {
  it('a boot is current until another begins, the device is shut down or the relay is lost', () => {
    const boots = new SessionBoots()
    const first = boots.begin()
    expect(first.isStale()).toBe(false)
    const second = boots.begin()
    expect([first.isStale(), second.isStale()]).toEqual([true, false])
    boots.retire('shut-down')
    expect(second.isStale()).toBe(true)
  })

  it('tells each overlapping boot what it lost to, not what the last one did', () => {
    const boots = new SessionBoots()
    const [first, second] = [boots.begin(), boots.begin()]
    boots.retire('relay-lost')
    expect([second.takeAbandonReason(), first.takeAbandonReason()]).toEqual(['relay-lost', 'superseded'])
  })

  it('keeps the reason a boot lost to when more happens after it', () => {
    const boots = new SessionBoots()
    const boot = boots.begin()
    boots.retire('shut-down')
    boots.retire('relay-lost')
    expect(boot.takeAbandonReason()).toBe('shut-down')
  })

  it('gives a recorded reason once, and says superseded when there is none', () => {
    const boots = new SessionBoots()
    const boot = boots.begin()
    expect(boot.takeAbandonReason()).toBe('superseded')
    boots.retire('shut-down')
    expect([boot.takeAbandonReason(), boot.takeAbandonReason()]).toEqual(['shut-down', 'superseded'])
  })

  it('records nothing for a boot that has ended, and drops what an ending boot did not read', () => {
    const boots = new SessionBoots()
    const reasons = (boots as unknown as { reasons: Map<number, string> }).reasons
    boots.begin().end()
    boots.retire('shut-down')
    expect(reasons.size).toBe(0)
    const boot = boots.begin()
    boots.retire('shut-down')
    expect(reasons.size).toBe(1)
    boot.end()
    expect(reasons.size).toBe(0)
  })

  it('makes waiting work stale on a boot, a shutdown and a relay loss, and not when a boot ends', () => {
    const boots = new SessionBoots()
    const boot = boots.begin()
    const [first, second] = [boots.staleAfterRestart(), boots.staleAfterRestart()]
    boot.end()
    expect([first(), second()]).toEqual([false, false])
    boots.begin()
    const third = boots.staleAfterRestart()
    expect([first(), third()]).toEqual([true, false])
    boots.retire('relay-lost')
    expect(third()).toBe(true)
  })
})
