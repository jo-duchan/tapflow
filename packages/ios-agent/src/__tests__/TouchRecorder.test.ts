import { describe, expect, it } from 'vitest'
import type { AppTouchReport } from '../AppObserver'
import type { DispatchLog } from '../DispatchLog'
import { TouchRecorder } from '../TouchRecorder'

// When a device is watched, and what is stopped with a watch. `IOSAgent.test.ts` holds the pairing itself, driven by the
// relay's messages.

function setup({ landings = true, failing = false } = {}) {
  const calls: string[] = []
  const sent: Array<Record<string, unknown>> = []
  let logs = 0
  let onDisk: AppTouchReport[] = []
  let duringWrite = () => {}
  const observed = async (call: string) => { calls.push(call); duringWrite(); if (failing) throw new Error('no disk') }
  const recorder = new TouchRecorder({
    app: { current: () => 'com.app' },
    appObserver: {
      isAway: async () => false,
      watchTouches: (udid, on) => observed(`reports ${on ? 'on' : 'off'} ${udid}`),
      stopTouches: (udid) => observed(`sweep ${udid}`),
      takeTouches: async () => onDisk.splice(0),
    },
    dispatchLog: (udid) => {
      const name = `${udid}#${++logs}`
      return { start: async () => { calls.push(`log ${name}`) }, stop: () => { calls.push(`end ${name}`) }, lines: () => [], attached: false } as unknown as DispatchLog
    },
    relayTakesLandings: () => landings,
    clock: Date.now,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    send: (m) => { sent.push(m as unknown as Record<string, unknown>) },
  })
  const taken = () => calls.splice(0)
  const watch = (udid: string, on = true, keep = false, isStale = () => false) => recorder.watch(udid, on, isStale, keep)
  return { recorder, sent, taken, watch, report: (r: AppTouchReport) => { onDisk = [r] }, onWrite: (f: () => void) => { duringWrite = f } }
}

describe('TouchRecorder', () => {
  it('starts a new watch at a boot, ending the one before, and keeps the one on when armed again', async () => {
    const s = setup()
    expect(await s.watch('a')).toBe(true)
    expect(s.taken()).toEqual(['log a#1', 'reports on a'])
    s.recorder.noteDown('a', 0.1, 0.2, 5)
    await s.watch('a', true, true)
    expect(s.taken()).toEqual(['reports on a'])
    expect(s.recorder.lastGesture('a')).toEqual({ x: 0.1, y: 0.2, down: 5 })
    await s.watch('a')
    expect(s.taken()).toEqual(['end a#1', 'log a#2', 'reports on a'])
    expect(s.recorder.lastGesture('a')).toBeUndefined()
  })

  it('ends the watch when turned off, and turns the reports off for a device not watched too', async () => {
    const s = setup()
    await s.watch('a')
    s.taken()
    expect(await s.watch('a', false)).toBe(true)
    expect(await s.watch('b', false)).toBe(true)
    expect(s.taken()).toEqual(['end a#1', 'reports off a', 'reports off b'])
    s.recorder.noteDown('a', 0, 0, 1)
    expect(s.recorder.lastGesture('a')).toBeUndefined()
  })

  it('reads no dispatch log for a relay that does not take landings', async () => {
    const s = setup({ landings: false })
    await s.watch('a')
    expect(s.taken()).toEqual(['reports on a'])
  })

  it('undoes a watch a teardown overtook, and leaves one a newer boot set', async () => {
    const s = setup()
    expect(await s.watch('a', true, false, () => true)).toBe(false)
    expect(s.taken()).toEqual(['log a#1', 'reports on a', 'end a#1', 'sweep a'])
    let newer: Promise<boolean> | undefined
    s.onWrite(() => { if (!newer) { newer = Promise.resolve(true); newer = s.watch('a') } })
    expect(await s.watch('a', true, false, () => true)).toBe(false)
    expect(await newer).toBe(true)
    expect(s.taken()).toEqual(['log a#2', 'reports on a', 'end a#2', 'log a#3', 'reports on a'])
    s.recorder.noteDown('a', 0, 0, 1)
    expect(s.recorder.lastGesture('a')).toBeDefined()
  })

  it('stops only what is watched, except where asked to sweep', async () => {
    const s = setup()
    await s.watch('a'); await s.watch('b'); await s.watch('c')
    s.taken()
    s.recorder.stop('nobody')
    expect(s.taken()).toEqual([])
    s.recorder.stopAndSweep('nobody')
    expect(s.taken()).toEqual(['sweep nobody'])
    s.recorder.stopAndSweep('a')
    expect(s.taken()).toEqual(['end a#1', 'sweep a'])
    s.recorder.stopAll()
    expect(s.taken()).toEqual(['end b#2', 'sweep b', 'end c#3', 'sweep c'])
    s.recorder.stopAll()
    expect(s.taken()).toEqual([])
  })

  it('carries on when the observer cannot be written', async () => {
    const s = setup({ failing: true })
    expect(await s.watch('a')).toBe(true)
    s.recorder.stop('a')
    expect(await s.watch('a', true, false, () => true)).toBe(false)
  })

  it('sends what a gesture hit under its own session and request, and marks it paired', async () => {
    const s = setup()
    await s.watch('a')
    const down = Date.now()
    s.recorder.noteDown('a', 0.4, 0.5, down)
    const gesture = s.recorder.lastGesture('a')!
    s.report({ seq: 7, at: down + 1, down, bundle: 'com.app', observation: { point: { x: 0.4, y: 0.5 }, moving: false } } as AppTouchReport)
    s.recorder.record('s1', 'a', 'r1', gesture)
    await new Promise((r) => setTimeout(r, 0))
    s.recorder.stop('a')
    expect(s.sent).toEqual([{ type: 'capture:touched', sessionId: 's1', requestId: 'r1', observation: { point: { x: 0.4, y: 0.5 }, moving: false, seq: 7 } }])
    expect(gesture.paired).toBe(true)
  })
})
