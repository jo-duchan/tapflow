import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'events'
import { FoldableDevices, type FoldableDevicesDeps, type FoldableDevicesTiming } from '../FoldableDevices'
import type { GuestHelperNative } from '../GuestHelper'
import { PanelState } from '../PanelState'
import { PhysicalOrientation } from '../PhysicalOrientation'

const A = 'udid-A'
const B = 'udid-B'
const HOLD = 300
const POLL = 50
const IDLE = 1_000
const QUIET = 400

describe('FoldableDevices', () => {
  let clock: { t: number }
  let open: Record<string, boolean>
  let reads: Record<string, number>
  let procs: Array<EventEmitter & { udid: string; stdin: { end: ReturnType<typeof vi.fn> } }>
  let watched: boolean
  let stuck: boolean
  let multiPanel: Set<string>
  let onPanel: ReturnType<typeof vi.fn<(udid: string) => void>>
  let onPosturesChanged: ReturnType<typeof vi.fn<(udid: string) => void>>
  let devices: FoldableDevices

  // Folds the device the way the Duo does: past 90° its unfolded panel lights.
  const native = (): GuestHelperNative => ({
    spawn: vi.fn((udid: string) => {
      const proc = Object.assign(new EventEmitter(), {
        udid, pid: 50_000 + procs.length, stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn(() => true),
        stdin: Object.assign(new EventEmitter(), {
          writable: true, end: vi.fn(),
          write: vi.fn((line: string) => {
            const [cmd, , to] = line.trim().split(' ')
            if (cmd === 'hinge' && !stuck) open[udid] = Number(to) > 90
            queueMicrotask(() => proc.stdout.emit('data', Buffer.from(`done 0 ${cmd}\n`)))
            return true
          }),
        }),
      })
      procs.push(proc)
      queueMicrotask(() => proc.stdout.emit('data', Buffer.from(`pid ${proc.pid + 1}\nready\n`)))
      return proc
    }),
    findOrphans: vi.fn(async () => []), killPid: vi.fn(), unavailableReason: vi.fn(async () => null),
  } as unknown as GuestHelperNative)

  function make(timing: FoldableDevicesTiming = {}, deps: Partial<FoldableDevicesDeps> = {}): FoldableDevices {
    const panel = (screenId: number, uuid: string, deviceName: string) =>
      ({ screenId, uuid, deviceName, width: 10 * screenId, height: 20 * screenId, scale: 3, chromeId: `chrome.${deviceName}` })
    return new FoldableDevices({
      isMultiPanel: (udid) => multiPanel.has(udid), typeOf: () => 'type-duo', isWatched: () => watched, onPanel, onPosturesChanged,
      screens: async () => [panel(1, 'COVER', 'primary'), panel(3, 'OPEN', 'primary-1')],
      typePanels: { load: vi.fn(async () => []) },
      panelState: new PanelState({ readDisplays: async (udid) => {
        reads[udid] = (reads[udid] ?? 0) + 1
        return { result: { displays: [
          { displayId: 1, active: !open[udid], currentOrientation: 'rot0', type: { integrated: {} } },
          { displayId: 3, active: !!open[udid], currentOrientation: 'rot90', type: { integrated: {} } },
        ] } }
      } }, HOLD),
      physical: new PhysicalOrientation({ readOrientation: async () => ({ result: { deviceOrientation: 'portrait' } }) }),
      native: native(), ...deps,
    }, { pollMs: POLL, idlePollMs: IDLE, quietMs: QUIET, now: () => clock.t, ...timing })
  }
  /** Moves the timers and the injected clock together. */
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 10) { clock.t += 10; await vi.advanceTimersByTimeAsync(10) }
  }
  /** Up, its first reading in, and its viewers told, as the end of a boot does. */
  const up = async (udid: string) => {
    devices.start(udid)
    await pass(10)
    expect(await devices.postureReport(udid)).toMatchObject({ currentId: 'closed' })
    onPanel.mockClear(); onPosturesChanged.mockClear()
  }
  const readsIn = async (udid: string, ms: number) => { const from = reads[udid] ?? 0; await pass(ms); return (reads[udid] ?? 0) - from }

  beforeEach(() => {
    vi.useFakeTimers()
    clock = { t: 0 }; open = {}; reads = {}; procs = []; watched = true; stuck = false; multiPanel = new Set([A, B])
    onPanel = vi.fn(); onPosturesChanged = vi.fn()
    devices = make()
  })
  afterEach(() => {
    for (const udid of devices.withHelper()) devices.forget(udid)
    vi.useRealTimers()
  })

  it('starts one helper per device, and says which panel is lit once it has read them', async () => {
    devices.start(A)
    devices.start(A)
    expect(devices.litPanel(A)).toBeNull()
    await pass(10)
    expect(procs).toHaveLength(1)
    expect(devices.withHelper()).toEqual([A])
    expect(devices.litPanel(A)?.uuid).toBe('COVER')
    expect(onPanel).toHaveBeenCalledWith(A)
  })

  it('follows a fold made outside tapflow once it has held, and tells the viewers once', async () => {
    await up(A)
    onPosturesChanged.mockImplementation((udid) => { void devices.postureReport(udid) })
    open[A] = true
    await pass(100)
    expect(devices.changing(A)).toBe(true)
    expect(devices.litPanel(A)?.uuid).toBe('COVER')
    expect(onPosturesChanged).not.toHaveBeenCalled()
    await pass(500)
    expect(devices.litPanel(A)?.uuid).toBe('OPEN')
    expect(onPosturesChanged.mock.calls).toEqual([[A]])
  })

  it('reads a panel lit anew again as soon as it has had time to hold, not at the next poll', async () => {
    devices = make({ pollMs: 2_000, idlePollMs: 2_000 })
    await up(A)
    open[A] = true
    await pass(2_000 + HOLD - 50)
    expect(devices.litPanel(A)?.uuid).toBe('COVER')
    await pass(100)
    expect(devices.litPanel(A)?.uuid).toBe('OPEN')
    // And the one after it, whose recheck the first must not have left standing.
    open[A] = false
    await pass(2_000 + HOLD + 50)
    expect(devices.litPanel(A)?.uuid).toBe('COVER')
  })

  it('leaves the panel to a fold sent from tapflow while it is in flight, a poll already reading included', async () => {
    let turnReads = 0
    let gate: Promise<void> | undefined = undefined
    devices = make({ foldSettleMs: 1_000 }, { physical: new PhysicalOrientation({ readOrientation: async () => {
      turnReads++
      await gate
      return { result: { deviceOrientation: 'portrait' } }
    } }) })
    await up(A)
    let release!: () => void
    gate = new Promise((r) => { release = r })
    turnReads = 0
    await pass(POLL)
    expect(turnReads).toBe(1)
    stuck = true
    const report = vi.fn(async () => {})
    devices.fold(A, 'open', report)
    await pass(10)
    release()
    await pass(500)
    expect(report).not.toHaveBeenCalled()
    expect(onPanel).not.toHaveBeenCalled()
    expect(turnReads).toBe(1)
    await pass(1_000)
    expect(report).toHaveBeenCalledTimes(1)
    expect(turnReads).toBeGreaterThan(1)
  })

  it('follows nothing while no session has the device up', async () => {
    await up(A)
    watched = false
    expect(await readsIn(A, 300)).toBe(0)
    watched = true
    expect(await readsIn(A, IDLE)).toBeGreaterThan(0)
  })

  it('reads slowly once quiet, and fast again after a fold or a turn sent from tapflow', async () => {
    await up(A)
    for (const move of [() => devices.setPosture(A, 'open'), () => devices.turnHeld(A, undefined, 'portrait')]) {
      await pass(QUIET + 100)
      expect(await readsIn(A, 800)).toBeLessThanOrEqual(1)
      const moved = move()
      await pass(20)
      await moved
      expect(await readsIn(A, 300)).toBeGreaterThan(3)
    }
  })

  it('takes one viewer\'s fold at a time, reports after each, landed or not, and takes the next after it', async () => {
    await up(A)
    const report = vi.fn(async () => {})
    devices.fold(A, 'open', report)
    devices.fold(A, 'closed', report)
    devices.fold(B, 'open', report) // another device, with no helper: refused, and reported all the same
    await pass(50)
    expect(report).toHaveBeenCalledTimes(2)
    expect(devices.litPanel(A)?.uuid).toBe('OPEN')
    devices.fold(A, 'closed', report)
    await pass(50)
    expect(report).toHaveBeenCalledTimes(3)
    expect(devices.litPanel(A)?.uuid).toBe('COVER')
  })

  it('offers no posture for a device that is not multi-panel, or whose helper is not up', async () => {
    expect(await devices.postureReport(A)).toEqual({ postures: [], currentId: null })
    await up(A)
    expect((await devices.listPostures(A)).map((p) => p.id)).toEqual(['closed', 'open'])
    // Every connect builds the list anew: it is asked, not remembered.
    multiPanel = new Set([B])
    expect(await devices.listPostures(A)).toEqual([])
  })

  describe('forget', () => {
    it('ends the helper and every timer of that device, and leaves the other\'s', async () => {
      await up(A)
      const alone = vi.getTimerCount()
      await up(B)
      open[B] = true
      await pass(POLL) // a recheck of B's new panel is waiting too
      expect(devices.changing(B)).toBe(true)
      expect(vi.getTimerCount()).toBeGreaterThan(alone + 1)
      devices.forget(B)
      expect(procs[1]!.stdin.end).toHaveBeenCalled()
      await pass(0)
      const helperStop = vi.getTimerCount() // the ended helper's own kill deadline may still run
      expect(devices.withHelper()).toEqual([A])
      expect(devices.litPanel(B)).toBeNull()
      expect(devices.changing(B)).toBe(false)
      expect(await readsIn(B, 2_000)).toBe(0)
      expect(helperStop).toBeLessThanOrEqual(alone + 1)
      expect(vi.getTimerCount()).toBe(alone)
      expect(procs[0]!.stdin.end).not.toHaveBeenCalled()
      expect(await readsIn(A, IDLE * 2)).toBeGreaterThan(0)
    })

    it('leaves nothing for the next start: it polls fast, rechecks a new panel, and tells of a posture told before', async () => {
      devices = make({ pollMs: 100, idlePollMs: 5_000 })
      await up(A)
      await pass(QUIET + 200) // quiet: slow
      devices.setPosture(A, 'open').catch(() => {})
      await pass(200)
      open[A] = false
      await pass(150) // a recheck is waiting
      expect(devices.changing(A)).toBe(true)
      devices.forget(A)
      await pass(1_000)

      devices.start(A)
      await pass(10)
      expect(procs).toHaveLength(2)
      onPosturesChanged.mockClear()
      expect(await readsIn(A, 350)).toBeGreaterThan(2)
      // Nobody has been told since the restart.
      expect(onPosturesChanged).toHaveBeenCalledWith(A)
      await devices.postureReport(A)
      open[A] = true
      await pass(100 + HOLD + 50)
      expect(devices.litPanel(A)?.uuid).toBe('OPEN')
    })

    it('holds when it comes in the middle of a poll', async () => {
      devices = make({}, { isWatched: (udid) => { devices.forget(udid); return false } })
      devices.start(A)
      await pass(POLL + 10)
      expect(devices.withHelper()).toEqual([])
      await pass(3_000) // past the ended helper's kill deadline
      expect(vi.getTimerCount()).toBe(0)
    })

    it('drops the panels, so a device started again names no display until they are read', async () => {
      let answer: (() => void) | undefined
      let hold = false
      const screens = devices['deps'].screens
      devices = make({}, { screens: async (udid) => { if (hold) await new Promise<void>((r) => { answer = r }); return screens(udid) } })
      await up(A)
      devices.forget(A)
      hold = true
      devices.start(A)
      await pass(50)
      expect(devices.litPanel(A)).toBeNull()
      answer!()
      await pass(50)
      expect(devices.litPanel(A)?.uuid).toBe('COVER')
    })
  })
})
