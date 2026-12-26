import type { CaptureLanded, CaptureMissed, CaptureTouched } from '@tapflowio/protocol'
import { describe, expect, it, vi } from 'vitest'
import { TouchWatch } from '../TouchWatch.js'

const APP = 'dev.tapflow.sample.compose'
const MS = 1_000_000
/** The device's clock runs this far ahead of the host's (ns). */
const OFFSET = 5_000_000 * MS

const HEADER = 'Flags,FrameTimelineVsyncId,IntendedVsync,Vsync,FrameCompleted'
const framestats = (pid: number, completedHostMs: number[]) =>
  `** Graphics info for pid ${pid} [${APP}] **\n\n---PROFILEDATA---\n${HEADER}\n`
  + completedHostMs.map((t) => `0,0,${t * MS + OFFSET - 20 * MS},0,${t * MS + OFFSET}`).join('\n') + '\n---PROFILEDATA---\n'

interface Answer { pkg?: string; type?: number; branch?: unknown[]; readAfterMs?: number; none?: boolean; noWindow?: boolean; delayMs?: number }

/**
 * A watch on a fake clock: `hit` answers as the jar would, its branch read `readAfterMs` after the request (on the
 * device's clock); `sleep` moves the clock. `frames` is what the app drew, in host ms.
 */
function rig(opts: { answers?: Answer[]; frames?: number[] | (() => number[]); pid?: () => number; pkg?: string | undefined; pkgNow?: () => string | undefined; home?: string | null; gate?: Promise<void>; sleep?: (advance: (ms: number) => void) => (ms: number) => Promise<void> } = {}) {
  let now = 1_000
  const sent: CaptureTouched[] = []
  /** Landings (#1214), and the order both kinds were sent in. */
  const landed: CaptureLanded[] = []
  const missed: CaptureMissed[] = []
  const order: string[] = []
  const holds: boolean[] = []
  const answers = [...(opts.answers ?? [])]
  const deps = {
    now: () => now,
    sleep: opts.sleep ? opts.sleep((ms) => { now += ms }) : async (ms: number) => { now += ms },
    hit: vi.fn(async () => {
      const a = answers.shift() ?? {}
      if (a.none) return null
      // `delayMs`: the request took that long to reach the device, so its clock sample is that much larger.
      const rx = now * MS + OFFSET + (a.delayMs ?? 0) * MS
      return {
        writtenAt: now,
        answer: JSON.stringify({
          rx, done: rx + (a.readAfterMs ?? 14) * MS, w: 1000, h: 2000, ...(a.noWindow ? {} : { type: a.type ?? 1 }), pkg: a.pkg ?? APP, under: APP,
          branch: a.branch ?? [{ c: 'android.widget.Button', id: 'form.submit', t: 'Submit', k: 1, b: [100, 200, 300, 400] }],
        }),
      }
    }),
    framestats: vi.fn(async () => { await opts.gate; return framestats(opts.pid?.() ?? 4495, typeof opts.frames === 'function' ? opts.frames() : opts.frames ?? []) }),
    ping: vi.fn(async () => {}),
    hold: vi.fn(async (_serial: string, on: boolean) => { holds.push(on) }),
    send: (m: CaptureTouched) => { sent.push(m); order.push('touched') },
    missed: (m: CaptureMissed) => { missed.push(m) },
    ...('home' in opts ? { landings: { send: (m: CaptureLanded) => { landed.push(m); order.push('landed') }, home: async () => opts.home ?? null } } : {}),
  }
  const pkg = 'pkg' in opts ? opts.pkg : APP
  const watch = new TouchWatch(deps, 'emulator-5554', opts.pkgNow ?? (() => pkg))
  const tap = (x: number, y: number, holdMs = 100, id = `rq-${sent.length}-${now}`) => {
    watch.down(x, y, { x, y })
    now += holdMs
    watch.up('s1', id)
    return id
  }
  const advance = (ms: number) => { now += ms }
  return { watch, sent, missed, landed, order, holds, deps, tap, advance, clock: () => now }
}

describe('TouchWatch', () => {
  it('holds the connection while it lives and lets go when stopped', () => {
    const { watch, holds } = rig()
    watch.stop()
    expect(holds).toEqual([true, false])
  })

  it('reports a tap on the app: what it hit, its count and seq, and that the app drew after it', async () => {
    const { watch, sent, tap, clock } = rig({ frames: [1_200, 1_250, 1_300] })
    tap(0.2, 0.15)
    await watch.settled()
    expect(sent).toEqual([{
      type: 'capture:touched', sessionId: 's1', requestId: expect.any(String),
      observation: {
        point: { x: 0.2, y: 0.15 }, moving: false, tapCount: 1, seq: 1, acted: true,
        element: { identifier: 'form.submit', label: 'Submit', traits: 1, frame: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 } },
        button: { identifier: 'form.submit', label: 'Submit', traits: 1, frame: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 } },
      },
    }])
    // Read once the app had its 0.8 s after the lift.
    expect(clock()).toBeGreaterThanOrEqual(1_000 + 100 + 800)
  })

  // L6a E2E: a machine's tap is down and up back to back, so its hit always came after the up and was dropped. Its up
  // now waits for the hit (`heldUp`), and the report judges by when the up was let go.
  it('reports and lands a machine\'s instant tap whose up was held for its hit, which the same tap unheld never was', async () => {
    // As on a device: the hit answers ~20 ms after the down, and a wait (the bound, the frames') ends after that.
    const later = (advance: (ms: number) => void) => (ms: number) => new Promise<void>((r) => setTimeout(() => { advance(ms); r() }, 0))
    const run = async (hold: boolean) => {
      const w = rig({ frames: [1_200, 1_250, 1_300], sleep: later, home: 'com.google.android.apps.nexuslauncher' })
      const answer = w.deps.hit.getMockImplementation()!
      w.deps.hit.mockImplementationOnce(async (...a: Parameters<typeof answer>) => { const r = await answer(...a); w.advance(20); return r })
      w.watch.down(0.2, 0.15, { x: 0.2, y: 0.15 })
      w.advance(1)
      const held = hold ? w.watch.heldUp() : undefined
      if (hold) expect(held).toBeDefined()
      w.watch.up('s1', 'rq', held)
      await w.watch.settled()
      await vi.waitFor(() => expect(w.landed.length + (hold ? 0 : 1)).toBeGreaterThan(0))
      return w
    }
    const held = await run(true)
    expect(held.sent).toHaveLength(1)
    expect(held.sent[0]!.observation.element).toMatchObject({ identifier: 'form.submit' })
    expect(held.landed).toEqual([expect.objectContaining({ requestId: 'rq', landed: { on: 'app' } })])
    // The same tap without the hold: its hit came after the up, so nothing.
    const plain = await run(false)
    expect(plain.sent).toEqual([])
    expect(plain.landed).toEqual([])
  })

  // CodeRabbit on #1256: a down queued behind a held up must be asked about once it has gone, not when it was queued,
  // or its hit reads the screen before that up.
  it('asks what a queued down hit only once the down has gone', async () => {
    const { watch, deps } = rig()
    let go!: () => void
    watch.down(0.2, 0.15, { x: 0.2, y: 0.15 }, new Promise<void>((r) => { go = r }))
    await new Promise((r) => setTimeout(r, 0))
    expect(deps.hit).not.toHaveBeenCalled()
    go()
    await vi.waitFor(() => expect(deps.hit).toHaveBeenCalledTimes(1))
  })

  // The bound opens the gate; a hit that answers after it read a screen the up may already have changed.
  it('drops a held tap whose hit answered only after the bound let its up go', async () => {
    const later = (advance: (ms: number) => void) => (ms: number) => new Promise<void>((r) => setTimeout(() => { advance(ms); r() }, 0))
    const w = rig({ frames: [1_200, 1_250, 1_300], sleep: later, home: 'com.google.android.apps.nexuslauncher' })
    const answer = w.deps.hit.getMockImplementation()!
    let answerNow!: () => void
    w.deps.hit.mockImplementationOnce((...a: Parameters<typeof answer>) => new Promise((r) => { answerNow = () => r(answer(...a)) }))
    w.watch.down(0.2, 0.15, { x: 0.2, y: 0.15 })
    w.advance(1)
    const held = w.watch.heldUp()
    w.watch.up('s1', 'rq-late', held)
    await held
    // The hit's read began 270 ms after the down, past the bound the up went at.
    w.advance(20)
    answerNow()
    await w.watch.settled()
    expect(w.sent).toEqual([])
    expect(w.landed).toEqual([])
  })

  it('holds no up for a gesture that moved, or past the bound, and lets a hit that never answers go at the bound', async () => {
    const { watch, advance, deps } = rig()
    watch.down(0.2, 0.15, { x: 0.2, y: 0.15 })
    watch.move(0.2, 0.4)
    expect(watch.heldUp()).toBeUndefined()
    watch.up('s1', 'rq-swipe')
    watch.down(0.2, 0.15, { x: 0.2, y: 0.15 })
    advance(260)
    expect(watch.heldUp()).toBeUndefined()
    watch.up('s1', 'rq-late')
    deps.hit.mockImplementationOnce(() => new Promise(() => {}))
    watch.down(0.5, 0.5, { x: 0.5, y: 0.5 })
    await expect(watch.heldUp()).resolves.toBeUndefined()
  })

  it('reports nothing for a hit read after the up: the screen may already be the one the tap made', async () => {
    const { watch, sent, tap } = rig({ answers: [{ readAfterMs: 120 }] })
    tap(0.2, 0.15, 100)
    await watch.settled()
    expect(sent).toEqual([])
  })

  it('takes a hit read during a long press, until a long press could fire', async () => {
    const { watch, sent, tap } = rig({ answers: [{ readAfterMs: 300 }, { readAfterMs: 450 }] })
    tap(0.2, 0.15, 600)
    tap(0.6, 0.6, 600)
    await watch.settled()
    expect(sent).toHaveLength(1)
  })

  it('reports nothing for another app, no answer, or no app under test', async () => {
    const a = rig({ answers: [{ pkg: 'com.google.android.apps.nexuslauncher' }, { none: true }] })
    a.tap(0.5, 0.5)
    a.tap(0.5, 0.5)
    await a.watch.settled()
    expect(a.sent).toEqual([])
    const b = rig({ pkg: undefined })
    b.tap(0.5, 0.5)
    await b.watch.settled()
    expect(b.sent).toEqual([])
  })

  it('counts a quick repeat at one spot as iOS does, and not a tap elsewhere or later', async () => {
    const { watch, sent, tap, advance } = rig()
    tap(0.5, 0.5, 60)
    advance(150)
    tap(0.52, 0.5, 60)
    advance(150)
    tap(0.9, 0.9, 60)
    advance(500)
    tap(0.9, 0.9, 60)
    await watch.settled()
    expect(sent.map((m) => m.observation.tapCount)).toEqual([1, 2, 1, 1])
  })

  it('numbers touches in the app\'s process, from 1 again in a new one', async () => {
    let pid = 100
    // Each process drew before the downs: it was there for them.
    const { watch, sent, tap, advance } = rig({ pid: () => pid, frames: [500] })
    tap(0.5, 0.5)
    advance(1_000)
    tap(0.5, 0.5)
    await watch.settled()
    pid = 200
    advance(1_000)
    tap(0.5, 0.5)
    await watch.settled()
    expect(sent.map((m) => m.observation.seq)).toEqual([1, 2, 1])
  })

  it('a swipe gets no count and no verdict, and the tap after it on a gliding list reads moving', async () => {
    const glide = Array.from({ length: 30 }, (_, i) => 1_200 + i * 16)
    const { watch, sent, advance } = rig({ answers: [{}, { branch: [{ c: 'android.widget.TextView', t: 'Row 8', b: [0, 0, 10, 10] }, { c: 'androidx.recyclerview.widget.RecyclerView', k: 16, b: [0, 0, 10, 10] }] }], frames: glide })
    watch.down(0.5, 0.8, { x: 0.5, y: 0.8 })
    advance(50)
    watch.move(0.5, 0.5)
    advance(50)
    watch.up('s1', 'swipe')
    advance(500)
    watch.down(0.5, 0.5, { x: 0.5, y: 0.5 })
    advance(80)
    watch.up('s1', 'tap')
    await watch.settled()
    expect(sent[0]!.observation).not.toHaveProperty('tapCount')
    expect(sent[0]!.observation).not.toHaveProperty('acted')
    expect(sent[1]!.observation).toMatchObject({ moving: true, element: { label: 'Row 8' } })
    expect(sent[1]!.observation).not.toHaveProperty('acted')
  })

  // Review of P4: a slow drag (a pull to refresh) leaves a spinner drawing every vsync, not a list gliding.
  it('reads a tap after a slow drag as not moving', async () => {
    // Drawing right up to the tap and stopping there, as a gliding list would: only the slow release tells them apart.
    const drawing = Array.from({ length: 94 }, (_, i) => 1_000 + i * 16)
    const scrolling = [{ c: 'android.widget.TextView', t: 'Row 8', b: [0, 0, 10, 10] }, { c: 'androidx.recyclerview.widget.RecyclerView', k: 16, b: [0, 0, 10, 10] }]
    const { watch, sent, advance } = rig({ answers: [{}, { branch: scrolling }], frames: drawing })
    watch.down(0.5, 0.3, { x: 0.5, y: 0.3 })
    // Slower at the lift than Android flings (50 dp/s, 0.12 of the screen a second): 0.08 over its last moves.
    for (let i = 1; i <= 10; i++) { advance(100); watch.move(0.5, i < 10 ? 0.3 + i * 0.02 : 0.496) }
    advance(100)
    watch.up('s1', 'pull')
    advance(400)
    watch.down(0.5, 0.5, { x: 0.5, y: 0.5 })
    advance(80)
    watch.up('s1', 'tap')
    await watch.settled()
    expect(sent[1]!.observation).toMatchObject({ moving: false, element: { label: 'Row 8' } })
  })

  // Review of P4: iOS counts every touch-down; a first tap in the app that went unreported must not leave the second
  // reading as the first, which says it opened the app.
  it('leaves seq out for the rest of a process once a touch in it may have gone uncounted', async () => {
    let pid = 100
    const { watch, sent, tap, advance } = rig({ pid: () => pid, answers: [{}, { readAfterMs: 500 }, {}, {}], frames: [500] })
    tap(0.5, 0.5)
    advance(1_000)
    tap(0.5, 0.5)
    advance(1_000)
    tap(0.5, 0.5)
    await watch.settled()
    pid = 200
    advance(1_000)
    tap(0.5, 0.5)
    await watch.settled()
    expect(sent.map((m) => m.observation.seq)).toEqual([1, undefined, 1])
  })

  it('leaves seq out in a new process when the touch before it went unreported', async () => {
    const { watch, sent, tap, advance } = rig({ pid: () => 300, answers: [{ readAfterMs: 500 }, {}] })
    tap(0.5, 0.5)
    advance(1_000)
    tap(0.5, 0.5)
    await watch.settled()
    expect(sent).toHaveLength(1)
    expect(sent[0]!.observation).not.toHaveProperty('seq')
  })

  // Review of P4: the frames take up to 3 s to read, and a reboot in that time stops the watch.
  it('sends nothing for a touch whose frames came back after the watch stopped', async () => {
    const { watch, sent, tap, deps } = rig()
    deps.framestats.mockImplementation(async () => { watch.stop(); return '' })
    tap(0.5, 0.5)
    await watch.settled()
    expect(sent).toEqual([])
  })

  // CodeRabbit on #1187: a report waits behind the one before it, and a launch in that time is not the touch's app.
  it('judges a touch by the app it went down in, not one launched while its report waited', async () => {
    let pkgNow: string = APP
    const { watch, sent, deps, advance } = rig({ pkgNow: () => pkgNow })
    watch.down(0.5, 0.5, { x: 0.5, y: 0.5 })
    pkgNow = 'com.other.app'
    advance(100)
    watch.up('s1', 'rq')
    await watch.settled()
    expect(sent).toHaveLength(1)
    expect(deps.framestats).toHaveBeenCalledWith('emulator-5554', APP)
  })

  // CodeRabbit on #1187: the app saw a cancelled gesture's down, which iOS counts.
  it('leaves seq out after a cancelled gesture, as one the app saw and nobody reported', async () => {
    const { watch, sent, tap, advance } = rig()
    tap(0.5, 0.5)
    advance(1_000)
    watch.down(0.5, 0.5, { x: 0.5, y: 0.5 })
    watch.cancel()
    advance(1_000)
    tap(0.5, 0.5)
    await watch.settled()
    expect(sent.map((m) => m.observation.seq)).toEqual([1, undefined])
  })

  // CodeRabbit on #1187: the app restarted between the down and the frames read.
  it('gives no count and no verdict to a touch whose frames belong to a process started after it', async () => {
    let pid = 100
    let drawn: number[] = [900]
    const { watch, sent, tap, advance, clock } = rig({ pid: () => pid, frames: () => drawn })
    tap(0.5, 0.5)
    await watch.settled()
    advance(1_000)
    pid = 200
    // Drawn only after the down, as the new process's first frames: read as this tap's, they would say it acted.
    drawn = [clock() + 50, clock() + 70, clock() + 90]
    const at = tap(0.5, 0.5)
    await watch.settled()
    expect(at).toBeDefined()
    expect(sent[1]!.observation).not.toHaveProperty('seq')
    expect(sent[1]!.observation).not.toHaveProperty('acted')
    // The new process's own first touch is still its first.
    // Drawn before its next down: the process was there for it.
    advance(1_000)
    drawn = [clock() - 300]
    tap(0.5, 0.5)
    await watch.settled()
    expect(sent[2]!.observation.seq).toBe(1)
  })

  // Review of #1187: a new process that has drawn nothing has not shown the screen this touch was on.
  it('counts no touch for a new process that has drawn nothing yet', async () => {
    let pid = 100
    let drawn: number[] = [500]
    const { watch, sent, tap, advance } = rig({ pid: () => pid, frames: () => drawn })
    tap(0.5, 0.5)
    await watch.settled()
    pid = 200
    drawn = []
    advance(1_000)
    tap(0.5, 0.5)
    await watch.settled()
    drawn = [500]
    advance(1_000)
    tap(0.5, 0.5)
    await watch.settled()
    expect(sent.map((m) => m.observation.seq)).toEqual([1, undefined, 1])
  })

  // Review of #1187: a full ring's oldest frame is not the process's first, so a new pid there cannot be placed.
  it('loses the count when a new process\'s ring is too full to say whether it was there for the touch', async () => {
    let pid = 100
    let drawn: number[] = [500]
    const { watch, sent, tap, advance, clock } = rig({ pid: () => pid, frames: () => drawn })
    tap(0.5, 0.5)
    await watch.settled()
    pid = 200
    advance(1_000)
    drawn = Array.from({ length: 120 }, (_, i) => clock() + 20 + i * 8)
    tap(0.5, 0.5)
    await watch.settled()
    advance(1_000)
    tap(0.5, 0.5)
    await watch.settled()
    expect(sent.map((m) => m.observation.seq)).toEqual([1, undefined, undefined])
  })

  // Review of #1187: a gesture cancelled on the launcher is no touch the app saw.
  it('keeps the count across a gesture cancelled outside the app', async () => {
    const { watch, sent, tap, advance } = rig({ answers: [{}, { pkg: 'com.google.android.apps.nexuslauncher' }, {}], frames: [500] })
    tap(0.5, 0.5)
    advance(1_000)
    watch.down(0.5, 0.5, { x: 0.5, y: 0.5 })
    watch.cancel()
    advance(1_000)
    tap(0.5, 0.5)
    await watch.settled()
    expect(sent.map((m) => m.observation.seq)).toEqual([1, 2])
  })

  it('reports nothing for a cancelled gesture, or once stopped', async () => {
    const { watch, sent, tap } = rig()
    watch.down(0.5, 0.5, { x: 0.5, y: 0.5 })
    watch.cancel()
    watch.up('s1', 'after-cancel')
    tap(0.5, 0.5)
    watch.stop()
    await watch.settled()
    expect(sent).toEqual([])
  })
})

describe('TouchWatch, a tap whose hit was not read in time', () => {
  it.each([
    ['read after the up', { readAfterMs: 120 }],
    ['never answered', { none: true }],
    ['answered with no window to judge by', { noWindow: true }],
  ] as Array<[string, Answer]>)('says so once when the hit was %s, and reports nothing', async (_why, answer) => {
    const { watch, sent, missed, tap } = rig({ answers: [answer] })
    tap(0.2, 0.15, 100, 'rq-1')
    await watch.settled()
    expect(sent).toEqual([])
    expect(missed).toEqual([{ type: 'capture:missed', sessionId: 's1', requestId: 'rq-1' }])
  })

  it('says nothing for a tap it reported, one outside the app, or one with no app under test', async () => {
    const { watch, sent, missed, tap } = rig({ frames: [1_200], answers: [{}, { pkg: 'com.google.android.apps.nexuslauncher', type: 1 }] })
    tap(0.2, 0.15)
    tap(0.6, 0.6)
    await watch.settled()
    expect(sent).toHaveLength(1)
    expect(missed).toEqual([])
    const none = rig({ pkg: undefined, answers: [{ readAfterMs: 120 }] })
    none.tap(0.2, 0.15)
    await none.watch.settled()
    expect(none.missed).toEqual([])
  })

  it('says nothing for a swipe, a cancelled touch, or one still waiting when the watch stops', async () => {
    const swipe = rig({ answers: [{ readAfterMs: 900 }] })
    swipe.watch.down(0.5, 0.8, { x: 0.5, y: 0.8 })
    swipe.advance(100)
    swipe.watch.move(0.5, 0.3)
    swipe.watch.up('s1', 'rq-swipe')
    await swipe.watch.settled()
    expect(swipe.missed).toEqual([])
    const cancelled = rig({ answers: [{ none: true }] })
    cancelled.watch.down(0.5, 0.8, { x: 0.5, y: 0.8 })
    cancelled.watch.cancel()
    await cancelled.watch.settled()
    expect(cancelled.missed).toEqual([])
    const stopped = rig({ answers: [{ none: true }] })
    stopped.tap(0.2, 0.15)
    stopped.watch.stop()
    await stopped.watch.settled()
    expect(stopped.missed).toEqual([])
  })
})

// #1214: where each touch went down, for a relay that takes it — the app's touches and everyone else's.
describe('TouchWatch landings', () => {
  const HOME = 'com.google.android.apps.nexuslauncher'
  const flush = () => new Promise((r) => setTimeout(r, 0))

  it('says a touch on the app landed on the app, before the report waits out the app\'s answer', async () => {
    const { watch, landed, order, tap } = rig({ home: HOME, frames: [1_200, 1_250] })
    const id = tap(0.2, 0.15)
    await watch.settled()
    expect(landed).toEqual([{ type: 'capture:landed', sessionId: 's1', requestId: id, landed: { on: 'app' } }])
    expect(order).toEqual(['landed', 'touched'])
  })

  it('places the launcher, another app, a permission prompt and the status bar, which get no report', async () => {
    const { watch, sent, landed, tap } = rig({
      home: HOME,
      answers: [{ pkg: HOME }, { pkg: 'com.google.android.googlequicksearchbox' }, { pkg: 'com.google.android.permissioncontroller' }, { pkg: 'com.android.systemui', type: 3 }],
    })
    for (let i = 0; i < 4; i++) { tap(0.5, 0.5); await flush() }
    await watch.settled()
    expect(landed.map((m) => m.landed)).toEqual([
      { on: 'home', id: HOME },
      { on: 'other', id: 'com.google.android.googlequicksearchbox' },
      { on: 'alert', id: 'com.google.android.permissioncontroller' },
      { on: 'system', id: 'com.android.systemui' },
    ])
    expect(sent).toEqual([])
  })

  // The report's rule: a hit read after the up may be of the screen the touch made — the icon's tap read as the app.
  it('places nothing from a hit read after the up, and places the same touch read in time', async () => {
    const late = rig({ home: HOME, answers: [{ readAfterMs: 120, pkg: HOME }] })
    late.tap(0.2, 0.15, 100)
    await late.watch.settled()
    expect(late.landed).toEqual([])
    const inTime = rig({ home: HOME, answers: [{ readAfterMs: 14, pkg: HOME }] })
    inTime.tap(0.2, 0.15, 100)
    await inTime.watch.settled()
    expect(inTime.landed.map((m) => m.landed)).toEqual([{ on: 'home', id: HOME }])
  })

  it('places nothing when the launcher or the app under test is not known', async () => {
    const noHome = rig({ home: null, answers: [{ pkg: HOME }] })
    noHome.tap(0.2, 0.15)
    await noHome.watch.settled()
    expect(noHome.landed).toEqual([])
    const noApp = rig({ home: HOME, pkg: undefined, answers: [{ pkg: HOME }] })
    noApp.tap(0.2, 0.15)
    await noApp.watch.settled()
    expect(noApp.landed).toEqual([])
  })

  // CodeRabbit on #1232: a landing is judged by the clock its report uses. The report before it was still waiting for
  // frames when a faster sample came in; judged without that sample, the third tap's late hit would have been placed.
  it('places nothing from a hit its report drops as late, though earlier reports are still waiting', async () => {
    let open!: () => void
    const gate = new Promise<void>((r) => { open = r })
    const { watch, landed, sent, tap } = rig({
      home: HOME, gate,
      answers: [{ delayMs: 60 }, { delayMs: 0 }, { delayMs: 60, readAfterMs: 50, pkg: HOME }],
    })
    tap(0.2, 0.15); await flush()
    tap(0.4, 0.15); await flush()
    tap(0.6, 0.15, 100); await flush()
    open()
    await watch.settled()
    expect(landed.map((m) => m.landed)).toEqual([{ on: 'app' }, { on: 'app' }])
    expect(sent).toHaveLength(2)
  })

  it('sends none to a relay that does not take them', async () => {
    const { watch, sent, landed, tap } = rig({ frames: [1_200, 1_250] })
    tap(0.2, 0.15)
    await watch.settled()
    expect(landed).toEqual([])
    // The same touch is reported: the watch ran, it only had nowhere to send a landing.
    expect(sent).toHaveLength(1)
  })
})
