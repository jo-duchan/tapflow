import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { CapturedStep, RawStep, ScreenCells } from '@tapflowio/flow-runner/browser'
import type { ScreenDivergence } from '@/lib/flowCapture/runner'
import type { Carried } from '@/lib/flowCapture/remembered'

// Flow Capture's replay (#1125): the order the device is put back in before the first step, and the pause on
// recording that every step is held to. The engine's own matching is flow-runner's and tested there; here it only
// has to be called, so it is stubbed to say what it was called with.
/** A grid with one cell, differing: what a stub divergence was measured on. */
const NO_CELLS: ScreenCells = { share: 1, cells: new Uint8Array([1]), gridWidth: 1, gridHeight: 1 }
const log: string[] = []
// What the screen reads as before each step: one test puts a field on it.
const screen: { elements: unknown[]; interfaceTurn?: number; aspect?: number; missing?: number } = { elements: [] }
// One test has the device refuse what is replayed.
const replay = { refuse: false }
// What each step was matched with: one test reads the device's reach answers off it.
const matchedWith: unknown[] = []
// The steps as they were sent to the device: one suite reads the points a turn carried.
const sent: RawStep[] = []
// Settle reads and replays in the order they happened: one test needs reads it does not log above.
const seq: string[] = []
// The options the engine was last run with, the flows it was given, and what it answers next (else a pass).
const ran: { options?: { observeEffects?: boolean }; flows: Array<{ steps: unknown[] }>; answers: Array<{ status: string; failureKind?: string; failureMessage?: string }>; beforeRun?: () => void; probe?: Record<string, string>; drive?: (d: Record<string, (...a: unknown[]) => Promise<unknown>>) => Promise<void> } = { flows: [], answers: [] }
vi.mock('@tapflowio/flow-runner/browser', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tapflowio/flow-runner/browser')>()),
  rangeStartOrientation: () => 'landscape',
  waitForStableScreen: async () => {
    seq.push('settle')
    if (screen.missing) { screen.missing--; return undefined }
    return { elements: screen.elements, ...(screen.interfaceTurn !== undefined ? { interfaceTurn: screen.interfaceTurn } : {}), ...(screen.aspect !== undefined ? { aspect: screen.aspect } : {}) }
  },
  replayStep: async (_c: unknown, _s: string, raw: RawStep) => {
    if (replay.refuse) throw new Error('channel-unavailable')
    log.push(`replay ${raw.kind}`)
    seq.push(`replay ${raw.kind}`)
    sent.push(raw)
  },
  matchStep: (raw: RawStep, ctx: unknown) => { matchedWith.push(ctx); return { raw, step: null } },
  // The engine as far as the keyboard is concerned: a tap, then typing and a key, through the driver it was given.
  runFlow: async (_flow: unknown, driver: { tap: (x: number, y: number) => Promise<void>; inputText: (t: string) => Promise<void>; pressKey: (c: string) => Promise<void> }, options?: { observeEffects?: boolean }) => {
    ran.options = options
    ran.flows.push(_flow as { steps: unknown[] })
    ran.beforeRun?.()
    if (ran.probe) {
      const d = driver as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>
      const calls: Array<[string, unknown[]]> = [['queryUITree', []], ['reach', [[]]], ['swipe', [[0.5, 0.7], [0.5, 0.3], 300, 150]], ['tap', [0.5, 0.5]], ['screenshot', []]]
      for (const [m, args] of calls) ran.probe[m] = await Promise.resolve().then(() => d[m]!(...args)).then(() => 'sent', (e: unknown) => ((e as Error).name === 'AbortError' ? 'stopped' : 'sent'))
    }
    const answer = ran.answers.shift()
    if (answer) return answer
    if (ran.drive) { await ran.drive(driver as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>); return { status: 'passed' } }
    await driver.tap(0.5, 0.5)
    await driver.inputText('안녕')
    await driver.pressKey('ImeAction')
    return { status: 'passed' }
  },
}))

const { DialogRun, keyboardOf, loadSnapshot: loadSnapshotForTest, stepsOf, matchRange, PauseLease, typedOnScreenKeyboard, verifyFlow } = await import('@/lib/flowCapture/runner')
type Tap = ConstructorParameters<typeof PauseLease>[0]
type Channel = Parameters<typeof matchRange>[1]

const tap = {
  sessionId: 's1', platform: 'ios', buildId: 7, postures: () => ({ postures: [] }),
} as unknown as Tap

// What the device answers a keyboard-set with, in order; the last is repeated.
let keyboardAnswers: string[] = ['done']
// What the device answers a run reset with (#1139): a report, or `undefined` from an agent that cannot do it.
let resetAnswer: { done: string[]; failed: string[] } | undefined = { done: ['keychain'], failed: [] }
const channel = {
  runReset: async (_s: string, apps: string[]) => { log.push(`reset ${apps.join(' ')}`.trimEnd()); return resetAnswer },
  clearState: async (_s: string, bundleId: string) => { log.push(`clearState ${bundleId}`) },
  setKeyboard: async (_s: string, keyboard?: string) => {
    log.push(`keyboard ${keyboard ?? 'first'}`)
    return keyboardAnswers.length > 1 ? keyboardAnswers.shift() : keyboardAnswers[0]
  },
  setOrientation: async (_s: string, o: string) => { log.push(`orientation ${o}`) },
  launchApp: async () => { log.push('launch') },
  queryUITreeWithTurn: async () => ({ elements: [] }),
  tap: async () => { log.push('tap') },
  swipe: async (_s: string, from: [number, number], to: [number, number], durationMs: number, holdMs?: number) => {
    log.push(`swipe ${from} ${to} ${durationMs} ${holdMs}`)
  },
  pinch: async () => { log.push('pinch') },
  typeText: async () => { log.push('type') },
  pressKey: async (_s: string, code: string) => { log.push(`key ${code}`) },
  screenshot: async () => { if (trackShots.on) seq.push('shot'); throw new Error('no screenshot here') },
  chrome: async () => null,
  reach: async (_s: string, targets: { label: string }[]) => {
    log.push(`reach ${targets.map((t) => t.label).join(',')}`)
    if (reachAnswer === 'fail') throw new Error('relay 502')
    return targets.map(() => ({ state: 'occluded', by: 'Tab Bar' }))
  },
} as unknown as Channel
let reachAnswer: 'occluded' | 'fail' = 'occluded'

const base = { at: 0, endAt: 0, outcome: 'done' }
const tapStep = { ...base, kind: 'tap', point: [0.5, 0.5] } as unknown as RawStep
const launchStep = { ...base, kind: 'launch', buildId: 7 } as unknown as RawStep
const installStep = { ...base, kind: 'install', buildId: 7 } as unknown as RawStep
const textStep = { ...base, kind: 'text', text: '안녕', replace: true } as unknown as RawStep

let pauseOk = true
// One test reads where the pictures were taken among the reads and replays.
const trackShots = { on: false }
beforeEach(() => {
  log.length = 0
  seq.length = 0
  screen.elements = []
  screen.interfaceTurn = undefined
  screen.aspect = undefined
  screen.missing = 0
  replay.refuse = false
  pauseOk = true
  keyboardAnswers = ['done']
  resetAnswer = { done: ['keychain'], failed: [] }
  matchedWith.length = 0
  sent.length = 0
  reachAnswer = 'occluded'
  ran.flows = []
  ran.answers = []
  ran.beforeRun = undefined
  ran.drive = undefined
  ran.probe = undefined
  trackShots.on = false
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/pause') && init?.method === 'PUT') {
      log.push('pause')
      return pauseOk ? new Response(JSON.stringify({ ttlMs: 30_000 })) : new Response('', { status: 404 })
    }
    return new Response('')
  }))
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

// A screen that looks different is not looked at again here (`LOOK_AGAIN`): the suites below are about what happens
// once it stops, and 'a screen that is late' is about the wait.
const hooks = () => ({ onStep: vi.fn(), signal: new AbortController().signal, lookAgain: { forMs: 0, everyMs: 0 } })

describe('matchRange', () => {
  // #1135: the replay starts in the keyboard language the range was recorded in, before the app launches.
  it('sets the recorded keyboard before the launch', async () => {
    const lease = new PauseLease(tap)
    await matchRange(tap, channel, lease, [tapStep], { start: 0, end: 1 }, 'com.example', hooks(), 'ko_KR@sw=Korean;hw=Automatic')
    await lease.stop()
    expect(log.slice(0, 5)).toEqual(['pause', 'reset com.example', 'keyboard ko_KR@sw=Korean;hw=Automatic', 'orientation landscape', 'launch'])
  })

  // Android switches only a keyboard that is up: asked again before the first step that types, and no more once set.
  it('asks again before the first typing step while the keyboard was down, and stops once it is set', async () => {
    keyboardAnswers = ['keyboard-hidden', 'done']
    const lease = new PauseLease(tap)
    await matchRange(tap, channel, lease, [tapStep, textStep, textStep], { start: 0, end: 3 }, null, hooks(), '한국어 (두벌식)')
    await lease.stop()
    expect(log.filter((l) => l.startsWith('keyboard') || l.startsWith('replay'))).toEqual([
      'keyboard 한국어 (두벌식)', 'replay tap', 'keyboard 한국어 (두벌식)', 'replay text', 'replay text',
    ])
  })

  // E2E of #1135: an inputText showed an empty field, because every picture was taken before its step.
  it('pictures a typing step after it and a tap before it', async () => {
    const shots: string[] = []
    const shooting = { ...channel, screenshot: async () => { shots.push(log.filter((l) => l.startsWith('replay')).join(',')); return new Uint8Array([1]) } } as unknown as Channel
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x' }))
    const lease = new PauseLease(tap)
    await matchRange(tap, shooting, lease, [tapStep, textStep], { start: 0, end: 2 }, null, hooks())
    await lease.stop()
    expect(shots).toEqual(['', 'replay tap,replay text'])
  })

  // Android E2E: the field was focused before the range began, and a fresh launch focuses nothing.
  it('taps the field typing went into first when nothing has focus, and the tap is a step', async () => {
    screen.elements = [{ identifier: 'form.email', role: 'input', frame: { x: 0.1, y: 0.2, width: 0.8, height: 0.05 } }]
    const typed = { ...textStep, field: 'form.email' } as unknown as RawStep
    const onStep = vi.fn()
    const lease = new PauseLease(tap)
    const steps = await matchRange(tap, channel, lease, [typed], { start: 0, end: 1 }, null, { onStep, signal: new AbortController().signal })
    await lease.stop()
    expect(log.filter((l) => l.startsWith('replay'))).toEqual(['replay tap', 'replay text'])
    // The range was held sideways (the mocked start), so its turn leads.
    expect(steps.map((s) => s.raw.kind)).toEqual(['rotate', 'tap', 'text'])
    expect((steps[1]!.raw as { point: number[] }).point).toEqual([0.5, 0.225])
  })

  // CodeRabbit on #1174: the field read while the screen was late (a splash before the form) is focused once it came.
  it('taps the field typing went into first when it only came with a late screen', async () => {
    screen.elements = []
    const field = { identifier: 'form.email', role: 'input', frame: { x: 0.1, y: 0.2, width: 0.8, height: 0.05 } }
    const typed = { ...textStep, field: 'form.email' } as unknown as RawStep
    const answers: Array<ScreenDivergence | null> = [null, { diff: 0.2, nowUrl: 'blob:splash', masks: [], areas: [], mostly: false, cells: NO_CELLS }]
    const compare = vi.fn(async () => {
      const a = answers.shift()
      if (a === undefined) { screen.elements = [field]; return null }
      return a
    })
    const viewer = { ...(tap as object), chrome: () => null } as unknown as Tap
    const lease = new PauseLease(viewer)
    const steps = await matchRange(viewer, channel, lease, [tapStep, tapStep, typed], { start: 0, end: 3 }, null,
      { ...hooks(), compare, onDiverged: vi.fn(async () => {}), lookAgain: { forMs: 200, everyMs: 10 } })
    await lease.stop()
    expect(log.filter((l) => l.startsWith('replay'))).toEqual(['replay tap', 'replay tap', 'replay tap', 'replay text'])
    expect(steps.map((s) => s.raw.kind)).toEqual(['rotate', 'tap', 'tap', 'tap', 'text'])
  })

  it('says to move the range when nothing has focus and the field cannot be found', async () => {
    const { copy } = await import('@/lib/flowCapture/copy')
    replay.refuse = true
    const lease = new PauseLease(tap)
    await expect(matchRange(tap, channel, lease, [{ ...textStep, field: 'form.email' } as unknown as RawStep], { start: 0, end: 1 }, null, hooks()))
      .rejects.toThrow(copy.typedBeforeRange)
    await lease.stop()
  })

  // Review: after typing a password, Android shows its last character for a moment; the picture is taken before.
  it('pictures a password before it is typed', async () => {
    const shots: string[] = []
    const shooting = { ...channel, screenshot: async () => { shots.push(log.filter((l) => l.startsWith('replay')).join(',')); return new Uint8Array([1]) } } as unknown as Channel
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x' }))
    const secret = { ...textStep, fieldRead: 'secure', askValue: true } as unknown as RawStep
    const lease = new PauseLease(tap)
    await matchRange(tap, shooting, lease, [secret], { start: 0, end: 1 }, null, hooks())
    await lease.stop()
    expect(shots).toEqual([''])
  })

  // A recorded rotate is a quarter turn, not a target, so the flow's `setOrientation` is read from the chrome after it.
  // Android sends that chrome only once the display settles (0.6–3.6 s): read at once, every turn was given the one
  // before it (Pixel_9_tapflow: landscape, upside-down, landscape, portrait came out portrait, landscape, unknown,
  // landscape).
  describe('a rotate\'s orientation, from the chrome once the turn shows', () => {
    // As `segment` makes it: the payload as `to`, and the message it replays.
    const rotate = { ...base, kind: 'rotate', to: { direction: 'clockwise' }, messages: [{ at: 0, msg: { type: 'input:rotate', payload: { direction: 'clockwise' } } }] } as unknown as RawStep
    const held = (body: number) => ({ buttons: [], streamType: 'h264', bodyRotation: body, streamRotation: 0 }) as never
    // A clock that moves only when the wait sleeps: an 8 s wait runs at once (AGENTS.md "Test Hygiene").
    const clock = { t: 0, now: () => clock.t, sleep: async (ms: number) => { clock.t += ms } }
    beforeEach(() => { clock.t = 0 })
    const orientationOf = () => (matchedWith.find((c) => (c as { orientationAfter?: unknown }).orientationAfter !== undefined) as { orientationAfter?: string } | undefined)?.orientationAfter

    it('waits for the chrome to show the turn, rather than taking the one from before it', async () => {
      let after = 0
      const chromeSpy = vi.spyOn(channel, 'chrome').mockImplementation(async () => {
        if (!log.includes('replay rotate')) return held(0)
        return after++ < 2 ? held(0) : held(90)
      })
      const lease = new PauseLease(tap)
      await matchRange(tap, channel, lease, [rotate, textStep], { start: 0, end: 2 }, null, { ...hooks(), clock })
      await lease.stop()
      chromeSpy.mockRestore()
      expect(orientationOf()).toBe('landscape')
    })

    it('waits for a counterclockwise turn to show as one', async () => {
      const back = { ...rotate, to: { direction: 'counterclockwise' }, messages: [{ at: 0, msg: { type: 'input:rotate', payload: { direction: 'counterclockwise' } } }] } as unknown as RawStep
      let after = 0
      const chromeSpy = vi.spyOn(channel, 'chrome').mockImplementation(async () => {
        if (!log.includes('replay rotate')) return held(0)
        return after++ < 2 ? held(0) : held(270)
      })
      const lease = new PauseLease(tap)
      await matchRange(tap, channel, lease, [back, textStep], { start: 0, end: 2 }, null, { ...hooks(), clock })
      await lease.stop()
      chromeSpy.mockRestore()
      expect(orientationOf()).toBe('landscape')
    })

    // The reset stands the device up and reports it done before Android's chrome says so (0.6–3.6 s later). Waited for,
    // the turn after it is read from upright; not waited for, from the sideways chrome the recording ended on.
    it('reads the first turn from the upright the reset left, once the chrome shows it', async () => {
      resetAnswer = { done: ['orientation'], failed: [] }
      let resetAt = 0
      const chromeSpy = vi.spyOn(channel, 'chrome').mockImplementation(async () => {
        if (log.includes('replay rotate')) return held(90)
        if (!resetAt && log.some((l) => l.startsWith('reset'))) resetAt = clock.t || 1
        return resetAt && clock.t - resetAt > 600 ? held(0) : held(90)
      })
      const lease = new PauseLease(tap)
      await matchRange(tap, channel, lease, [rotate, textStep], { start: 0, end: 2 }, null, { ...hooks(), clock })
      await lease.stop()
      chromeSpy.mockRestore()
      expect(orientationOf()).toBe('landscape')
    })

    // Review of the wait: past it, the chrome may still say the sideways turn the recording ended on (270), and a
    // clockwise turn from there is expected at 0 — which the reset's late upright chrome then shows. Named portrait, the
    // device at 90. Until a chrome shows upright, a rotate is left out instead.
    it('leaves a turn out while the reset\'s upright has not shown, rather than count it from the recording\'s last', async () => {
      resetAnswer = { done: ['orientation'], failed: [] }
      const chromeSpy = vi.spyOn(channel, 'chrome').mockImplementation(async () => (log.includes('replay rotate') ? held(0) : held(270)))
      const lease = new PauseLease(tap)
      await matchRange(tap, channel, lease, [rotate, textStep], { start: 0, end: 2 }, null, { ...hooks(), clock })
      await lease.stop()
      chromeSpy.mockRestore()
      expect(orientationOf()).toBeUndefined()
    })

    // A chrome that carries no turn (an older agent) has no upright to wait for: its rotates are read as before.
    it('reads a turn at once where the chrome cannot say which way the device is held', async () => {
      resetAnswer = { done: ['orientation'], failed: [] }
      const chromeSpy = vi.spyOn(channel, 'chrome').mockImplementation(async () => (log.includes('replay rotate') ? held(90) : null as never))
      const lease = new PauseLease(tap)
      await matchRange(tap, channel, lease, [rotate, textStep], { start: 0, end: 2 }, null, { ...hooks(), clock })
      await lease.stop()
      chromeSpy.mockRestore()
      expect(orientationOf()).toBe('landscape')
    })

    // CodeRabbit on #1221: an older viewer's rotate names its target, which the device may already hold, so no turn
    // shows; waiting for one cost the full wait. Waited for is the target, and a device already there is not waited on.
    it('does not wait for a target the device already shows', async () => {
      const upright = { ...base, kind: 'rotate', to: { orientation: 'portrait' }, messages: [{ at: 0, msg: { type: 'input:rotate', payload: { orientation: 'portrait' } } }] } as unknown as RawStep
      const chromeSpy = vi.spyOn(channel, 'chrome').mockResolvedValue(held(0))
      const lease = new PauseLease(tap)
      await matchRange(tap, channel, lease, [upright, textStep], { start: 0, end: 2 }, null, { ...hooks(), clock })
      await lease.stop()
      chromeSpy.mockRestore()
      expect(clock.t).toBeLessThan(1_000)
    })

    // CodeRabbit on #1221: a rotate the device refused when it was recorded is not sent again, so no turn comes.
    it('does not wait for a rotate that is not sent', async () => {
      const refused = { ...rotate, outcome: 'refused' } as unknown as RawStep
      const chromeSpy = vi.spyOn(channel, 'chrome').mockResolvedValue(held(0))
      const lease = new PauseLease(tap)
      await matchRange(tap, channel, lease, [refused, textStep], { start: 0, end: 2 }, null, { ...hooks(), clock })
      await lease.stop()
      chromeSpy.mockRestore()
      expect(clock.t).toBeLessThan(1_000)
    })

    // CodeRabbit on #1221: a turn left out is not waited for, so the next one's base can be read before it lands — the
    // reset's late upright (0) — and the left-out turn's own late chrome (90) then reads as the next turn's. Once a turn
    // has been left out, the turns after it are too.
    it('leaves out the turns after one it left out, whose landing it never saw', async () => {
      resetAnswer = { done: ['orientation'], failed: [] }
      const chromeSpy = vi.spyOn(channel, 'chrome').mockImplementation(async () => {
        const sent = log.filter((l) => l === 'replay rotate').length
        return sent === 0 ? held(270) : sent === 1 ? held(0) : held(90)
      })
      const lease = new PauseLease(tap)
      await matchRange(tap, channel, lease, [rotate, rotate, textStep], { start: 0, end: 3 }, null, { ...hooks(), clock })
      await lease.stop()
      chromeSpy.mockRestore()
      expect(orientationOf()).toBeUndefined()
    })

    // CodeRabbit on #1221: a multi-panel iOS chrome cannot say which way it is held (`scaleBasis`, #1116), so a target was
    // waited for in vain. The step's orientation is its target either way.
    it('does not wait for a target on a chrome that cannot say which way it is held', async () => {
      const upright = { ...base, kind: 'rotate', to: { orientation: 'portrait' }, messages: [{ at: 0, msg: { type: 'input:rotate', payload: { orientation: 'portrait' } } }] } as unknown as RawStep
      const duo = { framePng: '', streamRotation: 90, scaleBasis: 2000, logicalWidth: 1, logicalHeight: 1, buttons: [] } as never
      const chromeSpy = vi.spyOn(channel, 'chrome').mockResolvedValue(duo)
      const lease = new PauseLease(tap)
      await matchRange(tap, channel, lease, [upright, textStep], { start: 0, end: 2 }, null, { ...hooks(), clock })
      await lease.stop()
      chromeSpy.mockRestore()
      expect(clock.t).toBeLessThan(1_000)
    })

    // CodeRabbit on #1221: a turn that never showed in time leaves the base unknown; the next turn, counted from the base
    // before it, then took the first one's late report (90) as its own while the device was at 180.
    it('leaves out the turns after one that never showed, whose late report would read as theirs', async () => {
      const chromeSpy = vi.spyOn(channel, 'chrome').mockImplementation(async () => (log.filter((l) => l === 'replay rotate').length < 2 ? held(0) : held(90)))
      const lease = new PauseLease(tap)
      await matchRange(tap, channel, lease, [rotate, rotate, textStep], { start: 0, end: 3 }, null, { ...hooks(), clock })
      await lease.stop()
      chromeSpy.mockRestore()
      expect(orientationOf()).toBeUndefined()
    })

    // Review: the reset stands the device up and its chrome comes late, so the chrome read before the turn can still be
    // the sideways one the recording ended on. Any change from it was taken, and the late upright chrome named the
    // turn portrait. Only the turn it should reach counts: never seen, the step is left out, not given a wrong name.
    it('leaves the turn out when the chrome before it was stale, rather than naming it by a late one', async () => {
      const chromeSpy = vi.spyOn(channel, 'chrome').mockImplementation(async () => (log.includes('replay rotate') ? held(0) : held(90)))
      const lease = new PauseLease(tap)
      await matchRange(tap, channel, lease, [rotate, textStep], { start: 0, end: 2 }, null, { ...hooks(), clock })
      await lease.stop()
      chromeSpy.mockRestore()
      expect(orientationOf()).toBeUndefined()
    })
  })

  // #1196: the tree a swipe is matched against comes with its aspect, which the scroll rule reads a list's frame by.
  it('matches a swipe with the aspect of the read its tree came in', async () => {
    const lease = new PauseLease(tap)
    screen.aspect = 0.45
    const swipe = { ...base, kind: 'swipe', from: [0.5, 0.8], to: [0.5, 0.3], durationMs: 300 } as unknown as RawStep
    await matchRange(tap, channel, lease, [swipe, textStep], { start: 0, end: 2 }, null, hooks())
    await lease.stop()
    // After the turn the range starts with (`rangeStartOrientation`, landscape here), which is matched with no tree read.
    expect(matchedWith[1]).toMatchObject({ screenAspect: 0.45 })
    expect(matchedWith[0]).not.toHaveProperty('screenAspect')
  })

  it('says where each step touches before it is replayed, for drawing on the device', async () => {
    const onTouch = vi.fn()
    const lease = new PauseLease(tap)
    const at = { ...base, kind: 'tap', point: [0.25, 0.75] } as unknown as RawStep
    await matchRange(tap, channel, lease, [at, textStep], { start: 0, end: 2 }, null, { ...hooks(), onTouch })
    await lease.stop()
    expect(onTouch.mock.calls).toEqual([[{ kind: 'tap', point: { x: 0.25, y: 0.75 } }]])
  })

  // An Android body-mode step is in the frame's own points, which the replay's mirror is: drawn as it is, and said so.
  it('says an Android body-mode step\'s touch is in the frame the mirror shows', async () => {
    const onTouch = vi.fn()
    const lease = new PauseLease(tap)
    const at = { ...base, kind: 'tap', point: [0.25, 0.75], space: 'frame', chrome: { bodyRotation: 90, streamRotation: 90 } } as unknown as RawStep
    await matchRange(tap, channel, lease, [at, textStep], { start: 0, end: 2 }, null, { ...hooks(), onTouch })
    await lease.stop()
    expect(onTouch.mock.calls).toEqual([[{ kind: 'tap', point: { x: 0.25, y: 0.75 }, inFrame: true }]])
  })

  // `replayStep` sends nothing for these, so a touch drawn for one shows a tap the device never had (CodeRabbit on #1216).
  // Mutations: drop any one of the three conditions.
  it('says no touch for a step the replay does not send', async () => {
    const onTouch = vi.fn()
    const lease = new PauseLease(tap)
    const refused = { ...base, kind: 'tap', point: [0.1, 0.1], outcome: 'refused', space: 'frame', chrome: { bodyRotation: 0, streamRotation: 0 } } as unknown as RawStep
    const dropped = { ...base, kind: 'tap', point: [0.2, 0.2], dropped: true } as unknown as RawStep
    const key = { ...base, kind: 'keyboardKey', point: [0.3, 0.3] } as unknown as RawStep
    const sent = { ...base, kind: 'tap', point: [0.4, 0.4] } as unknown as RawStep
    await matchRange(tap, channel, lease, [refused, dropped, key, sent, textStep], { start: 0, end: 5 }, null, { ...hooks(), onTouch })
    await lease.stop()
    expect(onTouch.mock.calls).toEqual([[{ kind: 'tap', point: { x: 0.4, y: 0.4 } }]])
  })

  // #1125: the tree cannot say what covers an element on the device, so the device is asked about the screen the step is
  // about to act on — before it is replayed, which changes that screen.
  it('asks the device where a touch on the tapped element lands, before replaying it, and matches with the answer', async () => {
    screen.elements = [{ role: 'cell', label: 'Row 13', enabled: true, frame: { x: 0, y: 0.86, width: 1, height: 0.06 } }]
    const at = { ...base, kind: 'tap', point: [0.5, 0.88] } as unknown as RawStep
    const lease = new PauseLease(tap)
    await matchRange(tap, channel, lease, [launchStep, at], { start: 0, end: 2 }, null, hooks())
    await lease.stop()
    expect(log.filter((l) => l.startsWith('reach') || l.startsWith('replay'))).toEqual(['replay launch', 'reach Row 13', 'replay tap'])
    expect(matchedWith.at(-1)).toMatchObject({ reach: [{ state: 'occluded', by: 'Tab Bar' }] })
  })

  // Research for #1125: Match watches each touch too, from the screen before it to the next read, for Export to keep
  // only what Verify saw as well.
  it('says what each touch did, from the screen before it to the one read after', async () => {
    const row = { role: 'cell', label: 'Row 13', enabled: true, frame: { x: 0, y: 0.5, width: 1, height: 0.06 } }
    const saved = { role: 'text', label: 'Saved', enabled: true, frame: { x: 0, y: 0.1, width: 1, height: 0.04 } }
    screen.elements = [row]
    const at = { ...base, kind: 'tap', point: [0.5, 0.52] } as unknown as RawStep
    const lease = new PauseLease(tap)
    const matched = await matchRange(tap, channel, lease, [launchStep, at], { start: 0, end: 2 }, null, {
      ...hooks(),
      onStep: (step: { raw: RawStep }) => { if (step.raw === at) screen.elements = [row, saved] },
    })
    await lease.stop()
    expect(matched.at(-1)).toMatchObject({ observed: { appear: [{ text: 'Saved', role: 'text' }] } })
    expect(matched[0]).not.toHaveProperty('observed')
  })

  it('closes one touch\'s watch on the screen read before the next step', async () => {
    const row = { role: 'cell', label: 'Row 13', enabled: true, frame: { x: 0, y: 0.5, width: 1, height: 0.06 } }
    const saved = { role: 'text', label: 'Saved', enabled: true, frame: { x: 0, y: 0.1, width: 1, height: 0.04 } }
    screen.elements = [row]
    const first = { ...base, kind: 'tap', point: [0.5, 0.52] } as unknown as RawStep
    const second = { ...base, kind: 'tap', point: [0.5, 0.53] } as unknown as RawStep
    const shared = { role: 'text', label: 'Shared', enabled: true, frame: { x: 0, y: 0.2, width: 1, height: 0.04 } }
    const lease = new PauseLease(tap)
    const matched = await matchRange(tap, channel, lease, [launchStep, first, second], { start: 0, end: 3 }, null, {
      ...hooks(),
      // The first tap brings "Saved", the second "Shared".
      onStep: (step: { raw: RawStep }) => { screen.elements = step.raw === first ? [row, saved] : step.raw === second ? [row, saved, shared] : screen.elements },
    })
    await lease.stop()
    const observedOf = (raw: RawStep) => matched.find((m) => m.raw === raw)?.observed
    expect(observedOf(first)).toEqual({ appear: [{ text: 'Saved', role: 'text' }] })
    expect(observedOf(second)).toEqual({ appear: [{ text: 'Shared', role: 'text' }] })
  })

  it('matches by the tree alone when the device cannot answer', async () => {
    reachAnswer = 'fail'
    screen.elements = [{ role: 'cell', label: 'Row 13', enabled: true, frame: { x: 0, y: 0.86, width: 1, height: 0.06 } }]
    const at = { ...base, kind: 'tap', point: [0.5, 0.88] } as unknown as RawStep
    const lease = new PauseLease(tap)
    await matchRange(tap, channel, lease, [launchStep, at], { start: 0, end: 2 }, null, hooks())
    await lease.stop()
    expect(log).toContain('replay tap')
    expect(matchedWith.at(-1)).toMatchObject({ tree: [{ label: 'Row 13' }] })
    expect(matchedWith.at(-1)).not.toHaveProperty('reach')
  })

  it('taps nothing first when a field already has focus', async () => {
    screen.elements = [{ identifier: 'form.email', role: 'input', focused: true, frame: { x: 0.1, y: 0.2, width: 0.8, height: 0.05 } }]
    const lease = new PauseLease(tap)
    await matchRange(tap, channel, lease, [{ ...textStep, field: 'form.email' } as unknown as RawStep], { start: 0, end: 1 }, null, hooks())
    await lease.stop()
    expect(log.filter((l) => l.startsWith('replay'))).toEqual(['replay text'])
  })

  it('aligns before a touch the reads could not place, which may be a key', async () => {
    keyboardAnswers = ['keyboard-hidden', 'done']
    const unsure = { ...tapStep, keyboard: 'unknown' } as unknown as RawStep
    const lease = new PauseLease(tap)
    await matchRange(tap, channel, lease, [tapStep, unsure], { start: 0, end: 2 }, null, hooks(), '한국어 (두벌식)')
    await lease.stop()
    expect(log.filter((l) => l.startsWith('keyboard') || l.startsWith('replay'))).toEqual([
      'keyboard 한국어 (두벌식)', 'replay tap', 'keyboard 한국어 (두벌식)', 'replay tap',
    ])
  })

  it('stops asking after any answer but a keyboard that was down', async () => {
    keyboardAnswers = ['unsupported']
    const lease = new PauseLease(tap)
    await matchRange(tap, channel, lease, [textStep, textStep], { start: 0, end: 2 }, null, hooks())
    await lease.stop()
    expect(log.filter((l) => l.startsWith('keyboard'))).toEqual(['keyboard first'])
  })

  it('pauses recording, resets the device, turns it and launches the app, then renews the pause before each step', async () => {
    const lease = new PauseLease(tap)
    const h = { ...hooks(), onReset: vi.fn() }
    await matchRange(tap, channel, lease, [tapStep, tapStep], { start: 0, end: 2 }, 'com.example', h)
    await lease.stop()
    expect(log).toEqual([
      'pause', 'reset com.example', 'keyboard first', 'orientation landscape', 'launch',
      'pause', 'replay tap', 'pause', 'replay tap',
    ])
    // The two steps, and the turn the range began in, which goes into the flow but is not replayed again.
    expect(h.onStep.mock.calls.map(([s, , inserted]) => [s.raw.kind, inserted ?? false])).toEqual([['rotate', true], ['tap', false], ['tap', false]])
    expect(h.onReset).toHaveBeenCalledWith({ done: ['keychain'], failed: [] })
  })

  // #1139: an agent that predates the reset still gets the app's data cleared, and the dialog is told it was not reset.
  it('clears the app\'s data when the agent cannot reset the device, and says so', async () => {
    resetAnswer = undefined
    const lease = new PauseLease(tap)
    const h = { ...hooks(), onReset: vi.fn() }
    await matchRange(tap, channel, lease, [tapStep], { start: 0, end: 1 }, 'com.example', h)
    await lease.stop()
    expect(log.slice(0, 3)).toEqual(['pause', 'reset com.example', 'clearState com.example'])
    expect(h.onReset).toHaveBeenCalledWith(null)
  })

  it('launches nothing for a range that starts with its own launch, and resets no app with no bundle id', async () => {
    const lease = new PauseLease(tap)
    const h = hooks()
    await matchRange(tap, channel, lease, [launchStep, tapStep], { start: 0, end: 2 }, null, h)
    await lease.stop()
    expect(log).toEqual(['pause', 'reset', 'keyboard first', 'orientation landscape', 'pause', 'replay launch', 'pause', 'replay tap'])
    // The turn after the launch, so the flow does not read as starting without one and get a second.
    expect(h.onStep.mock.calls.map(([s]) => s.raw.kind)).toEqual(['launch', 'rotate', 'tap'])
  })

  // Measured (Sample SwiftUI, iOS 26.5): after the reset the app is not running, and the settle read before the range's
  // launch went unanswered until its 15 s deadline, every Match.
  it('reads no screen before a launch that nothing is waiting on, and does before one that ends a touch\'s watch', async () => {
    const lease = new PauseLease(tap)
    await matchRange(tap, channel, lease, [launchStep, tapStep, launchStep, tapStep], { start: 0, end: 4 }, null, hooks())
    await lease.stop()
    expect(seq).toEqual(['replay launch', 'settle', 'replay tap', 'settle', 'replay launch', 'settle', 'replay tap', 'settle'])
  })

  it('does not replay an install, which would uninstall the app it just launched, and still names it', async () => {
    const lease = new PauseLease(tap)
    const h = hooks()
    await matchRange(tap, channel, lease, [installStep, tapStep], { start: 0, end: 2 }, 'com.example', h)
    await lease.stop()
    expect(log).toEqual(['pause', 'reset com.example', 'keyboard first', 'orientation landscape', 'launch', 'pause', 'replay tap'])
    expect(h.onStep.mock.calls.map(([s]) => s.raw.kind)).toEqual(['install', 'rotate', 'tap'])
  })

  it('replays nothing once stopped', async () => {
    const lease = new PauseLease(tap)
    const controller = new AbortController()
    controller.abort()
    await expect(matchRange(tap, channel, lease, [tapStep], { start: 0, end: 1 }, null, { onStep: vi.fn(), signal: controller.signal }))
      .rejects.toThrow()
    await lease.stop()
    expect(log).not.toContain('replay tap')
  })

  it('does not start when the relay will not pause the recording', async () => {
    pauseOk = false
    const lease = new PauseLease(tap)
    await expect(matchRange(tap, channel, lease, [tapStep], { start: 0, end: 1 }, 'com.example', hooks())).rejects.toThrow()
    await lease.stop()
    expect(log).toEqual(['pause'])
  })
})

// 1b-3b: each step that acts on the screen is compared with the picture of the screen it was recorded on, and Match
// waits at one that looks different until the person goes on or stops the run.
describe('matchRange: comparing each step with its recording', () => {
  const lease = { start: async () => {}, ensure: async () => {}, stop: async () => {} } as unknown as InstanceType<typeof PauseLease>
  const viewer = { ...tap, chrome: () => null } as unknown as Tap
  const KEYS = { x: 0, y: 0.6, width: 1, height: 0.4 }
  const differs = { diff: 0.2, nowUrl: 'blob:now', masks: [], areas: [], mostly: false, cells: NO_CELLS }

  it('compares a step before it is replayed, the status bar and the recorded keyboard left out', async () => {
    const compared: unknown[] = []
    const typed = { ...textStep, keyboardRect: KEYS } as RawStep
    // The range is held sideways in this suite: its first step comes after a turn the replay puts in, and is not compared.
    await matchRange(viewer, channel, lease, [tapStep, tapStep, typed], { start: 0, end: 3 }, null, {
      ...hooks(),
      compare: async (step, masks) => { log.push(`compare ${step.kind}`); compared.push(masks); return null },
      onDiverged: async () => {},
    })
    expect(log.filter((l) => l.startsWith('compare') || l.startsWith('replay'))).toEqual(['replay tap', 'compare tap', 'replay tap', 'compare text', 'replay text'])
    expect(compared[1]).toEqual([{ x: 0, y: 0, width: 1, height: 0.055 }, KEYS])
  })

  it('does not compare a launch, nor the step after an install it leaves out', async () => {
    const marked = (n: number) => ({ ...tapStep, thumbnailKey: `r${n}` }) as RawStep
    await matchRange(viewer, channel, lease, [launchStep, marked(1), installStep, marked(2), marked(3)], { start: 0, end: 5 }, null, {
      ...hooks(),
      compare: async (step) => { log.push(`compare ${step.thumbnailKey}`); return null },
      onDiverged: async () => {},
    })
    // #1 comes after the turn the replay puts in, #2 after the install it leaves out: only #3 is compared.
    expect(log.filter((l) => l.startsWith('compare'))).toEqual(['compare r3'])
  })

  it('waits at a step that looks different, and replays it once the person goes on', async () => {
    let goOn: () => void = () => {}
    const at: number[] = []
    const run = matchRange(viewer, channel, lease, [tapStep, tapStep], { start: 0, end: 2 }, null, {
      ...hooks(),
      compare: async () => differs,
      onDiverged: (index) => { at.push(index); log.push('stopped'); return new Promise<void>((resolve) => { goOn = resolve }) },
    })
    await vi.waitFor(() => expect(log).toContain('stopped'))
    expect(log.filter((l) => l === 'replay tap')).toHaveLength(1)
    goOn()
    await run
    expect(at).toEqual([1])
    expect(log.filter((l) => l === 'replay tap')).toHaveLength(2)
  })

  // (c), R6: what an earlier Continue anyway set aside is applied where Match decides to stop, by index into `steps`.
  describe('areas an earlier stop set aside', () => {
    // Two cells side by side, the left one differing.
    const leftDiffers = { ...differs, cells: { share: 0.5, cells: new Uint8Array([1, 0]), gridWidth: 2, gridHeight: 1 } }
    const LEFT = { x: 0, y: 0, width: 0.5, height: 1 }
    const RIGHT = { x: 0.5, y: 0, width: 0.5, height: 1 }
    const runWith = async (carried: Carried) => {
      const asked: number[] = []
      const stops: ScreenDivergence[] = []
      await matchRange(viewer, channel, lease, [tapStep, tapStep, tapStep], { start: 1, end: 3 }, null, {
        ...hooks(),
        compare: async () => leftDiffers,
        carried: async (index) => { asked.push(index); return carried },
        onDiverged: async (_i, d) => { stops.push(d) },
      })
      return { asked, stops }
    }

    it('goes on where they cover every place it differs', async () => {
      const { asked, stops } = await runWith({ areas: [LEFT], from: 0 })
      expect(stops).toEqual([])
      // Into `steps`, not the range: the range starts at 1.
      expect(asked).toEqual([2])
    })

    it('stops where they do not, with what was set aside drawn and said', async () => {
      const { stops } = await runWith({ areas: [RIGHT], from: 0 })
      expect(stops).toHaveLength(1)
      expect(stops[0]!.carried).toEqual({ count: 1, from: 0 })
      expect(stops[0]!.masks).toContainEqual(RIGHT)
      expect(stops[0]!.areas).toHaveLength(1)
    })

    // A first look that differs past the set-aside areas, then a look where only they differ: the screen came.
    it('goes on once a look again differs only where the areas are', async () => {
      const looks = [{ ...leftDiffers, cells: { ...leftDiffers.cells, cells: new Uint8Array([1, 1]), share: 1 } }, leftDiffers]
      const stops: ScreenDivergence[] = []
      await matchRange(viewer, channel, lease, [tapStep, tapStep], { start: 0, end: 2 }, null, {
        ...hooks(),
        lookAgain: { forMs: 200, everyMs: 10 },
        compare: async () => looks.shift() ?? leftDiffers,
        carried: async () => ({ areas: [LEFT], from: 0 }),
        onDiverged: async (_i, d) => { stops.push(d) },
      })
      expect(stops).toEqual([])
    })

    // Pre-PR review of (c): areas accepted of one screen do not let a screen mostly different now go by.
    it('stops on a screen mostly different now whatever was set aside, and goes on with the same areas when it is not', async () => {
      const mostly = { ...leftDiffers, mostly: true }
      const stops: ScreenDivergence[] = []
      await matchRange(viewer, channel, lease, [tapStep, tapStep], { start: 0, end: 2 }, null, {
        ...hooks(), compare: async () => mostly, carried: async () => ({ areas: [LEFT], from: 1 }),
        onDiverged: async (_i, d) => { stops.push(d) },
      })
      expect(stops).toHaveLength(1)
      expect((await runWith({ areas: [LEFT], from: 0 })).stops).toEqual([])
    })

    // Pre-PR review of (c): nothing to say is an answer too, kept for every look again at the step.
    it('asks once per step, though it says nothing', async () => {
      const carried = vi.fn(async () => null)
      await matchRange(viewer, channel, lease, [tapStep, tapStep], { start: 0, end: 2 }, null, {
        ...hooks(), lookAgain: { forMs: 100, everyMs: 10 }, compare: async () => leftDiffers, carried, onDiverged: async () => {},
      })
      expect(carried).toHaveBeenCalledTimes(1)
    })

    // Pre-PR review of (c): an iOS touch is in the portrait framebuffer, the picture's own space; Android's is turned.
    it('places an iOS touch as it is and turns any other', async () => {
      const turns: unknown[] = []
      const run = (on: Tap) => matchRange(on, channel, lease, [tapStep, tapStep], { start: 0, end: 2 }, null, {
        ...hooks(), compare: async () => leftDiffers,
        carried: async (_i, _s, _m, turn) => { turns.push(turn); return null },
        onDiverged: async () => {},
      })
      screen.interfaceTurn = 90
      try {
        await run(viewer)
        await run({ ...(viewer as object), platform: 'android' } as unknown as Tap)
      } finally { delete screen.interfaceTurn }
      expect(turns).toEqual([undefined, 90])
    })

    // #1178: a step the person waved through as mostly different is marked, so Edit can say its screen was not compared.
    describe('marks a step whose screen was not compared', () => {
      const stepsOf = async (carried: Carried, compare: () => Promise<ScreenDivergence | null>) => {
        const h = hooks()
        await matchRange(viewer, channel, lease, [tapStep, tapStep, tapStep], { start: 1, end: 3 }, null, {
          ...h, compare, carried: async () => carried, onDiverged: async () => {},
        })
        return h.onStep.mock.calls.slice(-2).map((c) => (c[0] as CapturedStep).notCompared)
      }

      it('where an earlier Continue anyway on it waived a difference', async () => {
        // The range's first step comes after the launch and is not compared (`asked` above is [2]).
        expect(await stepsOf('skip', async () => leftDiffers)).toEqual([undefined, true])
      })

      it('not where it was compared and matched, though it was waived before', async () => {
        expect(await stepsOf('skip', async () => null)).toEqual([undefined, undefined])
      })

      it('not where set-aside areas covered the difference: the rest was compared', async () => {
        expect(await stepsOf({ areas: [LEFT], from: 0 }, async () => leftDiffers)).toEqual([undefined, undefined])
      })

      it('where this Match stopped on it as mostly different and the person went on, not on one different in places', async () => {
        const run = async (stop: ScreenDivergence) => {
          const h = hooks()
          const looks = [stop]
          await matchRange(viewer, channel, lease, [tapStep, tapStep], { start: 0, end: 2 }, null, {
            ...h, compare: async () => looks.shift() ?? null, onDiverged: async () => {},
          })
          return h.onStep.mock.calls.slice(-2).map((c) => (c[0] as CapturedStep).notCompared)
        }
        // The second step is the one compared (the first follows the launch).
        expect(await run({ ...leftDiffers, mostly: true })).toEqual([undefined, true])
        expect(await run(leftDiffers)).toEqual([undefined, undefined])
      })
    })

    it('goes on past a step the person said is mostly different, and stops without anything remembered', async () => {
      expect((await runWith('skip')).stops).toEqual([])
      expect((await runWith(null)).stops).toHaveLength(1)
    })
  })

  it('replays nothing more when the run is stopped while it waits', async () => {
    const controller = new AbortController()
    const run = matchRange(viewer, channel, lease, [tapStep, tapStep], { start: 0, end: 2 }, null, {
      onStep: vi.fn(), signal: controller.signal, lookAgain: { forMs: 0, everyMs: 0 },
      compare: async () => differs,
      onDiverged: () => new Promise<void>((_resolve, reject) => {
        log.push('stopped')
        controller.signal.addEventListener('abort', () => reject(new Error('stopped')))
      }),
    })
    await vi.waitFor(() => expect(log).toContain('stopped'))
    controller.abort()
    await expect(run).rejects.toThrow()
    expect(log.filter((l) => l === 'replay tap')).toHaveLength(1)
  })

  // CodeRabbit on #1155: Back goes wherever the screen it is pressed on leads; Home and the rest do not.
  it('compares a Back press, and no other button', async () => {
    const button = (name: string) => ({ ...base, kind: 'button', name, thumbnailKey: name }) as unknown as RawStep
    await matchRange(viewer, channel, lease, [tapStep, button('back'), button('home')], { start: 0, end: 3 }, null, {
      ...hooks(),
      compare: async (step) => { log.push(`compare ${step.thumbnailKey}`); return null },
      onDiverged: async () => {},
    })
    expect(log.filter((l) => l.startsWith('compare'))).toEqual(['compare back'])
  })

  // CodeRabbit on #1155: Stop pressed during the reads after the last step, which do not watch the signal.
  it('ends as stopped when Stop lands after the last step', async () => {
    const controller = new AbortController()
    const run = matchRange(viewer, channel, lease, [tapStep], { start: 0, end: 1 }, null, {
      onStep: () => controller.abort(), signal: controller.signal,
    })
    await expect(run).rejects.toThrow()
  })

  it('replays a step whose picture could not be compared, as before', async () => {
    await matchRange(viewer, channel, lease, [tapStep, tapStep], { start: 0, end: 2 }, null, {
      ...hooks(),
      compare: async () => { throw new Error('thumbnail 404') },
      onDiverged: async () => { log.push('stopped') },
    })
    expect(log).not.toContain('stopped')
    expect(log.filter((l) => l === 'replay tap')).toHaveLength(2)
  })
})

// Review of 1b-3b: the wait at a step that looked different, which Continue anyway ends and a stop rejects.
// 1b-3c: the screen each touch left, for Edit's "after this tap", by the touch's index into the matched steps.
describe('matchRange: the screen a touch left', () => {
  const lease = { start: async () => {}, ensure: async () => {}, stop: async () => {} } as unknown as InstanceType<typeof PauseLease>
  const viewer = { ...tap, chrome: () => null } as unknown as Tap
  it('hands over each tap\'s after-screen with its tree, the last one from the read after it', async () => {
    const afters: Array<[number, unknown]> = []
    const seen: number[] = []
    screen.elements = [{ role: 'text', label: 'Welcome', frame: { x: 0, y: 0, width: 1, height: 0.1 }, enabled: true }]
    await matchRange(viewer, channel, lease, [launchStep, tapStep, textStep, tapStep], { start: 0, end: 4 }, null, {
      ...hooks(), onAfter: (index, after) => afters.push([index, after.tree]), onObserved: (index) => seen.push(index),
    })
    // What each touch did is told as it is known, by the same index (Edit what matched has nothing else to go by).
    expect(seen).toEqual([2, 4])
    // launch #0, the turn the suite puts in #1, tap #2, text #3, tap #4: the two taps, by their places.
    expect(afters.map(([i]) => i)).toEqual([2, 4])
    expect(afters[0]![1]).toEqual(screen.elements)
  })
})

describe('DialogRun: deciding at a stop', () => {
  it('goes on when told, and rejects when the run is stopped', async () => {
    const run = new DialogRun()
    const signal = run.begin()
    const waiting = run.decide(signal)
    run.goOn()
    await expect(waiting).resolves.toBeUndefined()
    const again = run.decide(signal)
    run.abort()
    await expect(again).rejects.toBeDefined()
  })

  it('knows a run a later one replaced', () => {
    const run = new DialogRun()
    const first = run.begin()
    expect(run.isCurrent(first)).toBe(true)
    run.begin()
    expect(run.isCurrent(first)).toBe(false)
  })
})

describe('PauseLease.ensure', () => {
  it('rides out a failed renewal while the last one still holds, and refuses once it may have lapsed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(0)
    const lease = new PauseLease(tap)
    await lease.start()
    pauseOk = false
    vi.setSystemTime(20_000)
    await expect(lease.ensure()).resolves.toBeUndefined()
    vi.setSystemTime(31_000)
    await expect(lease.ensure()).rejects.toThrow()
    await lease.stop()
  })
})

describe('PauseLease.stop', () => {
  // Review of #1141: closed while the first renewal was out, the lease still set its timer and paused recording
  // again for a dialog that was gone.
  it('stops for good when it lands while the first renewal is out, and gives the pause back after it', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const order: string[] = []
    let answer: (r: Response) => void = () => {}
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      order.push(`${init?.method} ${url.split('/').pop()}`)
      if (init?.method === 'PUT') return new Promise<Response>((r) => { answer = (res) => { order.push('PUT answered'); r(res) } })
      return Promise.resolve(new Response(''))
    }))
    const lease = new PauseLease(tap)
    const started = lease.start()
    const stopped = lease.stop()
    await Promise.resolve()
    answer(new Response(JSON.stringify({ ttlMs: 30_000 })))
    await expect(started).rejects.toThrow()
    await stopped
    // The release goes after the renewal it would otherwise race: the relay takes them in the order they arrive.
    expect(order).toEqual(['PUT pause', 'PUT answered', 'DELETE pause'])
    vi.advanceTimersByTime(60_000)
    lease.touch()
    await expect(lease.ensure()).rejects.toThrow()
    expect(order).toEqual(['PUT pause', 'PUT answered', 'DELETE pause'])
  })
})

describe('verifyFlow', () => {
  it('sets the recorded keyboard before the flow, and again before its first typing while the keyboard was down', async () => {
    keyboardAnswers = ['keyboard-hidden', 'done']
    const lease = new PauseLease(tap)
    const flow = { name: 'f', steps: [] }
    await verifyFlow(tap, channel, lease, flow, {}, () => {}, '한국어 (두벌식)')
    await lease.stop()
    expect(log.filter((l) => l !== 'pause')).toEqual(['reset', 'keyboard 한국어 (두벌식)', 'tap', 'keyboard 한국어 (두벌식)', 'type', 'key ImeAction'])
  })

  // #1139: from where a run starts, the flow's own app reset as Match's was, before the keyboard is set.
  it('resets the device for the flow\'s app before anything else, and reports it', async () => {
    const lease = new PauseLease(tap)
    const onReset = vi.fn()
    await verifyFlow(tap, channel, lease, { name: 'f', appId: 'com.example', steps: [] }, {}, () => {}, undefined, undefined, onReset)
    await lease.stop()
    expect(log.filter((l) => l !== 'pause')[0]).toBe('reset com.example')
    expect(onReset).toHaveBeenCalledWith({ done: ['keychain'], failed: [] })
  })

  // #1125: Export writes what each touch did beside it, so Verify has to watch.
  it('watches what each touch does', async () => {
    const lease = new PauseLease(tap)
    await verifyFlow(tap, channel, lease, { name: 'f', steps: [] }, {}, () => {})
    await lease.stop()
    expect(ran.options).toMatchObject({ observeEffects: true })
  })

  // #1460: what Match saw appear with a number in it, by the very step the flow holds.
  it('has it look for Match\'s numbered checks with any number', async () => {
    const tapPlus = { type: 'tapOn', selector: { text: '+' } } as never
    const cart = { text: 'Cart 5', role: 'text' }
    const captured = [
      { raw: {}, step: tapPlus, observed: { appear: [cart, { text: 'Added', role: 'text' }, { id: 'row.2' }] } },
      { raw: {}, step: { type: 'tapOn', selector: { text: 'Like' } }, observed: { appear: [{ text: 'Liked' }], gone: [{ text: 'Row 3' }] } },
      { raw: {}, step: null, observed: { appear: [cart] } },
    ] as never
    const lease = new PauseLease(tap)
    await verifyFlow(tap, channel, lease, { name: 'f', steps: [tapPlus] }, {}, () => {}, undefined, undefined, undefined, { captured })
    await lease.stop()
    expect([...(ran.options as { judgeByShape: Map<unknown, unknown> }).judgeByShape]).toEqual([[tapPlus, [cart]]])
  })

  it('says where the flow touches, for drawing on the device', async () => {
    const onTouch = vi.fn()
    const lease = new PauseLease(tap)
    await verifyFlow(tap, channel, lease, { name: 'f', steps: [] }, {}, () => {}, undefined, onTouch)
    await lease.stop()
    expect(onTouch.mock.calls).toEqual([[{ kind: 'tap', point: { x: 0.5, y: 0.5 } }]])
  })

  // #1404: a captured `replace: true` reaches the agent, which selects in the app (a field that refuses select-all drops
  // the key). The override dropped the second argument, so the text was added to what the field held.
  it('passes inputText\'s replace on to the channel', async () => {
    const typed: unknown[][] = []
    const typing = { ...channel, typeText: async (...a: unknown[]) => { typed.push(a) } } as unknown as Channel
    ran.drive = async (d) => { await d['inputText']!('1234', true) }
    const lease = new PauseLease(tap)
    await verifyFlow(tap, typing, lease, { name: 'f', steps: [] }, {}, () => {})
    await lease.stop()
    expect(typed).toEqual([['s1', '1234', true]])
  })

  // A flow's pinch step draws its two fingers as a replay goes (it drew nothing). Mutation: drop the override.
  it('says where a pinch\'s two fingers go, for drawing on the device', async () => {
    const onTouch = vi.fn()
    ran.drive = async (d) => { await d['pinch']!([[0.4, 0.45], [0.6, 0.55]], [[0.2, 0.35], [0.8, 0.65]], 400) }
    const lease = new PauseLease(tap)
    await verifyFlow(tap, channel, lease, { name: 'f', steps: [] }, {}, () => {}, undefined, onTouch)
    await lease.stop()
    expect(onTouch.mock.calls).toEqual([[{
      kind: 'pinch', from: [{ x: 0.4, y: 0.45 }, { x: 0.6, y: 0.55 }], to: [{ x: 0.2, y: 0.35 }, { x: 0.8, y: 0.65 }], durationMs: 400,
    }]])
  })
})

describe('the keyboard a range was recorded in', () => {
  const at = (ms: number) => ({ ...base, at: ms, endAt: ms, kind: 'tap', point: [0.5, 0.5] }) as unknown as RawStep
  const read = (ms: number, language: string) => ({ at: ms, kind: 'field' as const, phase: 'value' as const, requestedAt: ms - 10, field: null, language })

  it('is the first one read from the range\'s start on, else the last before it', () => {
    const steps = [at(100), at(500)]
    const snapshot = { id: 'x', takenAt: 0, thinned: false, entries: [read(50, 'English (US) (QWERTY)'), read(600, '한국어 (두벌식)')] }
    expect(keyboardOf(snapshot, steps, { start: 1, end: 2 })).toBe('한국어 (두벌식)')
    expect(keyboardOf({ ...snapshot, entries: [read(50, 'English (US) (QWERTY)')] }, steps, { start: 1, end: 2 })).toBe('English (US) (QWERTY)')
    expect(keyboardOf({ ...snapshot, entries: [] }, steps, { start: 1, end: 2 })).toBeUndefined()
  })

  it('says the range was typed on the on-screen keyboard when a key on it, or a touch it could not place, is in it', () => {
    const key = { ...base, kind: 'keyboardKey', point: [0.5, 0.9] } as unknown as RawStep
    const unsure = { ...base, kind: 'tap', point: [0.5, 0.9], keyboard: 'unknown' } as unknown as RawStep
    expect(typedOnScreenKeyboard([tapStep, key], { start: 0, end: 2 })).toBe(true)
    expect(typedOnScreenKeyboard([tapStep, unsure], { start: 1, end: 2 })).toBe(true)
    expect(typedOnScreenKeyboard([key, tapStep], { start: 1, end: 2 })).toBe(false)
  })
})

// 1b-3b: the pictures of the last steps go up after the steps; the snapshot is taken once they are there.
describe('loadSnapshot', () => {
  afterEach(() => vi.restoreAllMocks())
  it('waits for the viewer\'s pictures before it takes the snapshot', async () => {
    const order: string[] = []
    let release!: () => void
    const flushed = new Promise<void>((r) => { release = r })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { order.push('snapshot'); return new Response(JSON.stringify({ id: 'x', takenAt: 0, entries: [], thinned: false }), { status: 200 }) })
    const tap = { sessionId: 's', flushThumbnails: () => flushed.then(() => { order.push('flushed') }) } as never
    const loading = loadSnapshotForTest(tap)
    await new Promise((r) => setTimeout(r, 10))
    expect(order).toEqual([])
    release()
    await loading
    expect(order).toEqual(['flushed', 'snapshot'])
  })
})

// P2c, the user's session af948002: a menu item tapped twice, the first doing nothing. Judged when the snapshot is read.
describe('loadSnapshot: a tap made again', () => {
  afterEach(() => vi.restoreAllMocks())
  const touch = (at: number, id: string, x: number) => [
    { at, kind: 'input', msg: { type: 'input:touch:start', sessionId: 's', payload: { x, y: 0.5 } } },
    { at: at + 80, kind: 'input', msg: { type: 'input:touch:end', sessionId: 's', requestId: id } },
    { at: at + 90, kind: 'ack', requestId: id, ok: true },
    { at: at + 95, kind: 'touched', requestId: id, touched: { point: { x, y: 0.5 }, moving: false, element: { label: 'Blueberry Dough', traits: 1 } } },
  ]
  const chrome = (streamRotation: number) => ({ at: 0, kind: 'chrome', chrome: { framePng: '', streamRotation } })
  const snapshotOf = (thumbnails: string[], turn = 0) => ({ id: 'x', takenAt: 0, thinned: false, thumbnails, entries: [chrome(turn), ...touch(1000, 'a', 0.6), ...touch(3000, 'b', 0.45)] })
  const tap = { sessionId: 's', platform: 'ios' } as never
  const load = (snap: unknown, alike: (a: string, b: string) => Promise<boolean>) => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(snap), { status: 200 }))
    return loadSnapshotForTest(tap, alike)
  }

  it('leaves out the first when the recorded screen did not change between them', async () => {
    const asked: string[][] = []
    const loaded = await load(snapshotOf(['a', 'b']), async (a, b) => { asked.push([a, b]); return true })
    expect(loaded!.retried).toEqual([0])
    expect(asked).toEqual([['/api/v1/sessions/s/capture/snapshot/thumbnails/a', '/api/v1/sessions/s/capture/snapshot/thumbnails/b']])
    expect(stepsOf(loaded!).steps.map((s) => s.dropped ?? null)).toEqual(['retried', null])
  })

  // An outside review of #1171: the grid read a 14 px counter going 1 to 2 as no change. Pixels, with a tolerance over
  // JPEG noise (44 measured between two pictures of one screen).
  it('counts a small digit changing, not JPEG noise, and nothing under a mask', async () => {
    const { pixelsChanged } = await import('@/lib/flowCapture/screenCompare')
    const blank = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) })
    const a = blank(160, 347)
    const glyph = blank(160, 347)
    for (let y = 180; y < 186; y++) for (let x = 78; x < 82; x++) { const i = (y * 160 + x) * 4; glyph.data[i] = glyph.data[i + 1] = glyph.data[i + 2] = 40 }
    expect(pixelsChanged(a, glyph, [])).toBeGreaterThan(0)
    // At 160 px wide a thin digit is blurred into grey: 85 off white, still a change.
    const faint = blank(160, 347)
    for (let y = 180; y < 186; y++) for (let x = 78; x < 80; x++) { const i = (y * 160 + x) * 4; faint.data[i] = faint.data[i + 1] = faint.data[i + 2] = 170 }
    expect(pixelsChanged(a, faint, [])).toBeGreaterThan(0)
    const noisy = blank(160, 347)
    for (let i = 0; i < noisy.data.length; i += 4) { noisy.data[i] = 255 - 44 }
    expect(pixelsChanged(a, noisy, [])).toBe(0)
    expect(pixelsChanged(a, glyph, [{ x: 0, y: 0.5, width: 1, height: 0.1 }])).toBe(0)
  })

  it('cannot tell two pictures of nothing apart, so says neither changed nor unchanged', async () => {
    const { picturesDiff } = await import('@/lib/flowCapture/screenCompare')
    const picture = (drawn: boolean, clock = false) => {
      const data = new Uint8ClampedArray(160 * 347 * 4).fill(0)
      const put = (x: number, y: number) => { data[(y * 160 + x) * 4] = 200 }
      if (drawn) put(80, 200)
      if (clock) put(20, 5)
      return { width: 160, height: 347, data, close: () => {} }
    }
    const diffOf = async (a: ReturnType<typeof picture>, b: ReturnType<typeof picture>) => {
      const bitmaps = [a, b]
      vi.stubGlobal('createImageBitmap', async () => bitmaps.shift())
      const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => {
        let drawn: ReturnType<typeof picture>
        return { drawImage: (image: ReturnType<typeof picture>) => { drawn = image }, getImageData: () => drawn }
      }) as never)
      try { return await picturesDiff(new Blob(), new Blob(), [{ x: 0, y: 0, width: 1, height: 0.06 }]) } finally { context.mockRestore(); vi.unstubAllGlobals() }
    }
    expect(await diffOf(picture(true), picture(true))).toBe(0)
    expect(await diffOf(picture(false), picture(false))).toBeNull()
    expect(await diffOf(picture(true), picture(false))).toBeNull()
    expect(await diffOf(picture(false), picture(true))).toBeNull()
    // The clock alone is no screen.
    expect(await diffOf(picture(false, true), picture(false, true))).toBeNull()
  })

  it('sees nothing in a screen that shows something only where it is not compared, the middle included', async () => {
    const { showsNothing } = await import('@/lib/flowCapture/screenCompare')
    const p = { width: 40, height: 80, data: new Uint8ClampedArray(40 * 80 * 4).fill(255) }
    for (let y = 30; y < 50; y++) for (let x = 0; x < 40; x++) p.data[(y * 40 + x) * 4] = 0
    const dialog = { x: 0, y: 0.35, width: 1, height: 0.3 }
    expect(showsNothing(p, [])).toBe(false)
    expect(showsNothing(p, [dialog])).toBe(true)
    // The status bar's own colour is no reference either.
    p.data[0] = 0
    expect(showsNothing(p, [dialog, { x: 0, y: 0, width: 1, height: 0.06 }])).toBe(true)
    p.data[0] = 255
    p.data[(70 * 40 + 5) * 4] = 0
    expect(showsNothing(p, [dialog])).toBe(false)
    expect(showsNothing(p, [{ x: 0, y: 0, width: 1, height: 1 }])).toBe(true)
  })

  // Review of P2c: Match's 1% "same screen" read a stepper's digit as alike. Measured on af948002: the pair scores 0.
  it('takes a picture as unchanged only when not a cell differs', async () => {
    const { unchanged } = await import('@/lib/flowCapture/screenCompare')
    expect(unchanged(0)).toBe(true)
    expect(unchanged(0.0004)).toBe(false)
    expect(unchanged('incomparable')).toBe(false)
  })

  it('keeps both when the screen changed, or a picture is missing', async () => {
    expect((await load(snapshotOf(['a', 'b']), async () => false))!.retried).toEqual([])
    const alike = vi.fn(async () => true)
    expect((await load(snapshotOf(['b']), alike))!.retried).toEqual([])
    // Turned, the status bar is not where the mask is: not judged.
    expect((await load(snapshotOf(['a', 'b'], 90), alike))!.retried).toEqual([])
    expect(alike).not.toHaveBeenCalled()
  })
})

// P2c, the user's session ff5d3d3c: a menu item's tap did nothing on the replay, where it chose the item when recorded,
// and Match stopped at the step after it. Pressed once more, on evidence, before stopping.
describe('matchRange: a tap that did nothing on the replay', () => {
  const ctap = { ...(tap as object), chrome: () => null } as unknown as Tap
  const shooting = { ...channel, screenshot: async () => new Uint8Array([1]) } as unknown as Channel
  const menuItem = { ...tapStep, point: [0.6, 0.51] } as unknown as RawStep
  const back = { ...tapStep, point: [0.1, 0.09] } as unknown as RawStep
  const run = async (didNothing: boolean, stillDiffers = false) => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
    let asked = 0
    const compare = vi.fn(async (raw: RawStep) => (raw === back && (asked++ === 0 || stillDiffers) ? { diff: 0.2, nowUrl: 'blob:now', masks: [], areas: [], mostly: false, cells: NO_CELLS } : null))
    const tapDidNothing = vi.fn(async () => didNothing)
    const onDiverged = vi.fn(async () => {})
    const watched: number[] = []
    const lease = new PauseLease(ctap)
    // A tapStep first: the first step after the launch is never compared here.
    await matchRange(ctap, shooting, lease, [launchStep, tapStep, menuItem, back], { start: 0, end: 4 }, null,
      { ...hooks(), compare, onDiverged, tapDidNothing, onObserved: (i) => watched.push(i) })
    await lease.stop()
    return { tapDidNothing, onDiverged, watched, taps: log.filter((l) => l === 'replay tap').length }
  }

  it('taps it once more and goes on when the step after it then looks as recorded', async () => {
    const r = await run(true)
    expect(r.tapDidNothing).toHaveBeenCalledWith(menuItem, back, expect.any(Uint8Array), expect.any(Uint8Array), expect.any(Array), expect.any(AbortSignal))
    // tapStep, the menu item, the menu item again, back.
    expect(r.taps).toBe(4)
    expect(r.onDiverged).not.toHaveBeenCalled()
    // The menu item (launch #0, the suite's turn #1, tapStep #2, the item #3) is watched again after its second press.
    expect(r.watched.filter((i) => i === 3)).toHaveLength(2)
  })

  // CodeRabbit on #1433: the screen read after the second press may show the app turned since; the step's point follows.
  it('carries the step after it to the turn the screen read after the second press shows', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
    const upright = { ...back, messages: [], touched: { point: { x: 0.1, y: 0.09 }, moving: false, interfaceTurn: 0 } } as unknown as RawStep
    screen.interfaceTurn = 0
    let asked = 0
    const compare = vi.fn(async (raw: RawStep) => (raw === upright && asked++ === 0 ? { diff: 0.2, nowUrl: 'blob:now', masks: [], areas: [], mostly: false, cells: NO_CELLS } : null))
    const tapDidNothing = vi.fn(async () => { screen.interfaceTurn = 180; return true })
    const lease = new PauseLease(ctap)
    await matchRange(ctap, shooting, lease, [launchStep, tapStep, menuItem, upright], { start: 0, end: 4 }, null, { ...hooks(), compare, onDiverged: vi.fn(async () => {}), tapDidNothing })
    await lease.stop()
    expect(tapDidNothing).toHaveBeenCalled()
    expect((sent.at(-1) as Extract<RawStep, { kind: 'tap' }>).point.map((n) => +n.toFixed(4))).toEqual([0.9, 0.91])
  })

  // Review of P2c's second press: never where Match's own watch saw the first press act, never across another step,
  // and a named tap on its element again or not at all.
  it('does not press again a tap whose effect the tree showed, or one with a step between', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
    const tapDidNothing = vi.fn(async () => true)
    const onDiverged = vi.fn(async () => {})
    let asked = 0
    const compare = vi.fn(async (raw: RawStep) => (raw === back && asked++ === 0 ? { diff: 0.2, nowUrl: 'blob:now', masks: [], areas: [], mostly: false, cells: NO_CELLS } : null))
    const lease = new PauseLease(ctap)
    screen.elements = [{ role: 'text', label: 'Plain', enabled: true, frame: { x: 0.6, y: 0.8, width: 0.2, height: 0.03 } }]
    // The menu item's press chose Blueberry in the tree, whatever the picture says.
    const onStep = (step: { raw: RawStep }) => { if (step.raw === menuItem) screen.elements = [{ role: 'text', label: 'Blueberry Dough', enabled: true, frame: { x: 0.6, y: 0.8, width: 0.3, height: 0.03 } }] }
    await matchRange(ctap, shooting, lease, [launchStep, tapStep, menuItem, back], { start: 0, end: 4 }, null, { ...hooks(), onStep, compare, onDiverged, tapDidNothing })
    expect(tapDidNothing).not.toHaveBeenCalled()
    expect(onDiverged).toHaveBeenCalledTimes(1)
    const swipe = { ...base, kind: 'swipe', from: [0.5, 0.8], to: [0.5, 0.3], durationMs: 300 } as unknown as RawStep
    asked = 0
    await matchRange(ctap, shooting, lease, [launchStep, tapStep, menuItem, swipe, back], { start: 0, end: 5 }, null, { ...hooks(), compare, onDiverged, tapDidNothing })
    await lease.stop()
    expect(tapDidNothing).not.toHaveBeenCalled()
  })

  it('presses a named tap again on its element, through the engine, never at its point', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
    const frame = { x: 0.3, y: 0.49, width: 0.6, height: 0.046 }
    screen.elements = [{ role: 'button', label: 'Blueberry Dough', enabled: true, frame }]
    const named = { ...menuItem, touched: { point: { x: 0.6, y: 0.51 }, moving: false, element: { label: 'Blueberry Dough', traits: 1, frame } } } as unknown as RawStep
    // A second after the menu item, as a person goes back: not a touch made while its screen was still coming.
    const backLater = { ...back, at: menuItem.at + 1_500, endAt: menuItem.at + 1_600 } as RawStep
    let asked = 0
    const compare = vi.fn(async (raw: RawStep) => (raw === backLater && asked++ === 0 ? { diff: 0.2, nowUrl: 'blob:now', masks: [], areas: [], mostly: false, cells: NO_CELLS } : null))
    const lease = new PauseLease(ctap)
    // Pressed again, the engine does not find it: no tap at the recorded point in its place.
    ran.answers = [{ status: 'passed' }, { status: 'failed', failureKind: 'product' }]
    await matchRange(ctap, shooting, lease, [launchStep, tapStep, named, backLater], { start: 0, end: 4 }, null,
      { ...hooks(), compare, onDiverged: vi.fn(async () => {}), tapDidNothing: vi.fn(async () => true) })
    await lease.stop()
    expect(ran.flows.map((f) => (f.steps as Array<{ type: string }>).map((x) => x.type))).toEqual([['tapOn'], ['tapOn']])
    // tapStep and back at their points; the named tap only through the engine, twice.
    expect(log.filter((l) => l === 'replay tap')).toHaveLength(2)
  })

  // #1525: pressed again, a Toggle's tap is the same step, `at` and all — rebuilt from the row's selector, it would press
  // the row's centre, which does nothing.
  it('presses a Toggle\'s tap again with its at', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
    const row = { role: 'switch', label: 'Notifications', identifier: 'form.notify', enabled: true, frame: { x: 0.05, y: 0.49, width: 0.9, height: 0.046 } }
    screen.elements = [row, { role: 'switch', label: '', enabled: true, frame: { x: 0.8, y: 0.49, width: 0.16, height: 0.046 } }]
    const named = { ...menuItem, point: [0.88, 0.51], touched: { point: { x: 0.88, y: 0.51 }, moving: false, element: { identifier: 'form.notify', label: 'Notifications', traits: 1, frame: row.frame } } } as unknown as RawStep
    const backLater = { ...back, at: menuItem.at + 1_500, endAt: menuItem.at + 1_600 } as RawStep
    let asked = 0
    const compare = vi.fn(async (raw: RawStep) => (raw === backLater && asked++ === 0 ? { diff: 0.2, nowUrl: 'blob:now', masks: [], areas: [], mostly: false, cells: NO_CELLS } : null))
    const lease = new PauseLease(ctap)
    await matchRange(ctap, shooting, lease, [launchStep, tapStep, named, backLater], { start: 0, end: 4 }, null,
      { ...hooks(), compare, onDiverged: vi.fn(async () => {}), tapDidNothing: vi.fn(async () => true) })
    await lease.stop()
    expect(ran.flows.map((f) => f.steps)).toEqual([
      [expect.objectContaining({ type: 'tapOn', inElement: { role: 'switch' } })],
      [expect.objectContaining({ type: 'tapOn', inElement: { role: 'switch' } })],
    ])
  })

  it('judges "did nothing" only on both pictures: unchanged on the replay, changed when recorded', async () => {
    const { tapDidNothing } = await import('@/lib/flowCapture/screenCompare')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('x'))
    const bytes = new Uint8Array([1])
    const judge = (replayed: number | null, recorded: number | null, urls: [string | null, string | null] = ['/a', '/b']) => {
      let n = 0
      return tapDidNothing(urls[0], urls[1], bytes, bytes, [], undefined, async () => (n++ === 0 ? replayed : recorded))
    }
    expect(await judge(0, 0.05)).toBe(true)
    expect(await judge(0.001, 0.05)).toBe(false)
    expect(await judge(0, 0)).toBe(false)
    expect(await judge(0, null)).toBe(false)
    expect(await judge(null, 0.05)).toBe(false)
    expect(await judge(0, 0.05, [null, '/b'])).toBe(false)
    vi.restoreAllMocks()
  })

  // CodeRabbit on #1171: the wait before judging can be when a late effect lands; the step is compared again then.
  it('goes on without pressing when the screen came right during the wait, stops when it still differs', async () => {
    const late = await run(false)
    expect(late.taps).toBe(3)
    expect(late.onDiverged).not.toHaveBeenCalled()
    log.length = 0
    const r = await run(false, true)
    expect(r.taps).toBe(3)
    expect(r.onDiverged).toHaveBeenCalledTimes(1)
    log.length = 0
    const again = await run(true, true)
    // Once only: pressed again a single time, then the stop.
    expect(again.taps).toBe(4)
    expect(again.onDiverged).toHaveBeenCalledTimes(1)
  })
})

// Record-time observation (P2b): a tap the app named is replayed on that element through the engine, wherever the list
// now puts it; a tap that only stopped a moving list is not compared.
describe('matchRange with the app\'s touch reports', () => {
  // The picture's masks read the chrome for the turn: none here.
  const ctap = { ...(tap as object), chrome: () => null } as unknown as Tap
  const frame = { x: 0.1, y: 0.3, width: 0.4, height: 0.06 }
  const orders = { role: 'button', label: 'New Orders', enabled: true, frame }
  const named = { ...tapStep, point: [0.3, 0.33], touched: { point: { x: 0.3, y: 0.33 }, moving: false, element: { label: 'New Orders', traits: 1, frame } } } as unknown as RawStep
  const swipeUp = { ...base, kind: 'swipe', from: [0.5, 0.8], to: [0.5, 0.3], durationMs: 300 } as unknown as RawStep
  const compareHooks = () => {
    const compare = vi.fn(async (_raw: RawStep, _masks: unknown[]) => null)
    return { compare, h: { ...hooks(), compare, onDiverged: vi.fn(async () => {}) } }
  }
  const flowsAsSteps = () => ran.flows.map((f) => (f.steps as Array<{ type: string; direction?: string }>).map((x) => x.direction ? `${x.type} ${x.direction}` : x.type))
  // A step first after the launch is never compared here (the mock holds the range sideways, and the turn the replay
  // puts in leaves that step's screen unlike the recording's): a `tapStep` takes that place, and the next one is the
  // control that is compared.

  it('taps the named element through the engine, not the recorded point, and judges it by the element, not the picture', async () => {
    screen.elements = [orders]
    const { compare, h } = compareHooks()
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, named], { start: 0, end: 4 }, null, h)
    await lease.stop()
    expect(flowsAsSteps()).toEqual([['tapOn']])
    expect(log.filter((l) => l.startsWith('replay'))).toEqual(['replay launch', 'replay tap', 'replay tap'])
    expect(compare.mock.calls.map((c) => c[0])).toEqual([tapStep])
    expect((h.onStep.mock.calls.at(-1) as unknown as [{ step: unknown }])[0].step).toMatchObject({ type: 'tapOn' })
  })

  // E2E 12-21 (iOS 26.5, sample-swiftui): the app reports a Toggle's row, the nearest button around the touch, whose
  // centre does nothing. The switch the touch went down on, which runs 2 pt past the row, is tapped with `at`, on its
  // element as any tap the app reported is (#1525): a point replay after a fling put another row's switch under it.
  describe('a tap the app reported on a Toggle\'s row', () => {
    const H = 28 / 874
    const y0 = 208 / 874
    const rowAt = (id: string, y: number) => [
      { role: 'switch', label: id, identifier: id, enabled: true, frame: { x: 20 / 402, y, width: 362 / 402, height: H } },
      { role: 'switch', label: '', enabled: true, frame: { x: 321 / 402, y, width: 63 / 402, height: H } },
    ]
    const onRow = (point: [number, number], reported: [number, number] = point) => ({ ...tapStep, point, touched: { point: { x: reported[0], y: reported[1] }, moving: false, element: { identifier: 'form.notify', label: 'form.notify', traits: 1, frame: { x: 20 / 402, y: y0, width: 362 / 402, height: H } } } }) as unknown as RawStep
    const lastTap = () => ran.flows.at(-1)!.steps.at(-1)
    const run = async (steps: RawStep[]) => {
      const { h } = compareHooks()
      const lease = new PauseLease(ctap)
      await matchRange(ctap, channel, lease, steps, { start: 0, end: steps.length }, null, h)
      await lease.stop()
      return h
    }

    it('taps the row with at, through the engine, and records the step so', async () => {
      screen.elements = rowAt('form.notify', y0)
      const h = await run([launchStep, tapStep, tapStep, onRow([0.87, y0 + H / 2])])
      expect(flowsAsSteps()).toEqual([['tapOn']])
      expect(lastTap()).toEqual({ type: 'tapOn', selector: { text: 'form.notify' }, inElement: { role: 'switch' } })
      expect((h.onStep.mock.calls.at(-1) as unknown as [{ step: unknown }])[0].step).toMatchObject({ type: 'tapOn', inElement: { role: 'switch' } })
      // CodeRabbit on #1528: the point form a name holding a secret falls back to, as `matchStep` keeps it.
      expect((h.onStep.mock.calls.at(-1) as unknown as [{ unnamed: unknown }])[0].unnamed).toEqual({ type: 'tapPoint', at: [0.87, Math.round((y0 + H / 2) * 1e4) / 1e4] })
    })

    it('finds the row where a fling left it, two rows over, and not the row now under the point', async () => {
      screen.elements = [...rowAt('form.notify', y0 - 2 * H), ...rowAt('form.other', y0)]
      await run([launchStep, tapStep, swipeUp, onRow([0.87, y0 + H / 2])])
      expect(lastTap()).toEqual({ type: 'tapOn', selector: { text: 'form.notify' }, inElement: { role: 'switch' } })
    })

    // An Android report's point is in the device's portrait space, the tree's frames as drawn: the touch is placed by
    // the step's own point, as `matchStep` reads it.
    it('places the touch by the step\'s point, not the report\'s', async () => {
      screen.elements = rowAt('form.notify', y0)
      await run([launchStep, tapStep, tapStep, onRow([0.87, y0 + H / 2], [0.2, y0 + H / 2])])
      expect(lastTap()).toMatchObject({ inElement: { role: 'switch' } })
    })

    it('searches for a row the list has carried off the screen, and taps it with at', async () => {
      screen.elements = rowAt('form.notify', 1.2)
      await run([launchStep, tapStep, swipeUp, onRow([0.87, y0 + H / 2])])
      expect(flowsAsSteps().at(-1)).toEqual(['scroll down', 'tapOn'])
      expect(lastTap()).toEqual({ type: 'tapOn', selector: { text: 'form.notify' }, inElement: { role: 'switch' } })
    })

    // #1527: a row the tree did not hold (Android prunes rows off the screen) is judged again once the search brought it
    // on, and its switch tapped with `at`; before, the search tapped the row's centre.
    it('judges a row the tree did not hold again once the search brought it on, and taps its switch with at', async () => {
      screen.elements = [{ role: 'cell', label: 'Inbox', enabled: true, frame: { x: 0, y: 0.5, width: 1, height: 0.06 } }]
      ran.beforeRun = () => { if (ran.flows.at(-1)!.steps.some((x) => (x as { type: string }).type === 'scroll')) screen.elements = rowAt('form.notify', y0) }
      const h = await run([launchStep, tapStep, swipeUp, onRow([0.87, y0 + H / 2])])
      expect(flowsAsSteps().slice(-2)).toEqual([['scroll down'], ['tapOn']])
      expect(lastTap()).toEqual({ type: 'tapOn', selector: { text: 'form.notify' }, inElement: { role: 'switch' } })
      expect((h.onStep.mock.calls.at(-1) as unknown as [{ step: unknown; tree: unknown[] }])[0]).toMatchObject({ step: { inElement: { role: 'switch' } }, tree: [{ identifier: 'form.notify' }, { role: 'switch', label: '' }] })
    })

    // Review of #1527: Edit draws the step's elements on the step's picture, so the picture is of the screen it was
    // named on, after the search.
    it('pictures the step on the screen the search brought, where it was judged again', async () => {
      const sized: number[] = []
      vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => `blob:${b.size}`, revokeObjectURL: () => {} }))
      let scrolled = false
      const shooting = { ...channel, screenshot: async () => new Uint8Array(scrolled ? [2, 2] : [1]) } as unknown as Channel
      screen.elements = [{ role: 'cell', label: 'Inbox', enabled: true, frame: { x: 0, y: 0.5, width: 1, height: 0.06 } }]
      ran.beforeRun = () => { if (ran.flows.at(-1)!.steps.some((x) => (x as { type: string }).type === 'scroll')) { scrolled = true; screen.elements = rowAt('form.notify', y0) } }
      const { h } = compareHooks()
      const lease = new PauseLease(ctap)
      await matchRange(ctap, shooting, lease, [launchStep, tapStep, swipeUp, onRow([0.87, y0 + H / 2])], { start: 0, end: 4 }, null, h)
      await lease.stop()
      sized.push(...h.onStep.mock.calls.map((c) => Number(String((c as unknown[])[1]).slice(5))))
      expect(sized.at(-1)).toBe(2)
    })

    it('keeps an ordinary reported tap as it was when the search brought its row on', async () => {
      const reply = { role: 'cell', label: 'Reply', enabled: true, frame: { x: 0, y: 0.5, width: 1, height: 0.06 } }
      screen.elements = []
      ran.beforeRun = () => { if (ran.flows.at(-1)!.steps.some((x) => (x as { type: string }).type === 'scroll')) screen.elements = [reply] }
      const onReply = { ...tapStep, point: [0.5, 0.53], touched: { point: { x: 0.5, y: 0.53 }, moving: false, element: { label: 'Reply', traits: 1, frame: reply.frame } } } as unknown as RawStep
      const h = await run([launchStep, tapStep, swipeUp, onReply])
      expect(lastTap()).toEqual({ type: 'tapOn', selector: { label: 'Reply', exact: true, role: 'button' } })
      // Named on the screen read before it, as before #1527 (review of #1527).
      expect((h.onStep.mock.calls.at(-1) as unknown as [{ tree: unknown[] }])[0].tree).toEqual([])
    })

    // Review of #1525: an ordinary tap off the screen is searched for by the report's name, never by an index the tree
    // counted over rows the list scrolled past.
    it('searches for an ordinary reported row off the screen by the report\'s name, not an index', async () => {
      const reply = (y: number) => ({ role: 'cell', label: 'Reply', enabled: true, frame: { x: 0, y, width: 1, height: 0.06 } })
      screen.elements = [reply(-0.4), reply(1.3), { role: 'cell', label: 'Inbox', enabled: true, frame: { x: 0, y: 0.5, width: 1, height: 0.06 } }]
      const onReply = { ...tapStep, point: [0.5, 0.63], touched: { point: { x: 0.5, y: 0.63 }, moving: false, element: { label: 'Reply', traits: 1, frame: { x: 0, y: 0.6, width: 1, height: 0.06 } } } } as unknown as RawStep
      await run([launchStep, tapStep, swipeUp, onReply])
      // The search and the tap run apart, so the tap can be judged again on the screen the search brought (#1527).
      const steps = ran.flows.slice(-2).flatMap((f) => f.steps) as Array<{ type: string; until?: { index?: number }; selector?: { index?: number } }>
      expect(steps.map((x) => x.type)).toEqual(['scroll', 'tapOn'])
      expect(steps[0]!.until?.index).toBeUndefined()
      expect(steps[1]!.selector?.index).toBeUndefined()
    })

    it('replays it at its point when the switch cannot be named in the row', async () => {
      screen.elements = [...rowAt('form.notify', y0), { role: 'button', label: 'Info', identifier: 'info', enabled: true, frame: { x: 30 / 402, y: y0, width: 20 / 402, height: H } }]
      await run([launchStep, tapStep, tapStep, onRow([0.87, y0 + H / 2])])
      expect(flowsAsSteps()).toEqual([])
      expect(log.filter((l) => l.startsWith('replay'))).toEqual(['replay launch', 'replay tap', 'replay tap', 'replay tap'])
    })
  })

  // A caption or an icon inside a reported cell is not a control: the cell, as the report says, is what was touched.
  it('still taps a reported cell by its element when the touch went down on its caption', async () => {
    const cell = { role: 'cell', label: 'Settings', identifier: 'row.settings', enabled: true, frame: { x: 0, y: 0.3, width: 1, height: 0.08 } }
    const caption = { role: 'text', label: '$12.99', enabled: true, frame: { x: 0.7, y: 0.32, width: 0.2, height: 0.04 } }
    screen.elements = [cell, caption]
    const onCaption = { ...tapStep, point: [0.8, 0.34], touched: { point: { x: 0.8, y: 0.34 }, moving: false, element: { identifier: 'row.settings', label: 'Settings', traits: 1, frame: cell.frame } } } as unknown as RawStep
    const { h } = compareHooks()
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, onCaption], { start: 0, end: 4 }, null, h)
    await lease.stop()
    expect(flowsAsSteps()).toEqual([['tapOn']])
  })

  // CodeRabbit on #1433: a screen read again once it came late may show the app turned since the search; the step is
  // asked about and matched at that turn, not at the one read before the search.
  it('matches a named tap the search missed at the turn the late screen shows', async () => {
    screen.elements = [orders]
    ran.answers = [{ status: 'failed', failureKind: 'product' }]
    let lateShown = false
    const compare = vi.fn(async (s: RawStep) => {
      if (s !== named) return null
      if (!lateShown) { lateShown = true; return { diff: 0.2, nowUrl: 'blob:x', masks: [], areas: [], mostly: false, cells: NO_CELLS } }
      screen.interfaceTurn = 90
      return null
    })
    const h = { ...hooks(), compare, onDiverged: vi.fn(async () => {}), lookAgain: { forMs: 200, everyMs: 10 } }
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, named], { start: 0, end: 4 }, null, h)
    await lease.stop()
    expect(lateShown).toBe(true)
    expect(matchedWith.at(-1)).toMatchObject({ interfaceTurn: 90 })
  })

  // Part (d): a doubled tap's second touch is recorded on the screen before the first acted; the replay waits for that
  // screen, so they never match. Match does what the recording's touch did instead of stopping.
  describe('a tap made while the screen was still changing', () => {
    const first = { ...tapStep, at: 1_000, endAt: 1_100, touched: { point: { x: 0.3, y: 0.66 }, moving: false, element: { label: 'Active', traits: 1 }, tapCount: 1 } } as unknown as RawStep
    const second = (touched?: object) => ({ ...tapStep, at: 1_250, endAt: 1_350, ...(touched ? { touched: { point: { x: 0.3, y: 0.66 }, moving: false, ...touched } } : {}) }) as unknown as RawStep
    const run = async (steps: RawStep[], differs: (s: RawStep) => boolean, putBack?: ReadonlySet<number>) => {
      screen.elements = []
      const compare = vi.fn(async (s: RawStep) => (differs(s) ? { diff: 0.2, nowUrl: 'blob:x', masks: [], areas: [], mostly: false, cells: NO_CELLS } : null))
      const h = { ...hooks(), compare, onDiverged: vi.fn(async () => {}), lookAgain: { forMs: 200, everyMs: 10 }, ...(putBack ? { putBack } : {}) }
      const lease = new PauseLease(ctap)
      const matched = await matchRange(ctap, channel, lease, steps, { start: 0, end: steps.length }, null, h)
      await lease.stop()
      return { h, matched, compare }
    }

    it('is not sent when the app did nothing with it, and goes to the review of taps it ignored', async () => {
      const s2 = second({ tapCount: 2, element: { label: 'Active', traits: 1 }, acted: false })
      const { h, matched, compare } = await run([launchStep, tapStep, first, s2], (s) => s === s2)
      expect(h.onDiverged).not.toHaveBeenCalled()
      // One look, no waiting: the screen it was recorded on is not coming back.
      expect(compare.mock.calls.filter((c) => c[0] === s2)).toHaveLength(1)
      expect(log.filter((l) => l === 'replay tap')).toHaveLength(2)
      // Matched, not skipped: the review of taps the app ignored (`noResponseTaps`) offers it, left out by default.
      expect(matched.at(-1)!.raw).toBe(s2)
      expect(matched.at(-1)!.skipped).toBeUndefined()
    })

    // Design review of (c): what Continue anyway set aside must not turn the rule off, or the tap would be sent.
    it('is not sent when an earlier stop set its screen aside either', async () => {
      const s2 = second({ tapCount: 2, element: { label: 'Active', traits: 1 }, acted: false })
      const carried = vi.fn(async () => 'skip' as const)
      screen.elements = []
      const compare = vi.fn(async (s: RawStep) => (s === s2 ? { diff: 0.2, nowUrl: 'blob:x', masks: [], areas: [], mostly: false, cells: NO_CELLS } : null))
      const lease = new PauseLease(ctap)
      await matchRange(ctap, channel, lease, [launchStep, tapStep, first, s2], { start: 0, end: 4 }, null, { ...hooks(), compare, carried, onDiverged: vi.fn(async () => {}) })
      await lease.stop()
      expect(log.filter((l) => l === 'replay tap')).toHaveLength(2)
      expect(carried).not.toHaveBeenCalled()
    })

    // CodeRabbit on #1228: a tap the person put back after it was left out (#1170) is asked to be replayed.
    it('is sent all the same when the person put it back', async () => {
      const s2 = second({ tapCount: 2, element: { label: 'Active', traits: 1 }, acted: false })
      const { matched } = await run([launchStep, tapStep, first, s2], (s) => s === s2, new Set([3]))
      expect(log.filter((l) => l === 'replay tap')).toHaveLength(3)
      expect(matched.at(-1)!.raw).toBe(s2)
    })

    it('is replayed without stopping when the app acted on it', async () => {
      const s2 = second({ tapCount: 2, element: { label: 'Active', traits: 1 }, acted: true })
      const { h, matched } = await run([launchStep, tapStep, first, s2], (s) => s === s2)
      expect(h.onDiverged).not.toHaveBeenCalled()
      expect(log.filter((l) => l === 'replay tap')).toHaveLength(3)
      expect(matched.at(-1)!.fragile).not.toBe('mid-transition')
    })

    it('is replayed and marked fragile when nothing says what it did (no report, as on React Native)', async () => {
      const s2 = second()
      const { h, matched } = await run([launchStep, tapStep, first, s2], (s) => s === s2)
      expect(h.onDiverged).not.toHaveBeenCalled()
      expect(log.filter((l) => l === 'replay tap')).toHaveLength(3)
      expect(matched.at(-1)!.fragile).toBe('mid-transition')
    })

    it('is left alone when it looks as recorded', async () => {
      const s2 = second({ tapCount: 2, element: { label: 'Active', traits: 1 }, acted: false })
      const { matched } = await run([launchStep, tapStep, first, s2], () => false)
      expect(log.filter((l) => l === 'replay tap')).toHaveLength(3)
      expect(matched.at(-1)!.fragile).toBeUndefined()
    })

    it('is sent and marked when it comes right before typing, which the review never offers', async () => {
      const s2 = second({ tapCount: 2, element: { label: 'Active', traits: 1 }, acted: false })
      const typed = { ...textStep, at: 3_000, endAt: 3_000 } as unknown as RawStep
      const { h, matched } = await run([launchStep, tapStep, first, s2, typed], (s) => s === s2)
      expect(h.onDiverged).not.toHaveBeenCalled()
      expect(log.filter((l) => l === 'replay tap')).toHaveLength(3)
      expect(matched.find((m) => m.raw === s2)!.fragile).toBe('mid-transition')
    })

    it('leaves the tap before it to be pressed again by the step after it', async () => {
      const s2 = second({ tapCount: 2, element: { label: 'Active', traits: 1 }, acted: false })
      const next = { ...tapStep, point: [0.8, 0.2], at: 4_000, endAt: 4_100 } as unknown as RawStep
      screen.elements = []
      const compare = vi.fn(async (s: RawStep) => (s === s2 || s === next ? { diff: 0.2, nowUrl: 'blob:x', masks: [], areas: [], mostly: false, cells: NO_CELLS } : null))
      const tapDidNothing = vi.fn(async () => false)
      const shot = { ...channel, screenshot: async () => new Uint8Array([1]) } as unknown as Channel
      vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
      const lease = new PauseLease(ctap)
      await matchRange(ctap, shot, lease, [launchStep, tapStep, first, s2, next], { start: 0, end: 5 }, null,
        { ...hooks(), compare, onDiverged: vi.fn(async () => {}), tapDidNothing, lookAgain: { forMs: 0, everyMs: 0 } })
      await lease.stop()
      expect(tapDidNothing).toHaveBeenCalledTimes(1)
      expect((tapDidNothing.mock.calls[0] as unknown[])[0]).toBe(first)
    })

    // CodeRabbit on #1176: the tap pressed again is watched again, though the unsent one's iteration closed no watch.
    it('watches the tap before it again when the step after presses it once more', async () => {
      const s2 = second({ tapCount: 2, element: { label: 'Active', traits: 1 }, acted: false })
      const next = { ...tapStep, point: [0.8, 0.2], at: 4_000, endAt: 4_100 } as unknown as RawStep
      screen.elements = []
      let asked = 0
      const compare = vi.fn(async (s: RawStep) => (s === s2 || (s === next && asked++ === 0) ? { diff: 0.2, nowUrl: 'blob:x', masks: [], areas: [], mostly: false, cells: NO_CELLS } : null))
      const shot = { ...channel, screenshot: async () => new Uint8Array([1]) } as unknown as Channel
      vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
      const watched: number[] = []
      const lease = new PauseLease(ctap)
      await matchRange(ctap, shot, lease, [launchStep, tapStep, first, s2, next], { start: 0, end: 5 }, null,
        { ...hooks(), compare, onDiverged: vi.fn(async () => {}), tapDidNothing: vi.fn(async () => true), onObserved: (i) => watched.push(i) })
      await lease.stop()
      // Launch #0, the suite's turn #1, tapStep #2, `first` #3: watched after its press and after its second.
      expect(watched.filter((i) => i === 3)).toHaveLength(2)
    })

    it('is sent and marked when a keyboard toggle comes between it and typing', async () => {
      const s2 = second({ tapCount: 2, element: { label: 'Active', traits: 1 }, acted: false })
      const toggle = { ...tapStep, kind: 'keyboardToggle', at: 2_000, endAt: 2_000 } as unknown as RawStep
      const typed = { ...textStep, at: 3_000, endAt: 3_000 } as unknown as RawStep
      const { matched } = await run([launchStep, tapStep, first, s2, toggle, typed], (s) => s === s2)
      expect(log.filter((l) => l === 'replay tap')).toHaveLength(3)
      expect(matched.find((m) => m.raw === s2)!.fragile).toBe('mid-transition')
    })

    it('still stops on an unnamed tap a key away, as on a keypad the app names nothing on', async () => {
      const key2 = { ...second({ tapCount: 1 }), point: [0.62, 0.5] } as unknown as RawStep
      const { h } = await run([launchStep, tapStep, first, key2], (s) => s === key2)
      expect(h.onDiverged).toHaveBeenCalledTimes(1)
    })

    it('is not sent when it was named but could not be tapped on the new screen, and the app did nothing with it', async () => {
      const s2 = second({ tapCount: 2, element: { label: 'Active', traits: 1 }, acted: false })
      screen.elements = [{ role: 'button', label: 'Active', enabled: true, frame: { x: 0.2, y: 0.64, width: 0.3, height: 0.05 } }]
      ran.answers = [{ status: 'failed', failureKind: 'product' }]
      const compare = vi.fn(async (s: RawStep) => (s === s2 ? { diff: 0.2, nowUrl: 'blob:x', masks: [], areas: [], mostly: false, cells: NO_CELLS } : null))
      const h = { ...hooks(), compare, onDiverged: vi.fn(async () => {}), lookAgain: { forMs: 200, everyMs: 10 } }
      const lease = new PauseLease(ctap)
      await matchRange(ctap, channel, lease, [launchStep, tapStep, first, s2], { start: 0, end: 4 }, null, h)
      await lease.stop()
      expect(h.onDiverged).not.toHaveBeenCalled()
      // The launch and the two taps before it at their points; the named one tried through the engine only.
      expect(log.filter((l) => l === 'replay tap')).toHaveLength(2)
    })

    it('still stops on a deliberate tap made a second later', async () => {
      const late = { ...second({ tapCount: 1 }), at: 2_500, endAt: 2_600 } as unknown as RawStep
      const { h } = await run([launchStep, tapStep, first, late], (s) => s === late)
      expect(h.onDiverged).toHaveBeenCalledTimes(1)
    })
  })

  // The screen a step is about to act on can still be on its way (a login's answer drawn ~1 s after the spinner, a
  // splash before the first screen): looked at again until it matches the recording, and only then judged.
  describe('a screen that is late', () => {
    const quick = { forMs: 200, everyMs: 10 }
    const late = (n: number) => ({ diff: 0.2, nowUrl: `blob:now${n}`, masks: [], areas: [], mostly: false, cells: NO_CELLS })

    it('goes on without stopping when the screen comes to match while it looks again', async () => {
      screen.elements = []
      const answers = [late(1), late(2), null]
      const compare = vi.fn(async () => answers.shift() ?? null)
      const onDiverged = vi.fn(async () => {})
      const lease = new PauseLease(ctap)
      await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep], { start: 0, end: 3 }, null, { ...hooks(), compare, onDiverged, lookAgain: quick })
      await lease.stop()
      expect(onDiverged).not.toHaveBeenCalled()
      expect(compare).toHaveBeenCalledTimes(3)
      expect(log.filter((l) => l.startsWith('replay'))).toEqual(['replay launch', 'replay tap', 'replay tap'])
    })

    it('stops on the last picture when the screen never comes to match in the wait, and lets the others go', async () => {
      screen.elements = []
      let n = 0
      const compare = vi.fn(async () => late(++n))
      const shown: string[] = []
      const onDiverged = vi.fn(async (_i: number, d: { nowUrl: string }) => { shown.push(d.nowUrl) })
      const revoked = vi.spyOn(URL, 'revokeObjectURL')
      const lease = new PauseLease(ctap)
      await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep], { start: 0, end: 3 }, null, { ...hooks(), compare, onDiverged, lookAgain: quick })
      await lease.stop()
      expect(onDiverged).toHaveBeenCalledTimes(1)
      expect(compare.mock.calls.length).toBeGreaterThan(2)
      expect(shown).toEqual([`blob:now${n}`])
      // Every picture but the one shown is let go.
      expect(revoked.mock.calls.map((c) => c[0]).sort()).toEqual(Array.from({ length: n - 1 }, (_v, i) => `blob:now${i + 1}`).sort())
      revoked.mockRestore()
    })

    it('reads the screen again once it came to match, and taps the element it now names', async () => {
      // Read while the spinner turned: the button the person tapped is not there yet.
      screen.elements = []
      const answers: Array<ReturnType<typeof late> | null> = [null, late(1)]
      const compare = vi.fn(async () => {
        const a = answers.shift()
        // The answer is drawn: the next read finds the button.
        if (a === undefined) { screen.elements = [orders]; return null }
        return a
      })
      const h = { ...hooks(), compare, onDiverged: vi.fn(async () => {}), lookAgain: quick }
      const lease = new PauseLease(ctap)
      await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, named], { start: 0, end: 4 }, null, h)
      await lease.stop()
      expect(h.onDiverged).not.toHaveBeenCalled()
      expect(flowsAsSteps()).toEqual([['tapOn']])
      expect(log.filter((l) => l.startsWith('replay'))).toEqual(['replay launch', 'replay tap', 'replay tap'])
    })

    it('replays nothing more when the run is stopped while it looks again', async () => {
      screen.elements = []
      const controller = new AbortController()
      let looks = 0
      const compare = vi.fn(async () => { if (++looks === 2) controller.abort(); return late(looks) })
      const onDiverged = vi.fn(async () => {})
      const revoked = vi.spyOn(URL, 'revokeObjectURL')
      const run = matchRange(ctap, channel, new PauseLease(ctap), [launchStep, tapStep, tapStep], { start: 0, end: 3 }, null,
        { onStep: vi.fn(), signal: controller.signal, compare, onDiverged, lookAgain: { forMs: 5_000, everyMs: 10 } })
      await expect(run).rejects.toThrow()
      expect(onDiverged).not.toHaveBeenCalled()
      expect(log.filter((l) => l === 'replay tap')).toHaveLength(1)
      // Both pictures it held when stopped are let go.
      expect(revoked.mock.calls.map((c) => c[0]).sort()).toEqual(['blob:now1', 'blob:now2'])
      revoked.mockRestore()
    })

    it('keeps looking past a look that fails, and stops on the picture it had when none comes to match', async () => {
      screen.elements = []
      let n = 0
      const compare = vi.fn(async () => { if (++n === 1) return late(1); throw new Error('thumbnail 404') })
      const shown: string[] = []
      const onDiverged = vi.fn(async (_i: number, d: { nowUrl: string }) => { shown.push(d.nowUrl) })
      const lease = new PauseLease(ctap)
      await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep], { start: 0, end: 3 }, null, { ...hooks(), compare, onDiverged, lookAgain: quick })
      await lease.stop()
      expect(shown).toEqual(['blob:now1'])
    })

    it('watches the tap before it again, to the screen that came', async () => {
      screen.elements = []
      const alert = { role: 'button', label: 'OK', enabled: true, frame }
      const answers: Array<ReturnType<typeof late> | null> = [null, late(1)]
      const compare = vi.fn(async () => {
        const a = answers.shift()
        if (a === undefined) { screen.elements = [alert]; return null }
        return a
      })
      const onAfter = vi.fn()
      const lease = new PauseLease(ctap)
      await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, tapStep], { start: 0, end: 4 }, null,
        { ...hooks(), compare, onDiverged: vi.fn(async () => {}), onAfter, lookAgain: quick })
      await lease.stop()
      // The second tap's screen: first the one read while it was late, then the one that came.
      // Index 3: the turn the replay puts in and the launch come first.
      const second = onAfter.mock.calls.filter((c) => c[0] === 3).map((c) => (c[1] as { tree: unknown[] }).tree)
      expect(second).toEqual([[], [alert]])
    })

    it('reads the screen again before replaying at its point a named tap it could not find, once the screen came', async () => {
      screen.elements = []
      ran.answers = [{ status: 'failed', failureKind: 'product' }, { status: 'failed', failureKind: 'product' }]
      const came = { role: 'text', label: 'Signed in', enabled: true, frame }
      const answers: Array<ReturnType<typeof late> | null> = [null, late(1)]
      const compare = vi.fn(async () => {
        const a = answers.shift()
        if (a === undefined) { screen.elements = [came]; return null }
        return a
      })
      trackShots.on = true
      const lease = new PauseLease(ctap)
      await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, swipeUp, named], { start: 0, end: 5 }, null,
        { ...hooks(), compare, onDiverged: vi.fn(async () => {}), lookAgain: quick })
      await lease.stop()
      expect(log.filter((l) => l.startsWith('replay')).at(-1)).toBe('replay tap')
      expect((matchedWith.at(-1) as { tree: unknown[] }).tree).toEqual([came])
      // …and pictured again: the picture taken before shows the screen that was late.
      const lastTap = seq.lastIndexOf('replay tap')
      expect(seq.slice(seq.lastIndexOf('settle', lastTap), lastTap)).toEqual(['settle', 'shot'])
    })

    it('reads nothing again when the screen matched at the first look', async () => {
      screen.elements = []
      const { compare, h } = compareHooks()
      const lease = new PauseLease(ctap)
      await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep], { start: 0, end: 3 }, null, { ...h, lookAgain: quick })
      await lease.stop()
      expect(compare).toHaveBeenCalledTimes(1)
      // One read before each tap and the one after the last: none more.
      expect(seq.filter((s) => s === 'settle')).toHaveLength(3)
    })
  })

  it('scrolls the way the swipe before it went, then back the other way, when the element is off the screen', async () => {
    screen.elements = []
    ran.answers = [{ status: 'failed', failureKind: 'product' }]
    const { compare, h } = compareHooks()
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, swipeUp, named], { start: 0, end: 5 }, null, h)
    await lease.stop()
    expect(flowsAsSteps()).toEqual([['scroll down'], ['scroll up'], ['tapOn']])
    expect(log.filter((l) => l.startsWith('replay'))).toEqual(['replay launch', 'replay tap', 'replay tap', 'replay swipe'])
    // How far the swipe carried the list is not compared: the tap after it finds its element wherever it is.
    expect(compare.mock.calls.map((c) => c[0])).toEqual([tapStep])
  })

  // #1218: the way to search is the swipe's in pixels too. On a sideways screen 0.4 across and 0.32 down leans ~20°:
  // in fractions it read as slanted, and the off-screen element was tapped at its point with no search.
  it('scrolls the way a leaning swipe on a sideways screen went', async () => {
    screen.elements = []
    screen.aspect = 0.45
    ran.answers = [{ status: 'failed', failureKind: 'product' }]
    const leaning = { ...swipeUp, from: [0.7, 0.66], to: [0.3, 0.34] } as unknown as RawStep
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, leaning, named], { start: 0, end: 5 }, null, compareHooks().h)
    await lease.stop()
    expect(flowsAsSteps()).toEqual([['scroll right'], ['scroll left'], ['tapOn']])
  })

  // P4: Android reports touches too, and in body mode a sideways device's points are the frame's; scrolled in the frame's
  // own directions, the search went across the list.
  it('scrolls the way an Android swipe went on the screen, not in the frame it was sent in', async () => {
    screen.elements = []
    ran.answers = [{ status: 'failed', failureKind: 'product' }]
    // The channel's chrome, which follows the relay; the viewer's (a render behind) still says upright.
    const chromeSpy = vi.spyOn(channel, 'chrome').mockResolvedValue({ streamRotation: 90 } as never)
    const sideways = { ...(tap as object), platform: 'android', chrome: () => null } as unknown as Tap
    // Leftward in a frame turned a quarter from the screen: up the screen.
    const swipe = { ...base, kind: 'swipe', from: [0.8, 0.5], to: [0.3, 0.5], space: 'frame', durationMs: 300 } as unknown as RawStep
    const lease = new PauseLease(sideways)
    await matchRange(sideways, channel, lease, [launchStep, tapStep, tapStep, swipe, named], { start: 0, end: 5 }, null, compareHooks().h)
    await lease.stop()
    chromeSpy.mockRestore()
    expect(flowsAsSteps()).toEqual([['scroll down'], ['scroll up'], ['tapOn']])
  })

  // Review of P4: off the frame's middle, an unturned point falls outside the band `scroll` takes, and the swipe was
  // compared by its picture, which a fling's length makes differ.
  it('does not compare an Android swipe before a named tap by the frame it was sent in', async () => {
    screen.elements = [orders]
    // The channel's chrome, which follows the relay; the viewer's (a render behind) still says upright.
    const chromeSpy = vi.spyOn(channel, 'chrome').mockResolvedValue({ streamRotation: 90 } as never)
    const sideways = { ...(tap as object), platform: 'android', chrome: () => null } as unknown as Tap
    const swipe = { ...base, kind: 'swipe', from: [0.8, 0.75], to: [0.3, 0.75], space: 'frame', durationMs: 300 } as unknown as RawStep
    const { compare, h } = compareHooks()
    const lease = new PauseLease(sideways)
    await matchRange(sideways, channel, lease, [launchStep, tapStep, tapStep, swipe, named], { start: 0, end: 5 }, null, h)
    await lease.stop()
    chromeSpy.mockRestore()
    expect(compare.mock.calls.map((c) => c[0])).not.toContain(swipe)
  })

  it('falls back to the picture and the recorded point when the element is found neither way', async () => {
    screen.elements = []
    ran.answers = [{ status: 'failed', failureKind: 'product' }, { status: 'failed', failureKind: 'product' }]
    const { compare, h } = compareHooks()
    trackShots.on = true
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, swipeUp, named], { start: 0, end: 5 }, null, h)
    await lease.stop()
    expect(log.filter((l) => l.startsWith('replay'))).toEqual(['replay launch', 'replay tap', 'replay tap', 'replay swipe', 'replay tap'])
    expect(compare.mock.calls.map((c) => c[0])).toEqual([tapStep, named])
    // The search moved the screen: it is read again before the point is replayed on it.
    // …and pictured again for the step: the picture taken before the search shows a screen it moved.
    const last = seq.lastIndexOf('replay tap')
    expect(seq.slice(last - 3, last + 1)).toEqual(['shot', 'settle', 'shot', 'replay tap'])
  })

  // CodeRabbit on #1433: the screen the search left may show the app turned since; the point it falls back to follows.
  it('carries the point it falls back to the turn the screen the search left shows', async () => {
    const upright = { ...(named as object), messages: [], touched: { ...(named as unknown as { touched: object }).touched, interfaceTurn: 0 } } as unknown as RawStep
    screen.elements = []
    screen.interfaceTurn = 0
    ran.beforeRun = () => { screen.interfaceTurn = 180 }
    ran.answers = [{ status: 'failed', failureKind: 'product' }, { status: 'failed', failureKind: 'product' }]
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, swipeUp, upright], { start: 0, end: 5 }, null, compareHooks().h)
    await lease.stop()
    expect((sent.at(-1) as Extract<RawStep, { kind: 'tap' }>).point.map((n) => +n.toFixed(4))).toEqual([0.7, 0.67])
  })

  // Review of P2b: the fallback matched against the screen read before the search and asked the device nothing.
  it('asks the device about the point it falls back to, on the screen the search left', async () => {
    screen.elements = [{ role: 'button', label: 'Row 2', enabled: true, frame: { x: 0, y: 0.2, width: 1, height: 0.06 } }]
    // The search moves the screen: what it leaves is not what was read before it, so a stale tree fails this.
    ran.beforeRun = () => { screen.elements = [{ role: 'button', label: 'Row 3', enabled: true, frame: { x: 0, y: 0.3, width: 1, height: 0.06 } }] }
    ran.answers = [{ status: 'failed', failureKind: 'product' }, { status: 'failed', failureKind: 'product' }]
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, swipeUp, named], { start: 0, end: 5 }, null, compareHooks().h)
    await lease.stop()
    expect(log.filter((l) => l.startsWith('reach')).at(-1)).toBe('reach Row 3')
    expect(log.indexOf('reach Row 3')).toBeLessThan(log.lastIndexOf('replay tap'))
  })

  // Review of the CodeRabbit fixes: a turned app replays the tap at its point, so its swipe is not exempt from the picture.
  it('compares the swipe before a named tap when the app is drawn turned', async () => {
    screen.elements = [orders]
    screen.interfaceTurn = 90
    const { compare, h } = compareHooks()
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, swipeUp, named], { start: 0, end: 5 }, null, h)
    await lease.stop()
    expect(compare.mock.calls.map((c) => c[0])).toContain(swipeUp)
  })

  // CodeRabbit on #1167: a swipe `scroll` cannot make gives the search no direction, so the tap after it may go to its
  // point. Since #1218 a slanted one has a direction, its longer axis; one up the screen's edge has none.
  it('compares a swipe `scroll` cannot make before a named tap', async () => {
    screen.elements = []
    const slanted = { ...swipeUp, from: [0.05, 0.8], to: [0.15, 0.3] } as unknown as RawStep
    const { compare, h } = compareHooks()
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, slanted, named], { start: 0, end: 5 }, null, h)
    await lease.stop()
    expect(compare.mock.calls.map((c) => c[0])).toEqual([tapStep, slanted, named])
  })

  // #1218: on a sideways screen (an Android one: an iOS app drawn turned replays its taps at their points), the axis is
  // the one the swipe moved further along in pixels, and the middle `scroll` swipes across is judged on it. 0.2 across
  // and 0.25 up, low on the screen, goes across in pixels and below the middle; in fractions it went up, through it.
  it.each([
    { name: 'compares a swipe that goes across below the middle', from: [0.4, 0.875], to: [0.6, 0.625], compared: true },
    { name: 'takes a swipe ~20° off horizontal as a scroll, and does not compare it', from: [0.7, 0.66], to: [0.3, 0.34], compared: false },
  ])('on a sideways screen, $name', async ({ from, to, compared: isCompared }) => {
    screen.elements = []
    screen.aspect = 0.45
    const swipe = { ...swipeUp, from, to } as unknown as RawStep
    const { compare, h } = compareHooks()
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, swipe, named], { start: 0, end: 5 }, null, h)
    await lease.stop()
    expect(compare.mock.calls.map((c) => c[0]).includes(swipe)).toBe(isCompared)
  })

  // CodeRabbit on #1167: an iOS tree keeps rows a list scrolled past, and `tapOn` alone failed such a row as off screen.
  it('searches for an element the tree holds off the screen, as for one it does not hold', async () => {
    screen.elements = [{ ...orders, frame: { ...frame, y: 1.3 } }]
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, swipeUp, named], { start: 0, end: 5 }, null, compareHooks().h)
    await lease.stop()
    expect(flowsAsSteps()).toEqual([['scroll down', 'tapOn']])
    expect(log.filter((l) => l.startsWith('replay'))).toEqual(['replay launch', 'replay tap', 'replay tap', 'replay swipe'])
  })

  it('searches the way the swipe went when the element on the screen could not be tapped, before the point', async () => {
    screen.elements = [orders]
    ran.answers = [{ status: 'failed', failureKind: 'product' }]
    const onAfter = vi.fn()
    const h = { ...compareHooks().h, onAfter }
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, swipeUp, named], { start: 0, end: 5 }, null, h)
    await lease.stop()
    expect(flowsAsSteps()).toEqual([['tapOn'], ['scroll down', 'tapOn']])
    expect(log.filter((l) => l.startsWith('replay'))).toEqual(['replay launch', 'replay tap', 'replay tap', 'replay swipe'])
    // Found after a scroll: its effect is not read against the screen from before it. Launch #0, the suite's turn #1,
    // the taps #2 and #3 (watched), the swipe #4 (not a tap), the named tap #5.
    expect(onAfter.mock.calls.map((c) => c[0])).toEqual([2, 3])
  })

  // #1218's E2E: a label search matched in part stopped on "Row 20" for "Row 2". Match searches by what the export's
  // `scroll { until }` writes (`exactUntil`), so Match and Verify stop on the same screen.
  it('searches for an element on the screen by its exact label, as the exported scroll does', async () => {
    screen.elements = [orders]
    ran.answers = [{ status: 'failed', failureKind: 'product' }]
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, swipeUp, named], { start: 0, end: 5 }, null, compareHooks().h)
    await lease.stop()
    const search = ran.flows[1]!.steps[0] as { type: string; until?: unknown }
    expect(search).toMatchObject({ type: 'scroll', until: { label: 'New Orders', exact: true } })
  })

  // Review of P2b: the engine takes no signal, and a scroll search ran on for up to 30 s after Stop.
  it('stops the engine at its next touch when Stop is pressed during a named tap', async () => {
    screen.elements = [orders]
    const stop = new AbortController()
    ran.beforeRun = () => stop.abort()
    const lease = new PauseLease(ctap)
    ran.probe = {}
    await expect(matchRange(ctap, channel, lease, [launchStep, named], { start: 0, end: 2 }, null, { ...hooks(), signal: stop.signal })).rejects.toThrow()
    await lease.stop()
    expect(log).not.toContain('tap')
    // Every way the engine reaches the device from a scroll search and a tap, its failure picture included.
    expect(ran.probe).toEqual({ queryUITree: 'stopped', reach: 'stopped', swipe: 'stopped', tap: 'stopped', screenshot: 'stopped' })
  })

  // Design review of the overshoot fix: Match and Verify drive the engine through this driver, and a swipe that dropped
  // `holdMs` left their scroll searches flinging past the element.
  it('passes a search step\'s hold through to the channel', async () => {
    screen.elements = [orders]
    ran.answers = [{ status: 'passed' }]
    ran.probe = {}
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, named], { start: 0, end: 2 }, null, hooks())
    await lease.stop()
    expect(log).toContain('swipe 0.5,0.7 0.5,0.3 300 150')
  })

  it('stops on a session that ended rather than falling back', async () => {
    screen.elements = [orders]
    ran.answers = [{ status: 'failed', failureKind: 'environment', failureMessage: 'session ended' }]
    const lease = new PauseLease(ctap)
    await expect(matchRange(tap, channel, lease, [launchStep, named], { start: 0, end: 2 }, null, hooks())).rejects.toThrow('session ended')
    await lease.stop()
    expect(log).not.toContain('replay tap')
  })

  it('does not compare a tap left out for stopping a moving list', async () => {
    const dropped = { ...tapStep, dropped: 'stopped-scroll' } as unknown as RawStep
    const { compare, h } = compareHooks()
    const lease = new PauseLease(ctap)
    await matchRange(ctap, channel, lease, [launchStep, tapStep, tapStep, dropped, tapStep], { start: 0, end: 5 }, null, h)
    await lease.stop()
    expect(compare.mock.calls.map((c) => c[0])).toEqual([tapStep, tapStep])
  })
})

// #1428: recorded with the notch to one side and replayed with it to the other, every iOS point was 180° across. Match
// turns the device to exactly where the range began, waits for the app to draw itself turned before touching it, as the
// person did, and where the app still is not, carries the point to the same place in the app.
describe('matchRange: held as the range began', () => {
  const ios = (streamRotation: number) => ({ framePng: '', streamRotation, buttons: [] }) as never
  const device = { held: 0, app: [] as number[] }
  const clock = { t: 0, now: () => clock.t, sleep: async (ms: number) => { clock.t += ms } }
  // The List tab, touched with the app at 270 (notch left): framebuffer (0.11, 0.39).
  const listTab = (turn: number, chrome = turn) => ({
    ...tapStep, point: [0.11, 0.39], chrome: ios(chrome),
    messages: [{ at: 0, msg: { type: 'input:touch:start', sessionId: 's1', payload: { x: 0.11, y: 0.39 } } }],
    touched: { point: { x: 0.11, y: 0.39 }, moving: false, interfaceTurn: turn },
  }) as unknown as RawStep
  const launchAt = (turn: number) => ({ ...launchStep, chrome: ios(turn) }) as unknown as RawStep
  const turning = {
    ...channel,
    chrome: async () => ios(device.held),
    replayInputs: async (_s: string, msgs: Array<{ msg: { type: string; payload: { direction: string } } }>) => {
      for (const { msg } of msgs) {
        if (msg.type !== 'input:rotate') continue
        log.push(`rotate ${msg.payload.direction}`)
        device.held = (device.held + (msg.payload.direction === 'clockwise' ? 90 : 270)) % 360
      }
    },
    // The app's turn as each read after the first finds it: the last one stays.
    queryUITreeWithTurn: async () => {
      log.push('read')
      const turn = device.app.length > 1 ? device.app.shift()! : device.app[0]
      if (turn === -1) throw new Error('relay 504')
      return { elements: [], ...(turn !== undefined ? { interfaceTurn: turn } : {}) }
    },
  } as unknown as Channel
  const run = async (steps: RawStep[]) => {
    const h = { ...hooks(), clock }
    const lease = new PauseLease(tap)
    const out = await matchRange(tap, turning, lease, steps, { start: 0, end: steps.length }, null, h)
    await lease.stop()
    return { out, h }
  }
  const sentPoint = () => (sent.at(-1) as Extract<RawStep, { kind: 'tap' }>).point.map((n) => +n.toFixed(4))
  beforeEach(() => { device.held = 0; device.app = []; clock.t = 0 })

  it('stops waiting for the app when the person stops', async () => {
    screen.interfaceTurn = 270
    device.app = [270]
    const stop = new AbortController()
    const h = { ...hooks(), clock: { ...clock, sleep: async (ms: number) => { clock.t += ms; if (log.includes('replay launch')) stop.abort() } }, signal: stop.signal }
    const lease = new PauseLease(tap)
    await expect(matchRange(tap, turning, lease, [launchAt(90), listTab(90)], { start: 0, end: 2 }, null, h)).rejects.toThrow()
    await lease.stop()
    expect(log.filter((l) => l === 'read')).toHaveLength(0)
  })

  it('turns the device a quarter at a time to where the range began, rather than to a landscape', async () => {
    screen.interfaceTurn = 90
    await run([launchAt(90), listTab(90)])
    expect(log.filter((l) => /^(rotate|orientation|launch|replay launch)/.test(l))).toEqual(['rotate clockwise', 'replay launch'])
    log.length = 0
    device.held = 0
    screen.interfaceTurn = 270
    await run([launchAt(270), listTab(270)])
    expect(log.filter((l) => /^(rotate|orientation)/.test(l))).toEqual(['rotate counterclockwise'])
  })

  // CodeRabbit on #1433: an app that turns upside down is a quarter short of it until the last quarter is sent.
  it('waits for the turn a quarter short of upside down before sending the last quarter', async () => {
    screen.interfaceTurn = 90
    device.app = [90]
    await run([launchAt(180), listTab(180, 180)])
    const second = log.lastIndexOf('rotate clockwise')
    expect(log.indexOf('rotate clockwise')).toBeLessThan(second)
    expect(log.slice(log.indexOf('replay launch'), second).filter((l) => l === 'read')).toHaveLength(0)
  })

  // The first step's chrome lags the turn before it; the person touched once it had turned.
  it('reads where the range began off its first touch, less the turns replayed before it', async () => {
    const turn = { ...base, kind: 'rotate', to: { direction: 'clockwise' }, messages: [{ at: 0, msg: { type: 'input:rotate', sessionId: 's1', payload: { direction: 'clockwise' } } }] } as unknown as RawStep
    screen.interfaceTurn = 0
    device.app = [90]
    // The launch's chrome is stale: the start is read off the touch, not off it.
    await run([launchAt(270), turn, listTab(90)])
    // Started upright: nothing to turn first, and the recorded turn is replayed as it was.
    expect(log.filter((l) => /^(rotate|orientation)/.test(l))).toEqual([])
    expect(log).toContain('replay rotate')
  })

  it('turns to upside down through the landscape the app was at, the last quarter once the app is up', async () => {
    screen.interfaceTurn = 270
    const { h } = await run([launchAt(180), listTab(270, 180)])
    expect(log.filter((l) => /^(rotate|orientation|replay)/.test(l))).toEqual(['rotate counterclockwise', 'replay launch', 'rotate counterclockwise', 'replay tap'])
    // A flow cannot name upside down: it starts in the landscape the app was drawn in.
    expect(h.onStep.mock.calls.map(([st, , inserted]) => [st.raw.kind, inserted ?? false])).toContainEqual(['rotate', true])
  })

  // The app's turn past the range's first turn is another turn's, not the one it came through to upside down.
  it('turns to upside down the default way when the app said no turn before the range turned', async () => {
    const quiet = { ...(listTab(180) as object), touched: { point: { x: 0.11, y: 0.39 }, moving: false } } as unknown as RawStep
    const turn = { ...base, kind: 'rotate', to: { direction: 'clockwise' }, chrome: ios(180), messages: [{ at: 0, msg: { type: 'input:rotate', sessionId: 's1', payload: { direction: 'clockwise' } } }] } as unknown as RawStep
    await run([launchAt(180), quiet, turn, listTab(270)])
    expect(log.find((l) => l.startsWith('rotate'))).toBe('rotate clockwise')
  })

  // CodeRabbit on #1433: with no turn recorded, two reads that agree end the wait, and a read that failed is not one.
  it('does not take a read that failed for one that agrees', async () => {
    const unsaid = { ...(listTab(90) as object), touched: { point: { x: 0.11, y: 0.39 }, moving: false } } as unknown as RawStep
    screen.interfaceTurn = 270
    device.app = [-1, 90, 90]
    await run([launchAt(90), unsaid])
    expect(matchedWith.at(-1)).toMatchObject({ interfaceTurn: 90 })
  })

  // CodeRabbit on #1433: the last quarter to upside down is sent before a recorded turn, tree or none.
  it('sends the last quarter before a recorded turn when no tree came', async () => {
    const turn = { ...base, kind: 'rotate', to: { direction: 'counterclockwise' }, chrome: ios(180), messages: [{ at: 0, msg: { type: 'input:rotate', sessionId: 's1', payload: { direction: 'counterclockwise' } } }] } as unknown as RawStep
    screen.missing = 1
    await run([launchAt(180), turn, listTab(90)])
    expect(log.filter((l) => /^(rotate|replay)/.test(l)).slice(0, 4)).toEqual(['rotate clockwise', 'replay launch', 'rotate clockwise', 'replay rotate'])
  })

  // CodeRabbit on #1433: a screen read again once it came late may show the app turned since; the point follows it.
  it('carries the point again from the recording when the screen read late shows another turn', async () => {
    screen.interfaceTurn = 90
    device.app = [90]
    let lateShown = false
    const compare = vi.fn(async () => {
      if (sent.length < 2) return null
      if (!lateShown) { lateShown = true; return { diff: 0.2, nowUrl: 'blob:late', masks: [], areas: [], mostly: false, cells: NO_CELLS } }
      screen.interfaceTurn = 270
      return null
    })
    const h = { ...hooks(), clock, compare, onDiverged: vi.fn(async () => {}), lookAgain: { forMs: 200, everyMs: 10 } }
    const lease = new PauseLease(tap)
    await matchRange(tap, turning, lease, [launchAt(270), listTab(270), listTab(270)], { start: 0, end: 3 }, null, h)
    await lease.stop()
    expect(lateShown).toBe(true)
    expect(sentPoint()).toEqual([0.11, 0.39])
    // And the step is matched at the turn the point was carried to.
    expect(matchedWith.at(-1)).toMatchObject({ interfaceTurn: 270 })
  })

  it('waits for the app to draw itself turned before it touches it', async () => {
    screen.interfaceTurn = 270
    device.app = [270, 90]
    await run([launchAt(90), listTab(90)])
    expect(log.filter((l) => l === 'read')).toHaveLength(2)
    expect(matchedWith.at(-1)).toMatchObject({ interfaceTurn: 90 })
    // At the person's turn: the point as recorded.
    expect(sentPoint()).toEqual([0.11, 0.39])
  })

  // After a turn the range itself replays, the same: the tree read as it turns is as still as the one after.
  it('waits after a turn in the range too', async () => {
    const turn = { ...base, kind: 'rotate', to: { direction: 'clockwise' }, messages: [{ at: 0, msg: { type: 'input:rotate', sessionId: 's1', payload: { direction: 'clockwise' } } }] } as unknown as RawStep
    let replayed = false
    const chromeSpy = vi.spyOn(turning, 'chrome').mockImplementation(async () => ios(replayed ? 90 : 0))
    const replaySpy = vi.spyOn(turning, 'replayInputs')
    screen.interfaceTurn = 0
    device.app = [0, 90]
    const steps = [launchAt(0), turn, listTab(90)]
    const h = { ...hooks(), clock }
    const lease = new PauseLease(tap)
    const original = log.push.bind(log)
    const pushSpy = vi.spyOn(log, 'push').mockImplementation((...items: string[]) => { if (items.includes('replay rotate')) replayed = true; return original(...items) })
    await matchRange(tap, turning, lease, steps, { start: 0, end: 3 }, null, h)
    await lease.stop()
    pushSpy.mockRestore(); chromeSpy.mockRestore(); replaySpy.mockRestore()
    expect(matchedWith.at(-1)).toMatchObject({ interfaceTurn: 90 })
  })

  it('carries the point to the same place in the app where the app stays turned the other way', async () => {
    screen.interfaceTurn = 90
    device.app = [90]
    const steps = [launchAt(270), listTab(270)]
    const { out } = await run(steps)
    expect(sentPoint()).toEqual([0.89, 0.61])
    expect(out.at(-1)!.fragile).toBeUndefined()
    // Edit finds the step in the recording by identity, and puts back what the person did.
    expect(out.at(-1)!.raw).toBe(steps[1])
  })

  it('marks a point the app drew upright where the person had it sideways', async () => {
    screen.interfaceTurn = 0
    device.app = [0]
    const { out } = await run([launchAt(270), listTab(270)])
    expect(sentPoint()).toEqual([0.11, 0.39])
    expect(out.at(-1)!.fragile).toBe('turned')
  })

  // Not known where the reset left it: turned the way it was held, as before.
  it('turns the way it was held when the reset has not shown the device upright', async () => {
    resetAnswer = { done: ['orientation'], failed: [] }
    device.held = 270
    screen.interfaceTurn = 90
    await run([launchAt(90), listTab(90)])
    expect(log.filter((l) => /^(rotate|orientation)/.test(l))).toEqual(['orientation landscape'])
  })
})

// CodeRabbit on #1174: a picture that cannot be had is not a look-alike, or a look again would take it for a match.
describe('compareWithRecording', () => {
  it('rejects when the screen cannot be read, rather than saying it looks alike', async () => {
    const { compareWithRecording } = await import('@/lib/flowCapture/screenCompare')
    await expect(compareWithRecording('/r.jpg', null, [], new AbortController().signal)).rejects.toThrow()
  })
})
