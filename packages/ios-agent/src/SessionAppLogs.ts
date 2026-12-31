import type { AgentControlOutbound } from '@tapflowio/protocol'
import { createLogger } from '@tapflowio/agent-core'
import { AppLogStream, type AppLogStreamDeps } from './AppLogStream.js'
import { AppLogWatch, type AppLogWatchDeps } from './AppLogWatch.js'
import type { SimctlWrapper } from './SimctlWrapper.js'

const logger = createLogger('ios-agent')
/** A failed read of the watched app's path, asked again this many times this far apart. */
const WATCH_REFRESH_RETRIES = 3
export const APP_LOG_WATCH_REFRESH_RETRY_MS = 1_000

export interface SessionAppLogsDeps {
  simctl: Pick<SimctlWrapper, 'getAppExecutablePath'>
  stream: AppLogStreamDeps
  watch: AppLogWatchDeps
  watchRefreshRetryMs: number
  send(message: AgentControlOutbound): void
  /** Whether the relay socket takes more log text now. While it does not, a stream holds what it has. */
  canSend(): boolean
}

/** The session these logs belong to, read each time: both answers change while a stream is being set up. */
export interface AppLogSession {
  readonly sessionId: string
  readonly deviceId: string
  booted(): boolean
  /** Whether the agent still holds this session, and not one a reconnect made in its place. */
  current(): boolean
}

/**
 * The app output a session sends: a stream for the app it launched, and one for the app the relay asked to watch.
 * Starting the watch's stream ends the launch's; a later launch of another app runs beside it.
 *
 * **One per session state, made and dropped with it.** A relay reconnect builds new sessions with no watch, and the relay
 * sends its watch again at the next `device:ready`. A shutdown or a boot keeps this object: the streams go down
 * (`stop`), and the watch stays wanted until the device is ready (`resumeWatch`).
 */
export class SessionAppLogs {
  private stream: AppLogStream | null = null
  /** Bumped whenever the launch stream is taken down, so a launch overtaken by another starts none. */
  private generation = 0
  /** The app the relay asked to watch (`app:logs:watch`): wanted state, kept while the stream is down (a boot, a
   *  shutdown) and raised again when the device is ready. */
  private wanted: { watchId: string; bundleId: string } | null = null
  private watcher: AppLogWatch | null = null
  private watchGeneration = 0
  /** The run the last stream of this watch left unfinished, handed to the next so it says `exited` first. */
  private unfinishedRun: { watchId: string; pid: number } | null = null
  /** Bumped by each raise, so only the latest one in flight starts a stream. */
  private raises = 0

  constructor(private readonly session: AppLogSession, private readonly deps: SessionAppLogsDeps) {}

  /** Takes both streams down. The watch is kept: `resumeWatch` brings its stream back. */
  stop(): void {
    this.stopLaunchStream()
    this.stopWatcher()
  }

  /** Takes the launched app's stream down. The number it returns is for `streamLaunch`, once the app is up. */
  stopLaunchStream(): number {
    const generation = ++this.generation
    this.stream?.stop()
    this.stream = null
    return generation
  }

  /**
   * Streams the app a launch started, under the launch's id, unless something took the stream down since
   * `stopLaunchStream` gave `generation`. Never throws: this setup is optional and must not turn a successful launch into
   * an error.
   */
  streamLaunch(generation: number, bundleId: string, pid: number | null, launchId: string): void {
    const { deviceId, sessionId } = this.session
    const current = () => this.generation === generation && this.session.current()
    // A watched app's output comes from the watch, whichever way the app was opened.
    if (this.wanted?.bundleId === bundleId) return
    if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0 || !current()) return
    // Starting with Promise.resolve also captures a synchronous throw from an older/test SimctlWrapper.
    void Promise.resolve()
      .then(() => this.deps.simctl.getAppExecutablePath(deviceId, bundleId))
      .then(async (processImagePath) => {
        // A stream an earlier agent left in this simulator would otherwise run until it shuts down (#1235).
        // Not for a launch already superseded: the sweep cannot tell a newer launch's live stream from an orphan.
        if (!current()) return processImagePath
        const orphans = await this.deps.stream.findOrphans(deviceId)
        for (const orphan of orphans) {
          if (!current()) break
          logger.warn(`killing a leftover app log stream (pid ${orphan}) for ${deviceId}`)
          this.deps.stream.killPid(orphan)
        }
        return processImagePath
      })
      .then((processImagePath) => {
        if (!current()) return
        this.stream?.stop()
        this.stream = new AppLogStream(
          deviceId,
          pid,
          processImagePath,
          (text) => {
            if (!current()) return true
            if (!this.deps.canSend()) return false
            this.deps.send({ type: 'app:log', sessionId, launchId, text })
            return true
          },
          (error) => logger.warn('app log stream failed:', error.message),
          this.deps.stream.spawn
        )
      })
      .catch((error: unknown) => logger.warn('could not resolve app log process image:', (error as Error).message))
  }

  /** `app:logs:watch`. The same watch asked for again leaves a live stream alone, and raises one that is down. */
  watch(watchId: string, bundleId: string): void {
    const same = this.wanted?.watchId === watchId && this.wanted?.bundleId === bundleId
    if (same && this.watcher) return
    if (!same) {
      this.stopWatcher()
      this.wanted = { watchId, bundleId }
    }
    this.raise(false)
  }

  /** `app:logs:unwatch`. Ignored for any watch but the one held: a later one may have replaced it. */
  unwatch(watchId: unknown): void {
    if (this.wanted?.watchId !== watchId) return
    this.wanted = null
    this.stopWatcher()
  }

  /** The device is ready: the watch's stream comes back, when there is a watch. */
  resumeWatch(): void {
    this.raise(false)
  }

  /** The app may have moved (an install, a run reset): the path is read again even with a stream up. */
  refreshWatch(): void {
    this.raise(true)
  }

  private stopWatcher(): void {
    ++this.watchGeneration
    const watchId = this.wanted?.watchId
    const pid = this.watcher?.stop() ?? null
    if (pid !== null && watchId) this.unfinishedRun = { watchId, pid }
    this.watcher = null
  }

  /**
   * (Re)starts the stream for the session's watch, when there is one and the device is up. The stream is filtered by the
   * app's executable path, which names its container: a reinstall moves it (measured), and two apps can share an
   * executable name (every Flutter app is `Runner.app/Runner`), so on a `refresh` the path is read again and a stream on
   * the old one is replaced. A stream already on the right path is left as it is, across every run of the app.
   */
  private raise(refresh: boolean, attempt = 0): void {
    const { deviceId, sessionId } = this.session
    const wanted = this.wanted
    if (!wanted || !this.session.booted() || (this.watcher && !refresh)) return
    const raise = ++this.raises
    const generation = this.watchGeneration
    const current = () =>
      this.raises === raise && this.watchGeneration === generation && this.wanted === wanted && this.session.current()
    void Promise.resolve()
      .then(() => this.deps.simctl.getAppExecutablePath(deviceId, wanted.bundleId))
      .then((processImagePath) => {
        if (!current() || this.watcher?.processImagePath === processImagePath) return
        this.stopWatcher()
        // A per-launch stream on this device would be taken for an orphan by the watch's sweep: ended here instead.
        this.stopLaunchStream()
        const previous = this.unfinishedRun?.watchId === wanted.watchId ? this.unfinishedRun.pid : null
        this.unfinishedRun = null
        const watcher: AppLogWatch = new AppLogWatch(
          deviceId,
          processImagePath,
          (item) => {
            if (this.watcher !== watcher || !this.session.current()) return true
            if (!this.deps.canSend()) return false
            if (item.kind === 'text') this.deps.send({ type: 'app:log', sessionId, watchId: wanted.watchId, text: item.text })
            else this.deps.send({ type: 'app:log:run', sessionId, watchId: wanted.watchId, event: item.event, pid: item.pid })
            return true
          },
          (error) => logger.warn('app log watch:', error.message),
          this.deps.watch,
          Date.now,
          previous,
        )
        this.watcher = watcher
        return watcher.start()
      })
      .catch((error: unknown) => {
        // Not installed yet, most often, and the install's own call raises it once the app is there. But a read can fail
        // with the app there (the watch of a first install arrives after its install-done), and then nothing else would
        // ask again: a few more tries, whichever call this was.
        logger.debug('app log watch not started:', (error as Error).message)
        if (attempt >= WATCH_REFRESH_RETRIES || !current()) return
        setTimeout(() => { if (current()) this.raise(refresh, attempt + 1) }, this.deps.watchRefreshRetryMs).unref()
      })
  }
}
