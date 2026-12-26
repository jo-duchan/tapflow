import { describe, expect, it } from 'vitest'
import { judgeTouch, parseFramestats, parseHit, seenAt, type HitAnswer, type HitNode, type TouchFacts, landingOf } from '../touchObservation.js'

const APP = 'dev.tapflow.sample.compose'

// Measured: `hit 0.162 0.519` on the Compose sample's Submit (Pixel_9_tapflow Android 14, 2026-11-18). The Button node
// carries no id and no name; the clickable node above it has the test tag.
const SUBMIT = '{"rx":647878995308,"w":1080,"h":2424,"under":"dev.tapflow.sample.compose","type":1,"pkg":"dev.tapflow.sample.compose","branch":[{"c":"android.widget.Button","b":[53,1205,296,1311]},{"c":"android.view.View","id":"form.submit","k":1,"b":[53,1195,296,1321]},{"c":"android.view.View","b":[0,211,1080,2361]},{"c":"android.view.View","b":[0,211,1080,2361]},{"c":"androidx.compose.ui.platform.ComposeView","b":[0,211,1080,2361]},{"c":"android.widget.FrameLayout","id":"android:id\\/content","b":[0,211,1080,2361]},{"c":"android.view.ViewGroup","id":"android:id\\/decor_content_parent","b":[0,0,1080,2361]},{"c":"android.widget.FrameLayout","b":[0,0,1080,2424]}],"done":648105508475}'

const hitOf = (branch: HitNode[], over: Partial<HitAnswer> = {}): HitAnswer =>
  ({ rx: 1, done: 2, w: 1000, h: 2000, type: 1, pkg: APP, under: APP, branch, ...over })
const node = (c: string, extra: Partial<HitNode> = {}): HitNode => ({ c, b: [100, 200, 300, 400], ...extra })

describe('parseHit', () => {
  it('reads a measured answer', () => {
    const hit = parseHit(SUBMIT)!
    expect(hit.pkg).toBe(APP)
    expect(hit.branch).toHaveLength(8)
    expect(hit.branch![1]).toEqual({ c: 'android.view.View', id: 'form.submit', k: 1, b: [53, 1195, 296, 1321] })
    expect(hit.done! - hit.rx).toBe(226513167)
  })

  it('refuses what is not an answer, and drops a node with no bounds', () => {
    expect(parseHit('')).toBeNull()
    expect(parseHit('{"error":"x"}')).toBeNull()
    expect(parseHit('not json')).toBeNull()
    const hit = parseHit('{"rx":1,"w":10,"h":10,"type":1,"branch":[{"c":"a"},{"c":"b","b":[0,0,1,1]}]}')!
    expect(hit.branch).toEqual([{ c: 'b', b: [0, 0, 1, 1] }])
  })
})

describe('seenAt', () => {
  describe('the title of an unnamed control\'s row', () => {
    const row = (over: Array<Partial<HitNode> & { p: number }>) => ({ at: 2, n: [
      { ...node('android.widget.LinearLayout', { k: 1 }), p: -1 }, { ...node('android.widget.TextView', { t: 'Wi-Fi', id: 'android:id/title' }), p: 0 },
      { ...node('android.widget.Switch', { id: 'android:id/switch_widget', k: 32 }), p: 0 }, ...over.map((o) => ({ ...node('android.view.View'), ...o })),
    ] })
    const branch = [node('android.widget.Switch', { id: 'android:id/switch_widget', k: 32 }), node('android.widget.LinearLayout', { k: 1 })]
    const titled = (r: unknown) => { const seen = seenAt(parseHit(JSON.stringify(hitOf(branch, { row: r as NonNullable<HitAnswer['row']> })))!, APP); return seen?.kind === 'app' ? seen.observation.rowLabel : 'elsewhere' }

    it('is said beside what the control is named by', () => {
      expect(titled(row([]))).toBe('Wi-Fi')
      expect(titled(undefined)).toBeUndefined()
    })
    it('is said whole or not at all, since a cut one could be another row\'s', () => {
      const of = (length: number) => { const r = row([]); r.n[1]!.t = 'x'.repeat(length); return titled(r) }
      expect(of(1024)).toBe('x'.repeat(1024))
      expect(of(1025)).toBeUndefined()
    })
    it('is not said of a row holding something typed into, whose text stays on the device', () => {
      expect(titled(row([{ k: 4, p: 0 }]))).toBeUndefined()
    })
    it('is not read from a row with a node that cannot be read, or a parent that comes after it', () => {
      expect(titled(row([{ b: [1] as unknown as HitNode['b'], p: 0 }]))).toBeUndefined()
      expect(titled(row([{ p: 9 }]))).toBeUndefined()
      expect(titled({ ...row([]), at: 7 })).toBeUndefined()
    })
  })

  it('names a Compose button by the test tag above it, as the tree names it', () => {
    const seen = seenAt(parseHit(SUBMIT)!, APP)
    expect(seen).toEqual({
      kind: 'app',
      observation: { element: { identifier: 'form.submit', traits: 0, frame: { x: 0.0491, y: 0.493, width: 0.2249, height: 0.0519 } } },
      takes: true, scrollable: false, opaque: false,
    })
  })

  it('takes the element from the deepest named node and the button from the nearest one the tree calls a button', () => {
    const seen = seenAt(hitOf([
      node('android.widget.TextView', { t: 'Order' }),
      node('android.widget.Button', { id: 'app:id/order', t: 'Order now', k: 1 }),
      node('android.widget.LinearLayout', { k: 16 }),
    ]), APP)
    expect(seen).toMatchObject({
      kind: 'app',
      observation: { element: { label: 'Order', traits: 0 }, button: { identifier: 'app:id/order', label: 'Order now', traits: 1 } },
      scrollable: true,
    })
  })

  it('names an input by its id only, never by what it holds, and marks it', () => {
    const seen = seenAt(hitOf([node('android.widget.EditText', { id: 'form.email', t: 'qa@wdio.dev', k: 7 })]), APP)
    expect(seen).toMatchObject({ observation: { element: { identifier: 'form.email', input: true, traits: 0 } } })
    expect(JSON.stringify(seen)).not.toContain('qa@wdio.dev')
    const password = seenAt(hitOf([node('android.view.View', { d: 'secret', k: 8 })]), APP)
    expect(password).toMatchObject({ observation: {} })
    // Editable whatever its class: its description can be the value.
    const custom = seenAt(hitOf([node('com.example.CodeInputView', { d: 'qa@wdio.dev', k: 4 })]), APP)
    expect(JSON.stringify(custom)).not.toContain('qa@wdio.dev')
  })

  // Flags as `Hit.java` writes them: 1 clickable, 2 long-clickable, 4 editable, 32 checkable, 64 checked, 128 disabled.
  it.each<[string, HitNode[], boolean | undefined]>([
    ['a Compose switch that is on', [node('android.view.View', { k: 1 | 32 | 64 }), node('android.view.View')], true],
    ['one that is off', [node('android.view.View', { k: 1 | 32 }), node('android.view.View')], false],
    ['a View switch in a clickable row, itself not clickable', [node('android.widget.Switch', { k: 32 | 64 }), node('android.widget.LinearLayout', { k: 1 })], true],
    ['the text of a row that is the checkable thing', [node('android.widget.TextView', { t: 'Bold' }), node('android.view.View', { k: 1 | 32 })], false],
    ['the text of a clickable row beside a switch', [node('android.widget.TextView', { t: 'Bold' }), node('android.widget.LinearLayout', { k: 1 })], undefined],
    ['a button inside a checkable row', [node('android.widget.ImageButton', { k: 1 }), node('android.view.View', { k: 1 | 32 | 64 })], undefined],
    ['a long-pressable or editable node inside one', [node('android.view.View', { k: 2 }), node('android.view.View', { k: 4 | 32 })], undefined],
    ['a node marked checked that is not checkable', [node('android.widget.TextView', { k: 64 })], undefined],
    ['a disabled switch in a clickable row', [node('android.widget.Switch', { k: 32 | 64 | 128 }), node('android.widget.LinearLayout', { k: 1 })], undefined],
    ['a selected radio button, which a press leaves on', [node('android.widget.RadioButton', { k: 1 | 32 | 64 })], undefined],
    ['a row of a list dialog', [node('android.widget.CheckedTextView', { k: 32 | 64 })], undefined],
    ['the inner of two nested', [node('android.widget.CheckBox', { k: 32 }), node('android.view.View', { k: 1 | 32 | 64 })], false],
  ])('says whether the control under the finger was on: %s', (_, branch, checked) => {
    const seen = seenAt(hitOf(branch), APP)
    expect(seen).toMatchObject({ kind: 'app' })
    const { observation } = seen as { observation: { checked?: boolean } }
    expect(observation.checked).toBe(checked)
    expect('checked' in observation).toBe(checked !== undefined)
  })

  it('says it of a control with no name, which is reported as no element', () => {
    expect(seenAt(hitOf([node('android.widget.Switch', { k: 1 | 32 })]), APP)).toMatchObject({ observation: { checked: false } })
    expect((seenAt(hitOf([node('android.widget.Switch', { k: 1 | 32 })]), APP) as { observation: object }).observation).toEqual({ checked: false })
  })

  it('leaves out the window decor ids, and cuts a long name', () => {
    const seen = seenAt(hitOf([node('android.widget.FrameLayout', { id: 'android:id/content' }), node('android.widget.TextView', { t: 'x'.repeat(300) })]), APP)
    expect(seen).toMatchObject({ observation: { element: { label: 'x'.repeat(256) } } })
    expect(JSON.stringify(seen)).not.toContain('android:id/content')
  })

  it('reports nothing for a touch on another app or the system', () => {
    expect(seenAt(hitOf([], { pkg: 'com.google.android.apps.nexuslauncher' }), APP)).toEqual({ kind: 'elsewhere' })
    expect(seenAt(hitOf([], { type: 3, pkg: 'com.android.systemui' }), APP)).toEqual({ kind: 'elsewhere' })
    expect(seenAt({ rx: 1, w: 10, h: 10 }, APP)).toBeNull()
  })

  it('says the keyboard for a touch on the IME over the app, and nothing over another app', () => {
    const ime = { type: 2, pkg: 'com.google.android.inputmethod.latin', branch: [] }
    expect(seenAt(hitOf([], ime), APP)).toMatchObject({ kind: 'app', observation: { surface: 'keyboard' }, opaque: true })
    expect(seenAt(hitOf([], { ...ime, under: 'com.other' }), APP)).toEqual({ kind: 'elsewhere' })
  })

  it('names a web view and Flutter as surfaces, and a view drawing its own surface as opaque', () => {
    expect(seenAt(hitOf([node('android.view.View', { t: 'Sign in' }), node('android.webkit.WebView')]), APP))
      .toMatchObject({ observation: { surface: 'web' }, opaque: true })
    expect(seenAt(hitOf([node('io.flutter.embedding.android.FlutterView')]), APP)).toMatchObject({ observation: { surface: 'flutter' } })
    expect(seenAt(hitOf([node('android.view.TextureView', { id: 'app:id/map' })]), APP))
      .toMatchObject({ observation: { element: { identifier: 'app:id/map' } }, opaque: true })
  })
})

const HEADER = 'Flags,FrameTimelineVsyncId,IntendedVsync,Vsync,InputEventId,HandleInputStart,AnimationStart,PerformTraversalsStart,DrawStart,FrameDeadline,FrameInterval,FrameStartTime,SyncQueued,SyncStart,IssueDrawCommandsStart,SwapBuffers,FrameCompleted,DequeueBufferDuration,QueueBufferDuration,GpuCompleted,SwapBuffersCompleted,DisplayPresentTime,CommandSubmissionCompleted,'
const row = (completed: number, flags = 0, vsync = completed - 20e6) =>
  HEADER.split(',').slice(0, -1).map((h) => (h === 'Flags' ? flags : h === 'IntendedVsync' ? vsync : h === 'FrameCompleted' ? completed : 0)).join(',') + ','
/** `dumpsys gfxinfo` as Android 14 prints it: a header naming the process, then one PROFILEDATA block per window. */
const framestatsText = (pid: number, ...windows: string[][]) =>
  `Applications Graphics Acceleration Info:\n\n** Graphics info for pid ${pid} [${APP}] **\n\nStats since: 1ns\n`
  + windows.map((rows) => `\n---PROFILEDATA---\n${HEADER}\n${rows.join('\n')}\n---PROFILEDATA---\n\n`).join('View hierarchy:\n')

describe('parseFramestats', () => {
  it('reads the process and every window\'s completed frames, one per vsync, skipping skipped frames', () => {
    const f = parseFramestats(framestatsText(4495, [row(100e6), row(200e6), row(300e6, 8)], [row(205e6, 0, 180e6), row(400e6)]))!
    expect(f.pid).toBe(4495)
    // The second window's frame on the first's vsync (180e6) is one frame, at the later completion.
    expect(f.completed).toEqual([100e6, 205e6, 400e6])
    expect(f.since).toBe(0)
  })

  it('knows a full ring lists only its newest frames', () => {
    const rows = Array.from({ length: 120 }, (_, i) => row((1000 + i * 16) * 1e6))
    expect(parseFramestats(framestatsText(1, rows))!.since).toBe(1000e6)
  })

  it('is null with no process', () => {
    expect(parseFramestats('No process found for: dev.tapflow.sample.compose\n')).toBeNull()
  })
})

describe('judgeTouch', () => {
  const ms = 1e6
  const DOWN = 10_000 * ms, UP = DOWN + 100 * ms
  const frames = (...at: number[]) => ({ pid: 1, completed: at.map((t) => DOWN + t * ms), since: 0 })
  const seen = (over: Partial<Extract<ReturnType<typeof seenAt>, { kind: 'app' }>> = {}) =>
    ({ kind: 'app' as const, observation: {}, takes: false, scrollable: false, opaque: false, ...over })
  const facts = (over: Partial<TouchFacts> = {}): TouchFacts =>
    ({ frames: frames(), downNs: DOWN, upNs: UP, moved: false, seen: seen(), ...over })

  it('acted: frames drawn after a tap on a quiet app (m3: 6–53 for controls)', () => {
    expect(judgeTouch(facts({ frames: frames(120, 140, 160) }))).toEqual({ moving: false, acted: true })
  })

  it('did not act: nothing drawn, and nothing there takes touches', () => {
    expect(judgeTouch(facts())).toEqual({ moving: false, acted: false })
  })

  it('unknown where nothing was drawn but something there takes touches, or one frame was (a View row)', () => {
    expect(judgeTouch(facts({ seen: seen({ takes: true }) }))).toEqual({ moving: false })
    expect(judgeTouch(facts({ frames: frames(120) }))).toEqual({ moving: false })
  })

  it('unknown when the app was drawing before the touch, or the previous tap\'s answer may still be drawing', () => {
    expect(judgeTouch(facts({ frames: frames(-50, 120, 140) }))).toEqual({ moving: false })
    expect(judgeTouch(facts({ previousTapUpNs: DOWN - 500 * ms }))).toEqual({ moving: false })
    expect(judgeTouch(facts({ previousTapUpNs: DOWN - 900 * ms }))).toEqual({ moving: false, acted: false })
  })

  it('unknown for a drag, a surface, or frames that no longer reach back before the touch', () => {
    expect(judgeTouch(facts({ moved: true }))).toEqual({ moving: false })
    expect(judgeTouch(facts({ seen: seen({ opaque: true }) }))).toEqual({ moving: false })
    expect(judgeTouch(facts({ frames: { ...frames(), since: DOWN - 100 * ms } }))).toEqual({ moving: false })
    expect(judgeTouch(facts({ frames: null }))).toEqual({ moving: false })
  })

  it('moving: a list under the touch, drawing every vsync up to it, after a fling', () => {
    const gliding = frames(-150, -133, -117, -100, -83, -67, -50, -33, -17)
    expect(judgeTouch(facts({ frames: gliding, swipeEndNs: DOWN - 1_000 * ms, seen: seen({ scrollable: true }) }))).toEqual({ moving: true })
    // Each sign alone is not enough: no fling just before, no list there, or too few frames.
    expect(judgeTouch(facts({ frames: gliding, seen: seen({ scrollable: true }) })).moving).toBe(false)
    expect(judgeTouch(facts({ frames: gliding, swipeEndNs: DOWN - 4_000 * ms, seen: seen({ scrollable: true }) })).moving).toBe(false)
    expect(judgeTouch(facts({ frames: gliding, swipeEndNs: DOWN - 1_000 * ms })).moving).toBe(false)
    expect(judgeTouch(facts({ frames: frames(-150, -100, -50, -17), swipeEndNs: DOWN - 1_000 * ms, seen: seen({ scrollable: true }) })).moving).toBe(false)
  })

  // Review of P4: a list the touch stopped stops drawing (measured: no frame after the down, Compose LazyColumn); a
  // spinner or a shimmer draws on through it, and is no list to stop.
  it('is not moving where the app goes on drawing through the touch', () => {
    const through = frames(-150, -133, -117, -100, -83, -67, -50, -33, -17, 0, 17, 33, 50, 67, 83, 100, 117, 133)
    expect(judgeTouch(facts({ frames: through, swipeEndNs: DOWN - 1_000 * ms, seen: seen({ scrollable: true }) })).moving).toBe(false)
  })
})

// #1214: where a touch went down, from the topmost window at its point.
describe('landingOf', () => {
  const APP = 'dev.tapflow.sample', HOME = 'com.google.android.apps.nexuslauncher', GBOARD = 'com.google.android.inputmethod.latin'
  const at = (type: number | undefined, pkg?: string, under?: string) =>
    landingOf({ rx: 0, done: 1, w: 1000, h: 2000, ...(type !== undefined ? { type } : {}), ...(pkg ? { pkg } : {}), ...(under ? { under } : {}) }, APP, HOME)

  it('places each window', () => {
    expect(at(1, APP)).toEqual({ on: 'app' })
    expect(at(1, HOME)).toEqual({ on: 'home', id: HOME })
    expect(at(1, 'com.android.permissioncontroller')).toEqual({ on: 'alert', id: 'com.android.permissioncontroller' })
    expect(at(1, 'com.google.android.gms')).toEqual({ on: 'other', id: 'com.google.android.gms' })
    expect(at(3, 'com.android.systemui')).toEqual({ on: 'system', id: 'com.android.systemui' })
    expect(at(undefined)).toBeNull()
  })

  // A launcher's search types on a keyboard over the launcher: its keys must not read as the home screen's, whose
  // pictures the relay keeps.
  it('places the keyboard with the app it types into, and anywhere else as the keyboard', () => {
    expect(at(2, GBOARD, APP)).toEqual({ on: 'app' })
    expect(at(2, GBOARD, HOME)).toEqual({ on: 'other', id: GBOARD })
  })
})
