import { createLogger } from '@tapflowio/agent-core'
import type { AndroidButton, PointSpace, SessionChrome } from '@tapflowio/protocol'
import type { AdbWrapper } from './AdbWrapper.js'
import type { SkinRotation } from './emulator/EmulatorGrpcClient.js'
import type { SessionBackend } from './SessionBackend.js'
import type { SettledDisplay } from './SettledDisplay.js'

const logger = createLogger('android-agent')

/** How often a live session re-reads the display while it is being watched.
 *
 *  **The screen is polled because no single reading can be trusted to be final.** Android rotates a
 *  few hundred milliseconds after the panel changes, and nothing in `dumpsys` marks the gap: sampled
 *  150ms into an unfold, `init`, `cur`, `app` and `mRotation` are all consistent with each other and
 *  all describe the posture being left. So "has it settled?" is not a question the device answers —
 *  it is only answerable in hindsight, by the value changing.
 *
 *  Polling turns that from a race into a delay. A reading taken too early is corrected on the next
 *  pass instead of persisting, which is what made the error look like it accumulated: every other
 *  fold landed inside the gap and stayed wrong until the one after it happened to land outside.
 *
 *  It also covers the case folding merely exposed. `mRotation` changes without any fold — the
 *  toolbar's rotate button, an app asking for a different orientation — and nothing here was
 *  watching for that either. */
const SCREEN_WATCH_INTERVAL_MS = 2_000

/**
 * The emulator's per-frame rotation, in degrees clockwise.
 *
 * This is the **skin's** orientation — the proto says it is "derived from the sensor state of the
 * emulator" — and the capture follows it rather than the display. Measured on a Pixel 9 Pro Fold:
 * natural 2076x2152 arrived as 2152x2076 unfolded and natural 1080x2424 arrived as 2424x1080
 * folded, the same turn in both postures, while Android's own rotation went from 270 to 0.
 *
 * **Read per frame, not assumed.** A first version hard-coded 270 from this AVD, which is a value
 * that AVD's startup orientation produced — a device created in portrait would have made it wrong,
 * silently, on a machine nobody was testing on.
 */
const SKIN_DEGREES: Record<SkinRotation, 0 | 90 | 180 | 270> = {
  PORTRAIT: 0,
  LANDSCAPE: 90,
  REVERSE_PORTRAIT: 180,
  REVERSE_LANDSCAPE: 270,
}

/**
 * A normalised point on the **displayed** screen, mapped to the display's **natural** space.
 *
 * The emulator's gRPC `sendTouch` takes pixels in the natural orientation — measured, not assumed:
 * sending x=2100 to a Pixel 9 Pro Fold produced `ABS_MT_POSITION_X = 33145` against a 32767 axis
 * maximum, and `2100 × 32767 / 33145 = 2076`, the natural width, while the live display was 2152
 * wide. The viewer normalises against what Android is drawing. Without this map the axes are
 * swapped, which is a tap landing 90° from the finger.
 *
 * **Keyed on Android's display rotation, not the emulator's frame rotation.** The gRPC frame
 * carries a rotation field and it is the device's physical orientation: folded, it still reports
 * `REVERSE_LANDSCAPE` while Android has rotated the screen back to 0. Keying on it was right
 * unfolded and wrong folded.
 *
 * Rotation 0 is the identity, which is why an ordinary phone never needed this.
 */
export function toNaturalPoint(rotation: 0 | 90 | 180 | 270, x: number, y: number): { x: number; y: number } {
  switch (rotation) {
    case 0: return { x, y }
    case 90: return { x: 1 - y, y: x }
    case 180: return { x: 1 - x, y: 1 - y }
    case 270: return { x: y, y: 1 - x }
  }
}

const ANDROID_BUTTONS: AndroidButton[] = [
  { name: 'home',        accessibilityTitle: 'Home',        keyCode: 3 },
  { name: 'back',        accessibilityTitle: 'Back',        keyCode: 4 },
  { name: 'recent_apps', accessibilityTitle: 'Recent Apps', keyCode: 187 },
  { name: 'volume_up',   accessibilityTitle: 'Volume Up',   keyCode: 24 },
  { name: 'volume_down', accessibilityTitle: 'Volume Down', keyCode: 25 },
  { name: 'power',       accessibilityTitle: 'Power',       keyCode: 26 },
]

export interface SessionScreenDeps {
  sessionId: string
  adb: Pick<AdbWrapper, 'getCornerRadius' | 'getDisplayMetrics'>
  settled: Pick<SettledDisplay, 'read'>
  /** Asked only whether the session is on gRPC, and whether it is still the same client. */
  backend: Pick<SessionBackend, 'grpcClient'>
  booted(): boolean
  send(chrome: SessionChrome): void
}

/** A frame's size, and the skin orientation it came with. */
export interface FrameShape { w: number; h: number; skin: SkinRotation | null }

/**
 * The screen of a session's device: how big it is, how it is turned, where a point on the viewer's picture falls on it, and
 * what the viewer is told of it (`session:chrome`).
 *
 * **One per session state.** The sizes, `body` and `landscape` outlive a stream; what only the gRPC backend writes is
 * dropped with it (`forgetGrpc`). Every read waits, so each takes `owns`, which says whether the stream it was asked for
 * is still the one serving.
 */
export class SessionScreen {
  /** The panel's baked rounded-corner radius in **device pixels** (0 = square).
   *
   *  Held in pixels and divided by the *shown* width only when `session:chrome` goes out, because
   *  that is the number the viewer scales it against and it swaps when the display rotates. Held
   *  as a fraction it was silently a fraction of the natural width, which is right in portrait and
   *  2.24x too round in landscape on a folded Pixel 9 Pro Fold. */
  private cornerRadiusPx = 0
  /** What Android draws. */
  private displayWidth = 0
  private displayHeight = 0
  /** Quarter turns from the panel's natural orientation to what Android is drawing, or null on the
   *  scrcpy backend (which captures natural, so input needs no map). */
  private rotation: 0 | 90 | 180 | 270 | null = null
  /** Quarter turns clockwise the viewer must apply to the video to match the screen. See
   *  `AndroidChrome.streamRotation`. */
  private streamRotation: 0 | 90 | 180 | 270 = 0
  /** The skin orientation the last frame reported, so a reconcile triggered by something other
   *  than a frame — a rotation, the watcher — can still compute the correction. */
  private skin: SkinRotation | null = null
  /** How far the emulator's body is turned clockwise, from the console accelerometer — read at boot and after a
   *  turn, so a chrome sent before the first frame (which carries the skin) already says where the body is. */
  body: 0 | 90 | 180 | 270 | null = null
  /** The newest frame's size and skin, recorded the moment it arrives — not when a reconcile commits it. A reconcile
   *  reads this when it starts, whoever asked for it: see `startReconcile`. */
  private latestFrame: FrameShape | null = null
  /** The size the **emulator** has display 0 configured at, which is what it divides injected
   *  touch pixels by — see `EmulatorGrpcClient.getDisplaySize`. Not the panel the guest is drawing
   *  on: on a foldable those differ, and this is the one input is measured in. Read once per
   *  stream; null means the read failed and the panel size is used instead. */
  private touchRange: { width: number; height: number } | null = null
  /** Polls the display while the session is live. See `SCREEN_WATCH_INTERVAL_MS`. */
  private screenWatch: ReturnType<typeof setInterval> | null = null
  /** A reconcile is in flight; the fold's own and the watcher's must not overlap. */
  private reconciling = false
  private videoWidth = 0   // actual scrcpy video frame dimensions — used for touch coordinates
  private videoHeight = 0
  landscape = false   // rotation intent toggle — only to request device rotation on input:rotate
  /** The reconcile under way, the one waiting behind it, and the mark of the first. See `reconcileSerial`. */
  private running: Promise<boolean> | null = null
  private queued: Promise<boolean> | null = null
  private token: symbol | null = null

  constructor(private readonly deps: SessionScreenDeps) {}

  /** Whether the panel's size is known, without which no point can be placed on it. */
  get sized(): boolean { return this.videoWidth > 0 }

  /** scrcpy's stream began: its frames are the natural panel, so that is also what the viewer shows. */
  showsNatural(width: number, height: number): void {
    this.displayWidth = width
    this.displayHeight = height
    this.videoWidth = width
    this.videoHeight = height
  }

  /** scrcpy encodes another size now. Says whether that is news. */
  resized(width: number, height: number): boolean {
    if (width === this.videoWidth && height === this.videoHeight) return false
    this.videoWidth = width
    this.videoHeight = height
    return true
  }

  /** The grid the emulator takes touches in, or null when it would not say. */
  touchesIn(grid: { width: number; height: number } | null): void {
    this.touchRange = grid
    logger.info(`input scale ${grid
      ? `${grid.width}×${grid.height} (emulator display 0)`
      : 'unknown — falling back to the panel size'}`)
  }

  /** A gRPC frame of another size or skin arrived: the screen is read again, and the viewer told if it changed. */
  frameChanged(serial: string, frame: FrameShape, owns: () => boolean): Promise<void> {
    this.latestFrame = frame
    return this.describe(this.reconcileSerial(serial, frame.w, frame.h, frame.skin, owns))
  }

  /** The reading a gRPC stream starts on. Once, without waiting for it to settle, and nothing is sent: see `reconcileScreen`. */
  async readOnce(serial: string, frame: FrameShape, owns: () => boolean): Promise<void> {
    await this.reconcileScreen(serial, frame.w, frame.h, frame.skin, false, owns)
  }

  /** **After the reconcile, and only if it came back empty.** `detectCornerRadius` answers a
   *  fraction of the *frame's* width, and the frame is both server-side downscaled and a quarter
   *  turn from natural — so the pixels it names are neither device pixels nor the right axis.
   *  Converting needs the natural size and the skin, which the reconcile has just established. */
  cornerMeasured(fraction: number, skin: SkinRotation): void {
    if (this.cornerRadiusPx === 0 && fraction > 0) {
      const turned = SKIN_DEGREES[skin] === 90 || SKIN_DEGREES[skin] === 270
      this.cornerRadiusPx = Math.round(fraction * (turned ? this.videoHeight : this.videoWidth))
    }
  }

  /**
   * The device was turned or folded: read the screen again, and tell the viewer if it changed.
   *
   * **gRPC only, and the guard is the point.** scrcpy captures with
   * `capture_orientation=@0`, so its frame never changes shape and the viewer's CSS
   * quarter is the only thing that rotates it. Reconciling here would report the
   * rotated `cur=` as the screen: the viewer would then see landscape content, switch
   * that CSS quarter *off*, and find the frame no longer matches the screen it was told
   * about — a blank bezel with no way back but pressing rotate again. It would also set
   * `rotation` on a backend whose frames are already natural, which `toDevicePx`
   * says must never happen.
   *
   * Owned by the client serving now: a boot replacing the stream mid-settle must not get this pass's geometry.
   */
  async refresh(serial: string): Promise<void> {
    const client = this.deps.backend.grpcClient
    if (!client) return
    await this.describe(this.reconcileSerial(
      serial, this.videoWidth, this.videoHeight, this.skin, () => this.deps.backend.grpcClient === client))
  }

  /** Tells the viewer once `reconciled` says something moved. Not before the boot is done: it sends its own. */
  private async describe(reconciled: Promise<boolean>): Promise<void> {
    if (await reconciled && this.deps.booted()) this.sendChrome()
  }

  stopWatching(): void {
    if (this.screenWatch) clearInterval(this.screenWatch)
    this.screenWatch = null
  }

  /**
   * Drop everything only the gRPC backend writes. The client is closed beside this, by whoever tears the stream down.
   *
   * **Three paths tear a stream down and any of them can come back on scrcpy** — session
   * cleanup, the auto-restart, and the fallback taken when an emulator's gRPC endpoint cannot be
   * reached (booted externally, moved port). A stream that switches backend while these survive
   * inherits the emulator's coordinate map: a non-null `rotation` double-maps every tap against
   * frames that are already natural, a stale `skin` computes a correction for a capture that does
   * not turn, and `touchRange` divides by a grid scrcpy never injects into. One helper rather than
   * three copies, because the first version fixed the path that was easiest to see.
   */
  forgetGrpc(): void {
    // **The watcher is part of this too.** It is started only by the gRPC stream and it writes
    // the very fields below, so leaving it running while they are cleared lets its next tick put
    // them straight back — and a restart that lands on scrcpy never starts a new one, so the old
    // interval keeps a dead stream's `skin` alive for the rest of the session.
    this.stopWatching()
    this.running = null
    this.queued = null
    this.token = null
    this.cornerRadiusPx = 0
    this.rotation = null
    this.streamRotation = 0
    this.skin = null
    this.latestFrame = null
    this.touchRange = null
  }

  /** A point the dashboard measured on the frame (`space: 'frame'`), as the screen Android draws — the space
   *  everything below takes. **Turned by the newest frame's skin, not by the chrome's correction**, which lags a
   *  turn by 0.6–3.6 s; a touch turned by that was a quarter off until it caught up, so the dashboard had to drop
   *  every touch in between. With `toDevicePx`'s own turn by `rotation` the two compose to the skin alone, so on
   *  the channel the rotation's lag cancels too. No skin known means the frame is the screen, as the chrome says. */
  fromFrame(x: number, y: number, space: PointSpace | undefined): { x: number; y: number } {
    if (space !== 'frame') return { x, y }
    return toNaturalPoint(this.frameTurn(), x, y)
  }

  /** A normalised viewer point in device pixels, applying the display rotation when one is known.
   *
   *  Only the gRPC backend sets `rotation`. scrcpy captures with `capture_orientation=@0`, so
   *  its frames are already in the natural orientation and a rotation here would double-apply. */
  toDevicePx(x: number, y: number): { px: number; py: number } {
    const p = this.toNatural(x, y)
    // **The emulator's display, not the guest's panel.** The emulator converts these pixels into
    // its touch device's range, so the divisor has to be the size *it* holds — see
    // `EmulatorGrpcClient.getDisplaySize`. They agree unfolded, which is why this was invisible
    // until a foldable folded. scrcpy is excluded: its control channel takes the frame's own
    // pixels, so the panel size is already right there.
    const grid = this.deps.backend.grpcClient ? this.touchRange : null
    const px = Math.round(p.x * (grid?.width ?? this.videoWidth))
    const py = Math.round(p.y * (grid?.height ?? this.videoHeight))
    // `TAPFLOW_TOUCH_DEBUG=1` prints the whole transform for one tap. Off by default because it is
    // a line per touch, and worth having at all because every stage of this chain is invisible: a
    // tap that lands in the wrong place says nothing about *which* stage moved it, and the case
    // that fails is always a rotated one, where the viewer's space and the panel's disagree.
    if (process.env.TAPFLOW_TOUCH_DEBUG === '1') {
      logger.info(`touch → viewer ${x.toFixed(4)},${y.toFixed(4)}`
        + ` · shown ${this.displayWidth}×${this.displayHeight} rot ${this.rotation ?? 0}`
        + ` · natural ${p.x.toFixed(4)},${p.y.toFixed(4)}`
        + ` of ${grid ? `${grid.width}×${grid.height} (emulator display)` : `${this.videoWidth}×${this.videoHeight}`}`
        + ` · px ${px},${py}`)
    }
    return { px, py }
  }

  /** The turn `fromFrame` applies to a frame point, for the keyboard's rect in the frame's space. */
  frameTurn(): 0 | 90 | 180 | 270 {
    const skin = this.latestFrame?.skin ?? null
    const skinDegrees = skin === null ? null : SKIN_DEGREES[skin] ?? null
    if (skinDegrees === null) return 0
    return ((((skinDegrees - (this.rotation ?? 0)) % 360) + 360) % 360) as 0 | 90 | 180 | 270
  }

  /** A point on the displayed screen, on the panel unrotated. The same point while no rotation is known. */
  toNatural(x: number, y: number): { x: number; y: number } {
    return this.rotation ? toNaturalPoint(this.rotation, x, y) : { x, y }
  }

  /** Send `session:chrome` for this device's current screen.
   *
   *  Called at boot and again whenever the screen changes under the session — a foldable swaps which
   *  physical display is on, so the size it carries is not settled once per boot the way it was when
   *  this payload only ever described a phone. The relay re-caches it (`setChromeData`) and the
   *  viewer replaces its copy, so re-sending is the whole update path. */
  sendChrome(): void {
    this.deps.send({
      type: 'session:chrome',
      sessionId: this.deps.sessionId,
      payload: {
        buttons: ANDROID_BUTTONS,
        streamType: 'h264',
        screenWidth: this.displayWidth,
        screenHeight: this.displayHeight,
        // A fraction of the width the viewer is about to lay out, computed here rather than
        // stored, so a rotation re-sends the right one without anything having to remember to.
        cornerRadius: this.displayWidth > 0 ? this.cornerRadiusPx / this.displayWidth : 0,
        streamRotation: this.streamRotation,
        // Body mode is the gRPC backend: its frames arrive as the body is held. Never on scrcpy, whose frames are
        // the natural panel and whose viewer toggles.
        ...(this.deps.backend.grpcClient ? { bodyRotation: this.bodyRotation() } : {}),
      },
    })
  }

  /** The body's clockwise turn: whichever came last of a console reading (boot, a turn) and a frame's skin
   *  inverted (REVERSE_LANDSCAPE is a quarter clockwise — measured; `reconcileScreen` writes it). Upright when
   *  neither has answered — the body is never sent as "not known". */
  private bodyRotation(): 0 | 90 | 180 | 270 {
    return this.body ?? 0
  }

  /** Re-read the display on a timer for as long as the session lives, and tell the viewer when it
   *  moved. See `SCREEN_WATCH_INTERVAL_MS` for why this is a poll rather than a one-shot read. */
  watch(serial: string, skin: SkinRotation, owns: () => boolean): void {
    this.stopWatching()
    // periodic: android-screen-watch
    this.screenWatch = setInterval(() => {
      // A reconcile may still be running from a fold; skipping a tick is free, since the next one
      // is two seconds away and the fold's own reconcile is doing the same work.
      // A reconcile already running is the answer this tick would have asked for, and
      // `reconcileSerial` would coalesce onto it anyway; skipping saves the cheap read too.
      if (this.reconciling) return
      void (async () => {
        // **One cheap read first, and settle only if it moved.** `reconcileScreen` samples until
        // three readings agree, which costs ~700ms of waiting — and this poll paid it every two
        // seconds for the life of the session, on a device that had not changed. Measured: the
        // read itself is 20ms, so a steady-state tick is now 3% of what it was, and the sampling
        // it used to do no longer competes with a fold's own.
        const quick = await this.deps.adb.getDisplayMetrics(serial).catch(() => null)
        if (quick
          && quick.natural.width === this.videoWidth && quick.natural.height === this.videoHeight
          && quick.current.width === this.displayWidth && quick.current.height === this.displayHeight
          && quick.rotation === this.rotation) return
        // It moved, or could not be read. Either way the settling pass is the one that answers,
        // because a single reading taken mid-fold describes the posture being left.
        // `owns`: a tick that settles across a boot replacing this stream must not write into it.
        await this.describe(this.reconcileSerial(serial, this.videoWidth, this.videoHeight, this.skin ?? skin, owns))
      })()
        .catch((e: unknown) => logger.debug(`screen watch: ${(e as Error).message}`))
    }, SCREEN_WATCH_INTERVAL_MS)
    // Never hold the process open for a poll.
    this.screenWatch.unref?.()
  }

  /**
   * One reconcile at a time, with at most one waiting behind it.
   *
   * **Four callers read the same display and write the same fields**, and only two of them took
   * the `reconciling` flag: the watcher and the frame's own `onSizeChange`. `input:rotate` and
   * the posture carry did not, so a rotate landing during a watcher tick put two settling passes
   * in flight over one screen — and the one that finished last won, which is not the one
   * that read last. The loser's dimensions, rotation and corner radius were committed, and a
   * `session:chrome` went out describing them.
   *
   * **Coalesced rather than queued, because a reconcile is a question and not a command.** Every
   * caller asks "what is the display now"; three asked while one runs are one question with one
   * answer, and running three settling passes back to back would cost seconds reading a value
   * that did not change between them. So the first request while one is running schedules the
   * single pass that follows it, and later ones join that same pass — they get a *fresh* read
   * rather than the running pass's answer, because the change they are asking about may have
   * landed after it sampled.
   *
   * This also retires the dropped-callback problem `skinDirty` existed for: `onSizeChange` no
   * longer loses a change it arrived too early for — it waits for one.
   */
  private reconcileSerial(
    serial: string, w: number, h: number, skin: SkinRotation | null,
    owns: () => boolean = () => true,
  ): Promise<boolean> {
    const running = this.running
    if (!running) return this.startReconcile(serial, w, h, skin, owns)
    const queued = this.queued
    if (queued) return queued
    const next = running
      // The trailing pass runs whatever the running one did, including throw.
      .catch(() => false)
      .then(() => {
        this.queued = null
        return this.startReconcile(serial, w, h, skin, owns)
      })
    this.queued = next
    return next
  }

  private startReconcile(
    serial: string, w: number, h: number, skin: SkinRotation | null,
    owns: () => boolean,
  ): Promise<boolean> {
    // A token rather than the promise itself: the cleanup runs inside the promise it would have
    // to name, and comparing identity is all it needs — "am I still the one running".
    const token = Symbol('reconcile')
    const running = (async () => {
      this.reconciling = true
      try {
        // **The newest frame, not the asker's.** A pass started by a rotate or the watcher carries the skin last
        // *committed*, and a trailing pass carries whatever its first joiner brought — so a frame's new skin that
        // joined the queue second, or arrived while a rotate's pass was being asked for, was lost, and that pass
        // committed the old skin: the viewer framed a turned body the old way (measured on a Galaxy S23, a
        // landscape frame stretched into a portrait shell). The latest frame is always the right question.
        const latest = this.latestFrame
        return await this.reconcileScreen(serial, latest?.w ?? w, latest?.h ?? h, latest ? latest.skin : skin, true, owns)
      } finally {
        this.reconciling = false
        // Only if this is still the current one: a trailing pass may already have replaced it.
        if (this.token === token) {
          this.token = null
          this.running = null
        }
      }
    })()
    this.token = token
    this.running = running
    return running
  }

  /** Bring the device's coordinate spaces in step with what Android is drawing.
   *
   *  Three facts, read together because no two of them determine the third:
   *  - **natural** (`videoWidth/Height`) is the panel unrotated, and what the emulator's gRPC input
   *    takes.
   *  - **current** (`displayWidth/Height`) is what Android draws, so it is what a viewer frames and
   *    what a person points at.
   *  - **rotation** bridges them at input time.
   *
   *  Folding changes all three — the cover panel is a different display, and Android rotates back to
   *  0 on it — so they are re-read rather than derived from the frame. Returns true when anything
   *  changed. */
  private async reconcileScreen(
    serial: string, frameW: number, frameH: number, skin: SkinRotation | null,
    settle = true,
    // **Asked after each read and before each batch of writes.** A reconcile started by a stream that
    // has since been replaced — its first frame, or its boot — would otherwise write its geometry into
    // the session that replaced it, and those fields are exactly what `forgetGrpc` exists to clear.
    owns: () => boolean = () => true,
  ): Promise<boolean> {
    // The frame is the fallback, not the source: it arrives in the emulator's physical orientation,
    // which folded is 90° from what Android is drawing.
    // **Boot does not wait.** Settling can take a few seconds, and boot has a deadline it has to
    // answer inside — spending that budget here left the session with no stream at all, which is a
    // far worse failure than a screen that is briefly a quarter turn out. The watcher corrects it
    // within its interval, which is the whole point of polling.
    const m = settle
      ? await this.deps.settled.read(serial)
      : await this.deps.adb.getDisplayMetrics(serial).catch(() => null)
    if (!owns()) return false
    const natural = m?.natural ?? { width: frameW, height: frameH }
    const current = m?.current ?? { width: frameW, height: frameH }
    const rotation = m?.rotation ?? 0
    // **`skin − rotation`, and the sign has been flipped twice while chasing a moving target.**
    //
    // The corrections that are settled: at rotation 0 the picture needs 270 (folded and unfolded
    // alike — boot lands here, and it is correct). What is not settled is rotation 270, where
    // observations of the same posture have come back both "0 is wrong" and "180 is wrong", which
    // cannot both hold. Those readings were taken from sessions that had been folded and rotated
    // several times over, so the device was not in a state either of us could name.
    //
    // This is the form that matches every reading taken from a *known* state, and the session now
    // starts from one — see `DevicePostures.unfoldForBoot`. The landscape case is tracked separately rather than
    // fitted to readings that contradict each other.
    // `SKIN_DEGREES` is keyed by the emulator's own enum, and an entry it does not carry gives
    // `undefined` — which propagates as `NaN` through the arithmetic below and out to the viewer
    // as a correction nobody can apply, silently. The type says that cannot happen; the value
    // comes off the wire, so it can. An unknown skin means no correction, which is what a
    // device whose capture does not turn already gets.
    const skinDegrees = skin === null ? null : SKIN_DEGREES[skin] ?? null
    if (skin !== null && skinDegrees === null) logger.warn(`unknown skin orientation ${skin}; not correcting`)
    const streamRotation = skinDegrees === null
      ? 0
      : ((((skinDegrees - rotation) % 360) + 360) % 360) as 0 | 90 | 180 | 270
    const same = natural.width === this.videoWidth && natural.height === this.videoHeight
      && current.width === this.displayWidth && current.height === this.displayHeight
      && rotation === this.rotation && streamRotation === this.streamRotation && skin === this.skin
    if (same) return false
    this.videoWidth = natural.width
    this.videoHeight = natural.height
    this.displayWidth = current.width
    this.displayHeight = current.height
    this.rotation = rotation
    // The emulator's capture is the panel in its fixed physical orientation — measured as a
    // constant quarter turn from natural on this backend — so the correction is whatever is left
    // between that and the rotation Android is applying. scrcpy captures natural itself and gets 0,
    // which is also the value a device that never rotates ends up with.
    // The panel changed, so its curve may have too. Read from Android rather than kept from the
    // frame measurement, which cannot survive the capture being a quarter turn from the screen.
    const radius = await this.deps.adb.getCornerRadius(serial, natural.width, natural.height).catch(() => null)
    if (!owns()) return false
    if (radius !== null) this.cornerRadiusPx = radius
    this.streamRotation = streamRotation
    this.skin = skin
    // The frame's skin is the body too, and newer than a console read when it lands — a turn made in the
    // emulator's own controls reaches the agent only this way.
    if (skinDegrees !== null) this.body = ((360 - skinDegrees) % 360) as 0 | 90 | 180 | 270
    logger.info(`screen → touch ${natural.width}×${natural.height}, shown ${current.width}×${current.height}, rot ${rotation}, correct ${this.streamRotation}`)
    return true
  }
}
