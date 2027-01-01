import type { AgentControlOutbound } from '@tapflowio/protocol'
import { createLogger } from '@tapflowio/agent-core'
import type { AdbWrapper } from './AdbWrapper.js'
import { AppLogStream } from './AppLogStream.js'
import { AppLogWatch, type AppLogWatchDeps } from './AppLogWatch.js'

const logger = createLogger('android-agent')
/** How long a launched app's process is looked for before its stream is given up. */
const DISCOVERY_TIMEOUT_MS = 5_000
const DISCOVERY_RETRY_MS = 250
const ADB_COMMAND_TIMEOUT_MS = 2_000

export interface SessionAppLogsDeps {
  adb: Pick<AdbWrapper, 'getSerial' | 'getAppUid' | 'getPackagesForUid' | 'processesForUid' | 'hasAppProcessForUid' | 'deviceTime'>
  /** How a watched app's logcat is spawned. */
  watch: Pick<AppLogWatchDeps, 'spawn' | 'adbPath'>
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

/** What a launch left for its stream. */
export interface LaunchedApp {
  serial: string
  bundleId: string
  launchId: string
  /** The device's clock just before the launch, so the stream starts at the app's first line. */
  startTime: string | undefined
}

/**
 * The app output a session sends: a stream for the app it launched, and one for the app the relay asked to watch.
 * Starting the watch's stream ends the launch's; a later launch of another app runs beside it.
 *
 * **One per session state, made and dropped with it.** A shutdown, a boot or an install keeps this object: the streams go
 * down (`stop`), and the watch stays wanted until the device or the app is there again (`resumeWatch`).
 *
 * Both streams are filtered by the app's uid, so an app that shares its uid is refused: its stream would carry another
 * package's output.
 */
export class SessionAppLogs {
  private stream: AppLogStream | null = null
  /** Bumped whenever the launch stream is taken down, so a launch overtaken by another starts none. */
  private generation = 0
  /** The app the relay asked to watch (`app:logs:watch`): wanted state, kept while the stream is down. */
  private wanted: { watchId: string; bundleId: string } | null = null
  private watcher: AppLogWatch | null = null
  private watchGeneration = 0
  /** The run the last stream of this watch left unfinished, handed to the next so it says `exited` first. */
  private unfinishedRun: { watchId: string; pid: number } | null = null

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

  /** Streams the app a launch started, under the launch's id, unless something took the stream down since
   *  `stopLaunchStream` gave `generation`. Never throws, and the launch's answer does not wait for it. */
  streamLaunch(generation: number, app: LaunchedApp): void {
    // A watched app's output comes from the watch, whichever way the app was opened.
    if (this.wanted?.bundleId === app.bundleId || !this.isLaunch(generation)) return
    void this.findAndStream(generation, app)
      .catch((error: unknown) => logger.warn('could not start app log stream:', error instanceof Error ? error.message : String(error)))
  }

  /** `app:logs:watch`. The same watch asked for again leaves a live stream alone, and raises one that is down. */
  watch(watchId: string, bundleId: string): void {
    const same = this.wanted?.watchId === watchId && this.wanted?.bundleId === bundleId
    if (same && this.watcher) return
    if (!same) {
      this.stopWatcher()
      this.wanted = { watchId, bundleId }
    }
    this.resumeWatch()
  }

  /** `app:logs:unwatch`. Ignored for any watch but the one held: a later one may have replaced it. */
  unwatch(watchId: unknown): void {
    if (this.wanted?.watchId !== watchId) return
    this.wanted = null
    this.stopWatcher()
  }

  /** (Re)starts the stream for the session's watch when there is one and the device is up: on the watch itself, when
   *  the device is ready, and after an install. A stream already up for the watch is left as it is. */
  resumeWatch(): void {
    const { deviceId, sessionId } = this.session
    const { adb } = this.deps
    const wanted = this.wanted
    const serial = adb.getSerial(deviceId)
    if (!wanted || !this.session.booted() || !serial || this.watcher) return
    const generation = ++this.watchGeneration
    this.stopLaunchStream()
    const previous = this.unfinishedRun?.watchId === wanted.watchId ? this.unfinishedRun.pid : null
    this.unfinishedRun = null
    const current = () => this.watchGeneration === generation && this.wanted === wanted && this.session.current()
    this.watcher = new AppLogWatch(
      serial,
      wanted.bundleId,
      (item) => {
        if (!current()) return true
        if (!this.deps.canSend()) return false
        if (item.kind === 'text') this.deps.send({ type: 'app:log', sessionId, watchId: wanted.watchId, text: item.text })
        else this.deps.send({ type: 'app:log:run', sessionId, watchId: wanted.watchId, event: item.event, pid: item.pid })
        return true
      },
      (error) => logger.warn('app log watch:', error.message),
      {
        ...this.deps.watch,
        uid: async () => {
          const uid = await adb.getAppUid(serial, wanted.bundleId, ADB_COMMAND_TIMEOUT_MS)
          if (uid === null) return null
          const packages = await adb.getPackagesForUid(serial, uid, ADB_COMMAND_TIMEOUT_MS)
          return packages.length === 1 && packages[0] === wanted.bundleId ? uid : null
        },
        processes: (uid) => adb.processesForUid(serial, uid, ADB_COMMAND_TIMEOUT_MS),
        deviceTime: () => adb.deviceTime(serial),
      },
      Date.now,
      previous,
    )
    void this.watcher.start()
  }

  private stopWatcher(): void {
    ++this.watchGeneration
    const watchId = this.wanted?.watchId
    const pid = this.watcher?.stop() ?? null
    if (pid !== null && watchId) this.unfinishedRun = { watchId, pid }
    this.watcher = null
  }

  private isLaunch(generation: number): boolean {
    return this.generation === generation && this.session.current()
  }

  /** The launched app's uid and a process of it, asked for until both are there or the time is up, and then its stream. */
  private async findAndStream(generation: number, { serial, bundleId, launchId, startTime }: LaunchedApp): Promise<void> {
    if (!startTime) {
      logger.warn(`not capturing app logs for ${bundleId}: could not read device time before launch`)
      return
    }
    const { adb } = this.deps
    const { sessionId } = this.session
    const deadline = Date.now() + DISCOVERY_TIMEOUT_MS
    let lastError: unknown
    const isCurrent = () => this.isLaunch(generation)
    /** One command's bound: its own, or what is left of the whole search. */
    const bound = () => Math.max(1, Math.min(ADB_COMMAND_TIMEOUT_MS, deadline - Date.now()))

    while (Date.now() < deadline) {
      if (!isCurrent()) return
      try {
        const uid = await adb.getAppUid(serial, bundleId, bound())
        if (!isCurrent()) return
        if (Date.now() >= deadline) break
        if (uid !== null) {
          const packages = await adb.getPackagesForUid(serial, uid, bound())
          if (!isCurrent()) return
          if (Date.now() >= deadline) break
          if (packages.length > 1 && packages.includes(bundleId)) {
            logger.warn(`not capturing app logs for ${bundleId}: Android UID ${uid} is shared by ${packages.join(', ')}`)
            return
          }
          if (packages.length === 1 && packages[0] === bundleId) {
            const hasProcess = await adb.hasAppProcessForUid(serial, uid, bound())
            if (!isCurrent()) return
            if (Date.now() >= deadline) break
            if (hasProcess) {
              this.stream = new AppLogStream(
                serial,
                uid,
                (text) => {
                  if (!isCurrent()) return true
                  if (!this.deps.canSend()) return false
                  this.deps.send({ type: 'app:log', sessionId, launchId, text })
                  return true
                },
                (error) => logger.warn('app log stream failed:', error.message),
                {
                  startTime,
                  isTargetAlive: async () => {
                    if (!isCurrent()) return false
                    const currentPackages = await adb.getPackagesForUid(serial, uid, ADB_COMMAND_TIMEOUT_MS)
                    if (!isCurrent() || currentPackages.length !== 1 || currentPackages[0] !== bundleId) return false
                    return adb.hasAppProcessForUid(serial, uid, ADB_COMMAND_TIMEOUT_MS)
                  },
                }
              )
              return
            }
          }
        }
      } catch (error) {
        if (!isCurrent()) return
        // Past the end, it is most likely the end that killed the command.
        if (Date.now() < deadline) lastError = error
      }

      const remaining = deadline - Date.now()
      if (remaining <= 0) break
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(DISCOVERY_RETRY_MS, remaining))
        timer.unref()
      })
      if (!isCurrent()) return
    }

    if (lastError) logger.warn('could not start app log stream:', lastError instanceof Error ? lastError.message : String(lastError))
  }
}
