import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DisplayMetrics } from '../displayMetrics'
import { SettledDisplay } from '../SettledDisplay'

// When a reading counts as settled, and what is said of it. What a screen does with it: `SessionScreen.test.ts`.

const at = (rotation: 0 | 90 | 180 | 270, natural = [1080, 2424], current = natural): DisplayMetrics =>
  ({ natural: { width: natural[0]!, height: natural[1]! }, current: { width: current[0]!, height: current[1]! }, rotation })

/** A display whose readings come in `order`, the last of them for good. `null` is a read that fails. */
function display(...order: Array<DisplayMetrics | null>) {
  const did: string[] = []
  let now = 1_000
  const getDisplayMetrics = vi.fn(async (_serial: string) => {
    did.push('read')
    const next = order.length > 1 ? order.shift()! : order[0]!
    if (next === null) throw new Error('offline')
    return next
  })
  const settled = new SettledDisplay({ getDisplayMetrics }, 300, { now: () => now, sleep: async (ms) => { did.push(`wait ${ms}`); now += ms } })
  return { did, getDisplayMetrics, read: () => settled.read('emulator-5554') }
}

describe('SettledDisplay', () => {
  let said: string[]
  beforeEach(() => { said = []; for (const level of ['log', 'info'] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => { said.push(a.join(' ')) }) })
  afterEach(() => { vi.restoreAllMocks() })

  it('takes three equal readings, a gap apart', async () => {
    const d = display(at(0))
    expect(await d.read()).toEqual(at(0))
    expect(d.did).toEqual(['read', 'wait 300', 'read', 'wait 300', 'read'])
    expect(d.getDisplayMetrics).toHaveBeenCalledWith('emulator-5554')
    expect(said.join('\n')).toContain('display settled after 3 samples in 600ms (stable)')
  })

  it.each([
    ['the rotation', at(0), at(270), 'rotation 0→270'],
    ['the panel\'s width', at(0), at(0, [1000, 2424], [1080, 2424]), 'panel'],
    ['the panel\'s height', at(0), at(0, [1080, 2000], [1080, 2424]), 'panel'],
    ['the drawn width', at(0), at(0, [1080, 2424], [1000, 2424]), 'screen'],
    ['the drawn height', at(0), at(0, [1080, 2424], [1080, 2000]), 'screen'],
    ['everything', at(0), at(90, [2076, 2152], [2152, 2076]), 'panel, screen, rotation 0→90'],
  ])('starts over when %s moves, and says what did', async (_what, before, after, moved) => {
    const d = display(before, before, after)
    expect(await d.read()).toEqual(after)
    expect(d.getDisplayMetrics).toHaveBeenCalledTimes(5)
    expect(said.filter((l) => l.includes('still moving')).map((l) => l.split('sample ')[1])).toEqual([`3: ${moved}`])
  })

  it('starts over after a read that failed', async () => {
    const d = display(at(0), at(0), null, at(0))
    expect(await d.read()).toEqual(at(0))
    expect(d.getDisplayMetrics).toHaveBeenCalledTimes(6)
  })

  it('gives up after twelve readings, with the last one', async () => {
    const turning = Array.from({ length: 12 }, (_, i) => at(i % 2 ? 90 : 0))
    const d = display(...turning, at(180))
    expect(await d.read()).toEqual(at(90))
    expect(d.getDisplayMetrics).toHaveBeenCalledTimes(12)
    expect(said.join('\n')).toContain('display settled after 12 samples in 3600ms (gave up, using the last reading)')
  })

  it('answers nothing for a device that cannot be read', async () => {
    const d = display(null)
    expect(await d.read()).toBeNull()
    expect(d.getDisplayMetrics).toHaveBeenCalledTimes(12)
  })

  it.each([[undefined, 300], ['5', 5]])('waits 300 ms between readings unless told otherwise (%s)', async (told, gap) => {
    vi.stubEnv('TAPFLOW_METRICS_GAP_MS', told)
    vi.useFakeTimers()
    try {
      const getDisplayMetrics = vi.fn(async () => at(0))
      const read = new SettledDisplay({ getDisplayMetrics }).read('emulator-5554')
      await vi.advanceTimersByTimeAsync(2 * gap - 1)
      expect(getDisplayMetrics).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1)
      expect(await read).toEqual(at(0))
    } finally {
      vi.useRealTimers()
      vi.unstubAllEnvs()
    }
  })
})
