import type { Device } from '@tapflowio/agent-core'
import { parseCornerRadius, parseDisplayMetrics, type DisplayMetrics } from './displayMetrics.js'
import { PlatformError, ValidationError, createLogger } from '@tapflowio/agent-core'
import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { defaultRunner, type AdbRunner } from './adb.js'
import { FocusedServers, type FocusedOp } from './FocusedServer.js'
import type { LaunchOptions, ReachResult, ReachTarget } from '@tapflowio/protocol'
import { hasLaunchValues } from '@tapflowio/protocol/launch'
import { androidLaunchExtras, shellQuote } from './launchExtras.js'
import { parseKeyguard } from './postures.js'
import { isPng, withoutLeadingText } from './screenshotJpeg.js'

const logger = createLogger('android-agent:adb-wrapper')

// The tree dump that reads a screen which never goes idle (`uidump/src/.../TreeDump.java`, built by
// `scripts/build-uidump.sh`). Resolved from `dist/` and `src/` alike.
const UIDUMP_JAR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../bin/tapflow-uidump.jar')
// How long the dump waits for the screen to go quiet before reading it anyway. `uiautomator dump` asks for a second
// of quiet and fails after ten; this asks for 300 ms and reads the screen as it is after a second.
const UIDUMP_IDLE_MS = 1000
const UIDUMP_TIMEOUT_SEC = 4

// Encode text for `adb shell input text`: space → %s, literal % → \% (so a
// user's "%s" isn't re-expanded to a space), and backslash-escape the other
// characters the device shell (mksh) would interpret — including `?`, `[`, `]`
// (pathname expansion; `?` expands even alone against `/`, e.g. `/d`) and `{`, `}`
// (mksh enables brace expansion by default). `!` is not expanded in argument
// position by mksh (no csh history expansion, and `!(…)` / `[!…]` / `$!` are
// already neutralized above). Exported for tests.
export function encodeAdbInputText(text: string): string {
  return text.replace(/[ %()<>|&;*\\"'`$#~?[\]{}]/g, (c) => (c === ' ' ? '%s' : `\\${c}`))
}

const NO_FILE = '__TAPFLOW_NO_FILE__'

// Play Store images fill /data on their own as Google apps update in the background, so this is
// usually not the build's fault — but any image can fill up, so the message does not blame them.
const STORAGE_FULL_MESSAGE =
  'Device storage is full. Turn on Full reset and pick the device again; this erases all its data. ' +
  "For a larger partition, raise disk.dataPartition.size in the AVD's config.ini first. " +
  'On Play Store images, background updates to Google apps fill storage over time.'

/** An install refused for lack of space on the device. Its own class so a caller can reclaim and retry. */
export class StorageFullError extends ValidationError {
  constructor(options?: ErrorOptions) {
    super(STORAGE_FULL_MESSAGE, options)
    this.name = 'StorageFullError'
  }
}

// How long `am start -W` may wait for the launched app's first frame, and the resolve call before it: together under
// MCP's 15 s launch deadline, with room for a monkey fallback — on the device. The host's backstop (`hostBound`, 5 s and
// 12 s) is reached only when the device's bound fails to end the call, and then can pass that deadline.
const AM_START_WAIT_SEC = 10
const RESOLVE_WAIT_SEC = 3
/**
 * The host's own bound on a shell command the device bounds with `timeout`: the device's does not always end the adb
 * session. Measured (Pixel_9_tapflow, Android 14, a launch while the app was being installed): `timeout 10 am start -W`
 * returned to the host after 30.3 s, just past Flow Capture's 30 s launch wait, which then reported "app launch timed
 * out" with the app on screen. Killed here, the launch still counts: its output says the intent was sent.
 */
const hostBound = (deviceSec: number): number => (deviceSec + 2) * 1000

/** Each adb call of a device list re-read (#1085). `adb devices` answers in about 10 ms and `emu avd name` and `getprop`
 *  in well under a second; this is only there so a wedged emulator cannot hold the re-read for ever. */
const PEEK_CALL_TIMEOUT_MS = 10_000
/** The home package read (`homePackage`): one PackageManager query, which answers in tens of ms. */
const HOME_PACKAGE_TIMEOUT_MS = 5_000

/** A dump that ended with no hierarchy. Its message carries what the device printed, which can be on-screen text: fine
 *  for the caller, who sees the screen, but `logged` is the same without it, for a log (CodeRabbit, #1242). */
export class DumpNoXmlError extends PlatformError {
  constructor(message: string, readonly logged: string) {
    super(message)
  }
}

// How long a clear waits for the app's screens to close before it, and for its task to go after it. Both usually end within
// a read or two (0.4 s in all, Android 14); the limits are for an app that never lets go, which is cleared anyway.
const CLOSE_BEFORE_CLEAR_MS = 3_000
const TASK_GONE_AFTER_CLEAR_MS = 2_000
/** How long a restart's own `am force-stop` may take. */
const FORCE_STOP_MS = 5_000
/** How long after monkey's launch the app's process may take to show up, and how often it is looked for. */
const PROCESS_WAIT_MS = 5_000
const PROCESS_POLL_MS = 200
const APP_SCREENS_POLL_MS = 50
/** One airplane-mode command. The adb child is killed at the bound, so a call that hangs neither holds the device's network
 *  queue nor resumes after a later change. A command already inside the device can still finish. `bootDeadlineOutlivesAgent.test.mjs` adds these up. */
const NETWORK_CALL_TIMEOUT_MS = 5_000
/** How long a switch waits for the network to follow the setting. The dashboard gives up on the whole answer at 8 s. */
const NETWORK_FOLLOWS_MS = 5_000
const NETWORK_POLL_MS = 100
/**
 * Every task, activity and window on the device, a line each. Only these lines: an app's name stays in others, such as
 * `mLastFocusedRootTask`, after it closed. `true` because grep exits 1 when it finds nothing, which adb passes on.
 */
const LIST_SCREENS = "dumpsys activity activities | grep -E '^ +[*] (Task[{]|Hist )'; dumpsys window windows | grep -E '^ +Window #'; true"

/** What an app has on screen or still closing. */
interface AppScreens { task: boolean; screens: boolean }

export class AdbWrapper {
  // avdId ("avd:<name>") → ADB serial ("emulator-5554")
  private readonly serialMap = new Map<string, string>()
  // Per serial: whether the tree dump jar is on the device (one push per agent run), and devices whose image lacks
  // the classes it needs, which go straight to `uiautomator dump` from then on.
  private readonly uidumpPushed = new Map<string, Promise<string | undefined>>()
  private readonly uidumpUnsupported = new Set<string>()
  private uidumpDevicePath?: string
  // One dump at a time per device: both dumps connect a UiAutomation, and a second one connecting while the first is
  // up fails ("UiAutomationService … already registered", measured 2 of 3 with three at once). A dashboard read during
  // a flow's is enough to get there.
  private readonly dumpQueue = new Map<string, Promise<unknown>>()
  private readonly homePackages = new Map<string, Promise<string | null>>()

  // The resident field server per device (#1135), when the runner can keep a child; the one-shot run otherwise.
  private readonly focusedServers: FocusedServers | null
  // Devices whose field server should hold its UiAutomation connection: a recorded person's (P4, `holdConnection`).
  private readonly holdWanted = new Set<string>()
  // A hold a dump let go of comes back once dumps have stopped for this long (`dumpUiHierarchy`).
  private readonly reholdTimers = new Map<string, ReturnType<typeof setTimeout>>()
  // The connection a tree dump left up (`dumpKept`): when to let go of it, and the screen last read on it.
  private readonly keptTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly keptXml = new Map<string, { xml: string; still: boolean }>()

  constructor(
    private readonly runner: AdbRunner = defaultRunner,
    /** The clock the dump's budget is counted on: tests give a fixed one (#1220's flake, AGENTS.md "Test Hygiene"). */
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    this.focusedServers = runner.spawnPiped
      // Quoted: adb joins the arguments and the device shell splits them, so an unquoted `FocusedServer <nonce>` was two
      // patterns, and toybox pkill ORs them — killing any field server, a newer one included. The nonce is hex.
      ? new FocusedServers({ spawn: runner.spawnPiped.bind(runner), kill: (serial, pattern) => this.pkill(serial, `'${pattern}'`) })
      : null
  }

  /** End a device's field server: the device is going, or the agent is. */
  stopFocusedServer(serial: string): Promise<void> {
    return this.focusedServers?.stop(serial) ?? Promise.resolve()
  }

  stopFocusedServers(): Promise<void> {
    return this.focusedServers?.stopAll() ?? Promise.resolve()
  }

  /**
   * A field request through the device's server, inside the dump queue. `undefined`: the server could not take it, so
   * the caller runs the one-shot `Focused`. `null`: sent and not answered — for a set or an IME action that is a
   * failure, never a second try, since the device may have done it.
   */
  private async viaServer(serial: string, jar: string, op: FocusedOp, text?: string): Promise<string | null | undefined> {
    if (!this.focusedServers) return undefined
    const outcome = await this.focusedServers.request(serial, jar, op, text)
    // The jar may be gone from the device: a wiped emulator comes back on the same serial with an empty /data/local/tmp.
    if (outcome.startFailed) this.uidumpPushed.delete(serial)
    return outcome.sent ? outcome.out : undefined
  }

  getSerial(avdId: string): string | undefined {
    return this.serialMap.get(avdId)
  }

  setSerial(avdId: string, serial: string): void {
    this.serialMap.set(avdId, serial)
    // A serial is reused by whichever emulator boots next, and that one may have another launcher.
    this.homePackages.delete(serial)
  }

  clearSerial(avdId: string): void {
    const serial = this.serialMap.get(avdId)
    if (serial) this.homePackages.delete(serial)
    this.serialMap.delete(avdId)
  }

  async listDevices(): Promise<Device[]> {
    const [avdNames, bootedMap] = await Promise.all([
      this.runner.listAvds(),
      this.getBootedAvdMap().then((r) => r.booted),
    ])

    // Sync serial map. An emulator started outside tapflow takes a serial another had, launcher and all, and reaches
    // the map only here: the home package read for the serial goes with the binding it was read under.
    for (const [serial, avdName] of bootedMap) {
      if (this.serialMap.get(`avd:${avdName}`) !== serial) this.homePackages.delete(serial)
      this.serialMap.set(`avd:${avdName}`, serial)
    }
    // Remove stale serials (emulator was killed externally)
    const bootedAvdNames = new Set(bootedMap.values())
    for (const [avdId, serial] of this.serialMap) {
      if (!bootedAvdNames.has(avdId.replace('avd:', ''))) {
        this.serialMap.delete(avdId)
        this.homePackages.delete(serial)
      }
    }

    return this.describe(avdNames, bootedMap)
  }

  /**
   * The same list as `listDevices`, without syncing `serialMap` (#1085). That sync is part of how a boot learns which
   * emulator it launched, and a re-read every 30 s running into a boot's own bookkeeping would move it under it. Each
   * serial here comes from this read's `adb devices` instead.
   */
  async peekDevices(): Promise<Device[]> {
    // Bounded, unlike the boot path: the watcher runs one read at a time, so a read stuck on a wedged emulator's
    // console or an offline device's shell would otherwise stop every later re-read for the life of the agent.
    const run = (...args: string[]) => this.runner.execBounded?.(PEEK_CALL_TIMEOUT_MS, ...args) ?? this.runner.exec(...args)
    const [avdNames, { booted, unsure }] = await Promise.all([
      this.runner.listAvds(),
      this.getBootedAvdMap(run),
    ])
    // **After** adb, not beside it: an emulator adb listed was running when adb read, so a process read taken later
    // finds it unless it has since exited. Taken first, one that started in between reads as off (CodeRabbit on #1418).
    const running = await (this.runner.runningAvds?.(PEEK_CALL_TIMEOUT_MS) ?? Promise.resolve(null))
    // The relay takes a re-read's status as the device's (#1410), so an AVD adb did not place is `shutdown` only when
    // no emulator process holds it. Asked on every read, not only when adb is unsure: an emulator started outside
    // tapflow is running before adb lists it, and a `shutdown` there would send a lease to start it a second time.
    // When the processes could not be read, a read that could not place every emulator says `unknown` for the AVDs it
    // found off, as it did before: one may be the emulator it could not name, running, and a `shutdown` there would
    // offer someone's device to a lease.
    const offStatus = (avdName: string): 'shutdown' | 'unknown' =>
      running ? (running.has(avdName) ? 'unknown' : 'shutdown') : unsure ? 'unknown' : 'shutdown'
    return this.describe(avdNames, booted, run, offStatus)
  }

  private async describe(
    avdNames: string[],
    bootedMap: Map<string, string>,
    run: (...args: string[]) => Promise<string> = (...args) => this.runner.exec(...args),
    offStatus: (avdName: string) => 'shutdown' | 'unknown' = () => 'shutdown',
  ): Promise<Device[]> {
    const serialOf = new Map([...bootedMap].map(([serial, avdName]) => [avdName, serial]))
    const devices: Device[] = []
    for (const avdName of avdNames) {
      const avdId = `avd:${avdName}`
      const serial = serialOf.get(avdName)
      const isBooted = Boolean(serial)

      let osVersion: string | undefined
      if (isBooted && serial) {
        osVersion = await run('-s', serial, 'shell', 'getprop', 'ro.build.version.release').then((o) => o.trim(), () => undefined)
        if (osVersion) osVersion = `Android ${osVersion}`
      }

      devices.push({
        id: avdId,
        name: avdName,
        platform: 'android',
        status: isBooted ? 'booted' : offStatus(avdName),
        osVersion,
      })
    }

    return devices
  }

  private async getBootedAvdMap(
    run: (...args: string[]) => Promise<string> = (...args) => this.runner.exec(...args),
  ): Promise<{ booted: Map<string, string>; unsure: boolean }> {
    const result = new Map<string, string>()
    // Whether an emulator may be running that the map leaves out: adb could not list, one was listed in another state
    // than `device` (offline, still starting), or its AVD name could not be read.
    // adb can keep a crashed emulator's `offline` line until its server restarts; `peekDevices` asks the emulator
    // processes, so that line leaves only the AVDs it cannot rule out `unknown`.
    let unsure = false
    try {
      const output = await run('devices')
      const listed = output
        .split('\n')
        .slice(1)
        .map((l) => l.split('\t'))
        .filter(([serial]) => serial?.startsWith('emulator-'))
      if (listed.some(([, state]) => state?.trim() !== 'device')) unsure = true
      const serials = listed
        .filter(([, state]) => state?.trim() === 'device')
        .map(([serial]) => serial.trim())

      await Promise.all(
        serials.map(async (serial) => {
          const avdName = await run('-s', serial, 'emu', 'avd', 'name')
            .then((o) => o.split('\n')[0].trim())
            .catch(() => null)
          if (avdName) result.set(serial, avdName)
          else unsure = true
        }),
      )
    } catch { unsure = true /* adb server not running */ }
    return { booted: result, unsure }
  }

  async getScreenSize(serial: string): Promise<{ width: number; height: number }> {
    const output = await this.runner.exec('-s', serial, 'shell', 'wm', 'size')
    // "Physical size: 1080x2400"
    const m = output.match(/(\d+)x(\d+)/)
    if (!m) throw new PlatformError(`Cannot parse screen size from: ${output}`)
    return { width: parseInt(m[1], 10), height: parseInt(m[2], 10) }
  }

  /** The display's natural size, what it is currently showing, and the rotation between them.
   *  See `parseDisplayMetrics` for why neither `wm size` nor the emulator's own rotation field is
   *  enough on its own. */
  async getDisplayMetrics(serial: string): Promise<DisplayMetrics | null> {
    const out = await this.runner.exec('-s', serial, 'shell', 'dumpsys', 'window', 'displays')
    return parseDisplayMetrics(out)
  }

  /** The rounded-corner radius, in device pixels, of the panel with these natural dimensions.
   *  See `parseCornerRadius` for why this is read rather than measured off the frame, and why it
   *  is pixels rather than a fraction. */
  async getCornerRadius(serial: string, width: number, height: number): Promise<number | null> {
    const out = await this.runner.exec('-s', serial, 'shell', 'dumpsys', 'display')
    return parseCornerRadius(out, width, height)
  }

  /** Raw `cmd device_state print-states` — the postures this device offers, if any. */
  async printDeviceStates(serial: string): Promise<string> {
    return this.runner.exec('-s', serial, 'shell', 'cmd', 'device_state', 'print-states')
  }

  /** Raw `cmd device_state state` — the posture the device is in. */
  async deviceState(serial: string): Promise<string> {
    return this.runner.exec('-s', serial, 'shell', 'cmd', 'device_state', 'state')
  }

  /**
   * Put the device into a posture, through the **emulator console** rather than the guest.
   *
   * `cmd device_state` changes only Android's framework state: the emulator goes on rendering the
   * screen it had, so the gRPC capture keeps streaming the unfolded panel while the guest believes
   * it is shut. Measured on a Pixel 9 Pro Fold — after `cmd device_state state 0` the stream was
   * still 2152x2076, and `Image.format.foldedDisplay` was null. `adb emu posture` moves the
   * emulator itself: the stream becomes 2424x1080 and `foldedDisplay` fills in.
   *
   * `identifier` is an emulator posture id (1 closed, 2 half-opened, 3 opened), not a
   * `cmd device_state` one — the two vocabularies do not line up, which is what `postures.ts` maps.
   */
  async setPosture(serial: string, identifier: string): Promise<void> {
    const out = await this.runner.exec('-s', serial, 'emu', 'posture', identifier)
    // The console answers `KO: <reason>` on a refusal with a zero exit code, so the text is the
    // only signal that the device did not move.
    if (/^KO\b/m.test(out)) throw new PlatformError(`emu posture ${identifier} refused: ${out.trim()}`)
  }

  /** The keyguard as the window manager has it (`parseKeyguard`). */
  async keyguardState(serial: string): Promise<{ showing: boolean; secure: boolean } | null> {
    const out = await this.runner.exec('-s', serial, 'shell', 'dumpsys', 'window', 'policy')
    return parseKeyguard(out)
  }

  /** Ask the window manager to take the keyguard down. A secure one is not passed: it asks for the credential. */
  async dismissKeyguard(serial: string): Promise<void> {
    await this.runner.exec('-s', serial, 'shell', 'wm', 'dismiss-keyguard')
  }

  // pm clear prints "Failed" with exit code 0 (e.g. unknown package), so the
  // output must be checked — a silent no-op would break flow-runner clearState.
  async clearAppData(serial: string, packageName: string): Promise<void> {
    requirePackageName(packageName)
    const wasOpen = await this.closeBeforeClear(serial, packageName)
    const out = await this.runner.exec('-s', serial, 'shell', 'pm', 'clear', packageName)
    if (!out.includes('Success')) {
      throw new PlatformError(`pm clear failed for ${packageName}: ${out.trim() || 'unknown error'}`)
    }
    // Another app's screen can sit in this app's task, a permission dialog for one. A force-stop leaves that task, and
    // the clear removes it, killing the app's processes, only after it has returned. maestro-runner measured launches
    // killed that way (d80da60); 24 launches here, straight after a clear under such a dialog, were not.
    if (wasOpen) await this.waitForScreens(serial, packageName, this.now() + TASK_GONE_AFTER_CLEAR_MS, (s) => !s.task)
  }

  /**
   * Close an open app before its data is cleared, or Android 14 can kill its next launch: `pm clear` removes the app's
   * task, and while a screen of it has not stopped yet, `ActivityTaskSupervisor` puts off killing the package's processes
   * by a second ("Destroy timeout of remove-task"). A launch just before that second ends is killed with them and never
   * started again, and the app stays on its splash screen (measured: 9 of 9 launches 0.95-1.0 s after the clear). Nothing
   * in dumpsys shows the kill is pending, so it cannot be waited out after the clear. With the app's screens gone first
   * they no longer set it, and a force-stop alone is not enough: they are still closing when it returns. Another app's
   * screen in the task still can, which is what the wait after the clear is for. Android 15 cancels the kill once the
   * process has died (its source).
   *
   * All of it for user 0, whose data and task `pm clear` removes. The app open in a work profile is not waited for; the
   * clear itself still stops it there (Android 14), and leaves its data.
   *
   * Never fails the clear. False when the app had nothing open, or that could not be read.
   */
  private async closeBeforeClear(serial: string, packageName: string): Promise<boolean> {
    // One limit for all of it: a run reset gives a whole clear 10 s.
    const deadline = this.now() + CLOSE_BEFORE_CLEAR_MS
    try {
      const open = await this.appScreens(serial, packageName, CLOSE_BEFORE_CLEAR_MS)
      if (!open.task && !open.screens) return false
      await this.execWithin(Math.max(1, deadline - this.now()), '-s', serial, 'shell', 'am', 'force-stop', '--user', '0', packageName)
    } catch (e) {
      logger.warn(`${serial}: could not close ${packageName} before clearing its data, so its next launch may be killed: ${(e as Error).message.slice(0, 200)}`)
      return false
    }
    await this.waitForScreens(serial, packageName, deadline, (s) => !s.screens)
    return true
  }

  /** Read until `done`, or give up at `deadline` with a warning: the clear and the launch go ahead either way. A read that
   *  fails is tried again, since going ahead on one is the race this waits out. */
  private async waitForScreens(serial: string, packageName: string, deadline: number, done: (s: AppScreens) => boolean): Promise<void> {
    let seen = false
    let failed = 'no time left to look'
    for (let left = deadline - this.now(); left > 0; left = deadline - this.now()) {
      try {
        if (done(await this.appScreens(serial, packageName, left))) return
        seen = true
      } catch (e) {
        failed = (e as Error).message.slice(0, 200)
      }
      await this.sleep(APP_SCREENS_POLL_MS)
    }
    // A read cut off by the deadline is not why, once one before it saw the app.
    logger.warn(`${serial}: could not see ${packageName} close around clearing its data, so its next launch may be killed: ${seen ? 'it is still open' : failed}`)
  }

  /** What the app has open as user 0. */
  private async appScreens(serial: string, packageName: string, timeoutMs: number): Promise<AppScreens> {
    const lines = (await this.execWithin(timeoutMs, '-s', serial, 'shell', LIST_SCREENS)).split('\n')
    // The home screen, the status bar: a device always has a task and a window, so without either this cannot read the list.
    if (!lines.some((l) => /^ +\* Task\{/.test(l)) || !lines.some((l) => /^ +Window #/.test(l))) {
      throw new PlatformError('the device did not list its screens')
    }
    const pkg = packageName.replaceAll('.', '\\.')
    // `A=` is the task's affinity: the package, `:<hash>` after it for a singleInstance activity. An empty affinity prints
    // `I=` and the activity instead. One with a name of its own is missed, and the clear then returns without waiting for it.
    const task = new RegExp(`^ +\\* Task\\{(?!.* U=[1-9]).* (A=\\d+:${pkg}[ :}]|I=${pkg}/)`)
    const screen = new RegExp(`^ +(\\* Hist .*ActivityRecord|Window #\\d+ Window)\\{\\S+ u0 ${pkg}/`)
    return { task: lines.some((l) => task.test(l)), screens: lines.some((l) => screen.test(l)) }
  }

  private execWithin(timeoutMs: number, ...args: string[]): Promise<string> {
    return this.runner.execBounded?.(timeoutMs, ...args) ?? this.runner.exec(...args)
  }

  /** `clearAppData` for an app that may not be installed: nothing installed is nothing to clear. `pm path` prints
   *  `package:<path>` for an installed package, and exits 1 with no output for one that is not. **Only that is "not
   *  installed"**: an offline device or a PackageManager not yet serving fails too, and reading those as nothing to
   *  clear would report a reset that never happened. A name that cannot be a package is not installed either, and
   *  returns before it reaches the device shell: a run reset lets through ids such as `com.example.my-app`, which
   *  `pm path` used to answer as not installed. */
  async clearAppDataIfInstalled(serial: string, packageName: string): Promise<void> {
    if (!PACKAGE_NAME.test(packageName)) return
    let path: string
    try {
      path = await this.runner.exec('-s', serial, 'shell', 'pm', 'path', packageName)
    } catch (e) {
      const { code, stdout, stderr } = e as { code?: unknown; stdout?: unknown; stderr?: unknown }
      if (code === 1 && !String(stdout ?? '').trim() && !String(stderr ?? '').trim()) return
      throw e
    }
    if (!path.includes('package:')) return
    await this.clearAppData(serial, packageName)
  }

  /**
   * Whether the device is in airplane mode — tapflow's network on/off (#607).
   *
   * `cmd connectivity airplane-mode` with **no argument** is the read; there is no `get`
   * subcommand, and asking for one prints the service's help text. Measured on API 34.
   *
   * `settings get global airplane_mode_on` answers the same thing as 1/0, and is deliberately not
   * used: keeping the read and the write in one command family means an image that lacks one lacks
   * the other, so the two cannot disagree about whether this device is supported.
   */
  async airplaneMode(serial: string): Promise<boolean> {
    const out = (await this.execWithin(
      NETWORK_CALL_TIMEOUT_MS, '-s', serial, 'shell', 'cmd', 'connectivity', 'airplane-mode',
    )).trim()
    if (out === 'enabled') return true
    if (out === 'disabled') return false
    // Anything else is the help text or a future wording — **not** "off". Reporting an unreadable
    // answer as online is the false negative this whole path is written to avoid.
    throw new PlatformError(`Cannot read airplane mode state from: ${out || '(empty)'}`)
  }

  /**
   * Put the device in airplane mode, or take it out, and report what it observed.
   *
   * **Returns rather than throwing when the state cannot be confirmed, and that is the whole
   * contract.** The write happens first and the read second, so a failure after the write is a
   * device that has probably already changed — and a caller that cannot tell "the command failed"
   * from "the command landed and I could not confirm it" has no choice but to guess. Guessing here
   * means reporting an offline device as online, which is the one outcome this feature must never
   * produce: a tester signs off offline behaviour they never saw, and the bug goes to the app.
   *
   * A write that fails **does** throw: the device is unchanged and the caller's own before-state is
   * still true, so there is nothing here it needs to be told. One **killed at its bound** may have
   * landed, so it is read back like a write that returned.
   *
   * - `{ confirmed: true, offline }` — wrote and read it back.
   * - `{ confirmed: false, offline }` — the read disagreed. `offline` is what the **device** said;
   *   the command was accepted and had no effect.
   *
   *   This line used to add "which is what an image that does not really support this looks like",
   *   and the test below contradicts it in the same file: an image that does not know the subcommand
   *   **answers non-zero and throws from the write**, so it never reaches this branch. What does
   *   reach it has not been measured, so the branch is named by what was observed and not by a cause.
   * - `{ confirmed: false, offline: <requested> }` — the read failed outright. The write was
   *   accepted, so the requested value is the best evidence there is; it is not a default. The same
   *   answer when the device went into airplane mode and still had a network 5 s later.
   *
   * **The last two are the same shape, and the value is what tells them apart** — a caller comparing
   * `offline` against what it asked for learns which of the two it got, and that is the only place
   * that distinction exists. It is load-bearing: `AndroidAgent.classifyWrite` reads it to decide
   * between `unsupported-device` (the device answered and had not moved) and `state-unconfirmed`
   * (nothing was observed, or a network was still there). Returning the requested value in the disagreement branch would collapse
   * them. Neither is a claim about permanence — see the members' own docs for why.
   */
  async setAirplaneMode(serial: string, on: boolean): Promise<{ confirmed: boolean; offline: boolean }> {
    try {
      await this.execWithin(
        NETWORK_CALL_TIMEOUT_MS, '-s', serial, 'shell', 'cmd', 'connectivity', 'airplane-mode', on ? 'enable' : 'disable',
      )
    } catch (e) {
      if ((e as { killed?: unknown }).killed !== true) throw e
    }
    try {
      const actual = await this.airplaneMode(serial)
      if (actual !== on) return { confirmed: false, offline: actual }
      // Only going offline can be contradicted by what is seen: a device may have no network to come back to.
      const followed = await this.networkFollows(serial, on)
      return { confirmed: followed || !on, offline: actual }
    } catch {
      return { confirmed: false, offline: on }
    }
  }

  /**
   * Wait until the device's default network is gone, or back.
   *
   * The setting reads back at once, and the network follows: measured on API 34 and 36 (2026-12-27, 4 each), open
   * connections died 0.4–0.6 s after the switch and a default network was back 2.1–2.3 s after it, with the first request
   * then succeeding every time. Answering before that made a flow's retry, tapped right after going online, fail (#1552).
   *
   * False only when the time ran out with the network **seen** in the other state. `dumpsys` is not an API, so an output
   * without the line, or a read that fails, leaves what the setting said and is logged. A read cut off by the deadline
   * is not a failed one once an earlier read has seen the network.
   */
  private async networkFollows(serial: string, offline: boolean): Promise<boolean> {
    const deadline = this.now() + NETWORK_FOLLOWS_MS
    let seen = false
    for (let left = NETWORK_FOLLOWS_MS; left > 0; left = deadline - this.now()) {
      let line: string
      try {
        line = await this.execWithin(left, '-s', serial, 'shell', "dumpsys connectivity | grep 'Active default network:'")
      } catch (e) {
        if (seen && (e as { killed?: unknown }).killed === true) break
        logger.warn(`could not read the default network on ${serial}: ${(e as Error).message}`)
        return true
      }
      const network = /Active default network: (\S+)/.exec(line)?.[1]
      if (network === undefined) {
        logger.warn(`could not read the default network on ${serial}`)
        return true
      }
      if ((network === 'none') === offline) return true
      seen = true
      await this.sleep(NETWORK_POLL_MS)
    }
    logger.warn(`${serial} still ${offline ? 'has a' : 'has no'} default network ${NETWORK_FOLLOWS_MS} ms after airplane mode was turned ${offline ? 'on' : 'off'}`)
    return false
  }

  async installApp(serial: string, apkPath: string): Promise<void> {
    try {
      await this.runner.exec('-s', serial, 'install', '-r', apkPath)
    } catch (e) {
      const stderr = (e as { stderr?: string }).stderr?.trim()
      if (stderr) {
        // Judged without adb's "failed to install <path>:" prefix: the path ends in the uploaded
        // build's name, so a build called `fix-ENOSPC.apk` would otherwise read as a full device.
        // Cut by the path we passed rather than up to the first colon, which a build name may contain.
        const prefix = `adb: failed to install ${apkPath}:`
        const reported = stderr.startsWith(prefix)
          ? stderr.slice(prefix.length).trimStart()
          : stderr.replace(/^adb: failed to install [^:]+:\s*/, '')
        // Before the Failure match, which would reduce INSUFFICIENT_STORAGE to a bare code. ENOSPC
        // is not observed, only expected: a write that runs out after the size pre-check passed. The
        // partition cannot be grown without a wipe on a metadata-encrypted user build (tried both
        // config.ini and `qemu-img resize`), so once `StorageReclaim` has freed what it can, the
        // advice is a reset.
        if (/not enough space|INSUFFICIENT_STORAGE|No space left on device|ENOSPC/i.test(reported)) {
          throw new StorageFullError({ cause: e })
        }
        // "Failure [INSTALL_FAILED_...]" → show just the code
        const failureMatch = stderr.match(/Failure\s*\[(.+?)\]/)
        if (failureMatch) throw new ValidationError(failureMatch[1])
        // Strip "adb: failed to install <path>:" prefix and stack trace
        const stripped = reported
          .replace(/\s+at\s+[\w$.]+\([\w.]+:\d+\)[\s\S]*$/, '')
          .trim()
        throw new ValidationError(stripped || stderr)
      }
      throw new ValidationError((e as Error).message, { cause: e })
    }
  }

  /**
   * Launch the app the way the launcher does, and return once its first frame is drawn (`am start -W`). Monkey
   * returns before the app even has focus (measured 0.2–0.36 s against 0.5–0.9 s), so a step sent right after the
   * reply could reach the launcher instead. Monkey stays as the fallback, and its error text is what a failure says.
   */
  async launchApp(
    serial: string,
    packageName: string,
    options?: LaunchOptions,
    defaultsOnly = false,
    onStart?: (deviceTime: string | undefined) => void
  ): Promise<LaunchOptions | undefined> {
    requirePackageName(packageName)
    // Resolved once and reused by whichever launch follows, so a default that falls back costs no second resolve.
    let resolved: { component: string | undefined } | undefined
    const restart = options?.restart ? { restart: true as const } : {}
    if (hasLaunchValues(options)) {
      if (!defaultsOnly) {
        await this.launchFresh(serial, packageName, options!, undefined, onStart)
        return options
      }
      // The relay's per-app defaults, none of them asked for by the caller: what this device cannot take is left out
      // rather than failing a launch that works without it. A caller's own options fail in `launchFresh` instead.
      resolved = { component: await this.launcherComponent(serial, packageName) }
      const deliverable = deliverableDefaults(packageName, options!, resolved.component)
      if (deliverable) {
        await this.launchFresh(serial, packageName, deliverable, resolved.component, onStart)
        return { ...deliverable, ...restart }
      }
    }
    const component = resolved ? resolved.component : await this.launcherComponent(serial, packageName)
    if (options?.restart) {
      if (component) await this.launchFresh(serial, packageName, {}, component, onStart)
      else {
        // Nothing to carry, so monkey can launch what has no single launcher activity, once the app is stopped. A stop
        // that fails is the launch's failure: going on would bring the app forward as it was.
        // The current user's, since that is whose app monkey launches.
        await this.execWithin(FORCE_STOP_MS, '-s', serial, 'shell', 'am', 'force-stop', '--user', 'current', packageName)
        await this.launchWithMonkey(serial, packageName, onStart)
        await this.requireStarted(serial, packageName)
      }
      return { restart: true }
    }
    if (component && await this.startAndWait(serial, component, onStart)) return undefined
    await this.launchWithMonkey(serial, packageName, onStart)
    return undefined
  }

  /**
   * Fails when a stopped app did not come up. With another app's screen on top of its task, monkey brings that forward
   * and exits 0 with the app still stopped (measured, API 34), and it takes no flag to clear the task as `launchFresh`
   * does. A device that cannot say is let through, as monkey's launch always was.
   */
  private async requireStarted(serial: string, packageName: string): Promise<void> {
    const uid = await this.getAppUid(serial, packageName).catch(() => null)
    if (uid === null) return
    const deadline = this.now() + PROCESS_WAIT_MS
    for (;;) {
      const running = await this.processesForUid(serial, uid).catch(() => undefined)
      if (running === undefined || running.length > 0) return
      if (this.now() >= deadline) throw new PlatformError('The app was stopped but did not start again. Another app\'s screen may be open on top of it')
      await this.sleep(PROCESS_POLL_MS)
    }
  }

  async getAppUid(serial: string, packageName: string, timeoutMs = 2_000): Promise<number | null> {
    requirePackageName(packageName)
    const args = ['-s', serial, 'shell', 'cmd', 'package', 'list', 'packages', '-U', packageName]
    const output = this.runner.execBounded
      ? await this.runner.execBounded(timeoutMs, ...args)
      : await this.runner.exec(...args)
    const packageLine = output.split(/\r?\n/).map((line) => line.trim()).find((line) =>
      line.startsWith(`package:${packageName} `) || line === `package:${packageName}`
    )
    // Match a comma-separated list of UIDs, e.g. uid:10123,1010123
    const uidText = packageLine?.match(/(?:^|\s)uid:([\d,]+)(?:\s|$)/)?.[1]
    if (!uidText) return null

    const uids = uidText.split(',')
      .map((s) => Number(s))
      .filter((uid) => Number.isSafeInteger(uid) && uid >= 0)
    if (uids.length === 0) return null
    if (uids.length === 1) return uids[0]!

    // The app is installed for multiple users. The launch targets the current user.
    const userArgs = ['-s', serial, 'shell', 'am', 'get-current-user']
    const userOut = this.runner.execBounded
      ? await this.runner.execBounded(timeoutMs, ...userArgs)
      : await this.runner.exec(...userArgs)
    const currentUser = Number(userOut.trim())

    if (Number.isSafeInteger(currentUser) && currentUser >= 0) {
      // Android UIDs are userId * 100000 + appId.
      const targetUid = uids.find((uid) => Math.floor(uid / 100000) === currentUser)
      if (targetUid !== undefined) return targetUid
    }

    // Another user's uid would stream that user's copy of the app, so an unknown current user streams nothing.
    return null
  }

  async getPackagesForUid(serial: string, uid: number, timeoutMs = 2_000): Promise<string[]> {
    const args = ['-s', serial, 'shell', 'cmd', 'package', 'list', 'packages', '--uid', String(uid)]
    const output = this.runner.execBounded
      ? await this.runner.execBounded(timeoutMs, ...args)
      : await this.runner.exec(...args)
    const packages = output.split(/\r?\n/).map((line) =>
      /^package:([^\s]+)(?:\s|$)/.exec(line.trim())?.[1]
    ).filter((name): name is string => name !== undefined)
    return [...new Set(packages)]
  }

  /** The uid's processes with their names (`ps -A -o PID,NAME -u <uid>`): an app's main process is named as its
   *  package, and its others (`:remote`, workers) after it. */
  async processesForUid(serial: string, uid: number, timeoutMs = 2_000): Promise<Array<{ pid: number; name: string }>> {
    const args = ['-s', serial, 'shell', 'ps', '-A', '-o', 'PID,NAME', '-u', String(uid)]
    let output: string
    try {
      output = this.runner.execBounded
        ? await this.runner.execBounded(timeoutMs, ...args)
        : await this.runner.exec(...args)
    } catch (e) {
      // `ps` exits 1 when the uid has no process (measured, API 34), with its header on stdout: none, not a failure.
      const stdout = (e as { stdout?: unknown }).stdout
      if (typeof stdout !== 'string' || !/^\s*PID\b/.test(stdout)) throw e
      output = stdout
    }
    const processes: Array<{ pid: number; name: string }> = []
    for (const line of output.split(/\r?\n/)) {
      const m = /^\s*(\d+)\s+(\S+)\s*$/.exec(line)
      if (m) processes.push({ pid: Number(m[1]), name: m[2]! })
    }
    return processes
  }

  /** The device's clock as logcat's `-T` reads it, or undefined. */
  deviceTime(serial: string): Promise<string | undefined> {
    return this.readDeviceTime(serial)
  }

  async hasAppProcessForUid(serial: string, uid: number, timeoutMs = 2_000): Promise<boolean> {
    const args = ['-s', serial, 'shell', 'ps', '-A', '-o', 'PID', '-u', String(uid)]
    const output = this.runner.execBounded
      ? await this.runner.execBounded(timeoutMs, ...args)
      : await this.runner.exec(...args)
    return output.split(/\r?\n/).some((line) => /^\d+$/.test(line.trim()))
  }

  /**
   * A launch carrying arguments (#1047), or a restart. Three differences from the plain one, each so that the arguments are applied
   * or the launch fails, never a launch without them:
   * - `env` is refused: Android gives an app's process no environment from outside.
   * - No monkey fallback: monkey cannot carry intent extras. A package with no single launcher activity fails here.
   * - `-S` stops the app first in the same command, since a running app would only be brought forward and its intent
   *   never re-read; and the two `Activity not started` warnings, which the plain launch counts as launched, fail.
   */
  private async launchFresh(
    serial: string,
    packageName: string,
    options: LaunchOptions,
    resolved?: string,
    onStart?: (deviceTime: string | undefined) => void
  ): Promise<void> {
    if (Object.keys(options.env ?? {}).length > 0) {
      throw new ValidationError('env is iOS-only: Android has no way to set an app\'s environment. Pass it in arguments instead, read from the intent extras')
    }
    const component = resolved ?? await this.launcherComponent(serial, packageName)
    if (!component) {
      throw new ValidationError(`Could not find a single launcher activity for ${packageName}, so the launch arguments cannot be delivered`)
    }
    let out: string
    try {
      onStart?.(await this.readDeviceTime(serial))
      const args = ['-s', serial, 'shell', 'timeout', String(AM_START_WAIT_SEC), 'am', 'start', '-S', '-W',
        // The launcher's flags and CLEAR_TASK: `-S` leaves another app's screen (a permission dialog, Settings) on top of
        // the app's task, and the launch then only brought that forward, the app stopped (measured, API 34).
        '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-f', '0x10208000', '-n', component,
        ...androidLaunchExtras(options.arguments),
        '2>&1']
      out = await (this.runner.execBounded?.(hostBound(AM_START_WAIT_SEC), ...args) ?? this.runner.exec(...args))
    } catch (e) {
      out = (e as { stdout?: string }).stdout ?? ''
      // Not `cause: e`: node's message and `cmd` carry the whole argv, argument values included, and the cause is
      // what the agent logs. stderr says why without them.
      if (!out.includes('Starting: Intent')) {
        throw new PlatformError('adb did not finish the launch', { cause: new Error((e as { stderr?: string }).stderr?.trim() || 'no output') })
      }
    }
    const lines = out.split('\n').map((l) => l.trim())
    const failed = lines.find((l) => l.startsWith('Error') || l.startsWith('Exception') || l.startsWith('Warning: Activity not started'))
    if (failed) throw new PlatformError(failed)
  }

  // The launcher activity as `pkg/class`, or undefined. Only that exact shape is taken: with two launcher activities
  // the answer is the system chooser (`android/com.android.internal.app.ResolverActivity`), "No activity found" when
  // there is none, and older images have no `cmd package`. A `$` (an inner class) is refused too, because `adb shell`
  // hands the line to the device shell unquoted. Monkey handles every one of those.
  private async launcherComponent(serial: string, packageName: string): Promise<string | undefined> {
    try {
      // Bounded like the launch below, so a busy package manager cannot spend MCP's 15 s launch deadline here.
      const args = ['-s', serial, 'shell', 'timeout', String(RESOLVE_WAIT_SEC), 'cmd', 'package', 'resolve-activity', '--brief',
        '-c', 'android.intent.category.LAUNCHER', packageName]
      const out = await (this.runner.execBounded?.(hostBound(RESOLVE_WAIT_SEC), ...args) ?? this.runner.exec(...args))
      const last = out.split('\n').map((l) => l.trim()).filter(Boolean).pop()
      const escaped = packageName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return last && new RegExp(`^${escaped}/[\\w.]+$`).test(last) ? last : undefined
    } catch {
      return undefined
    }
  }

  // True once the launch went out. The flags are the launcher's own (NEW_TASK | RESET_TASK_IF_NEEDED, as monkey sets
  // them), so a running app comes forward on the screen it was on rather than gaining a new activity on top. The exit
  // status says little — `am start` exits 0 on some errors, and forwarding it depends on the image — so the output
  // decides: only an `Error` line means nothing started. `Warning: … brought to the front` (already running) and
  // `Status: timeout` (slow, but started) are launches. `-W` waits for the first frame, which can be never (an app
  // that does not draw, a locked screen) while the dashboard's launch has no deadline of its own: the device-side
  // `timeout` bounds it, and running out counts as launched, since the intent was delivered.
  private async readDeviceTime(serial: string): Promise<string | undefined> {
    try {
      const args = ['-s', serial, 'shell', 'date', shellQuote('+%m-%d %H:%M:%S.%3N')]
      const output = this.runner.execBounded
        ? await this.runner.execBounded(2_000, ...args)
        : await this.runner.exec(...args)
      const value = output.trim()
      return /^\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/.test(value) ? value : undefined
    } catch {
      return undefined
    }
  }

  private async startAndWait(serial: string, component: string, onStart?: (deviceTime: string | undefined) => void): Promise<boolean> {
    let out: string
    try {
      onStart?.(await this.readDeviceTime(serial))
      const args = ['-s', serial, 'shell', 'timeout', String(AM_START_WAIT_SEC), 'am', 'start', '-W',
        '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-f', '0x10200000', '-n', component,
        // Measured on API 36: errors go to stdout and the exit status is 0. Folded in on the device for an image that
        // writes them to stderr, which this runner does not return.
        '2>&1']
      out = await (this.runner.execBounded?.(hostBound(AM_START_WAIT_SEC), ...args) ?? this.runner.exec(...args))
    } catch (e) {
      out = (e as { stdout?: string }).stdout ?? ''
      if (!out.includes('Starting: Intent')) return false
    }
    return !out.split('\n').some((l) => l.trim().startsWith('Error'))
  }

  private async launchWithMonkey(serial: string, packageName: string, onStart?: (deviceTime: string | undefined) => void): Promise<void> {
    // monkey reserves 2% of its events for system keys, and on a device with no physical system
    // keys — an emulator whose AVD profile has hw.mainKeys=no, as Pixel profiles do — it aborts
    // with exit 251 before sending any event, the launch included ("SYS_KEYS has no physical keys
    // but with factor 2.0%"). Options must precede the count: monkey stops parsing at it.
    try {
      onStart?.(await this.readDeviceTime(serial))
      const args = ['-s', serial, 'shell', 'monkey', '--pct-syskeys', '0', '-p', packageName, '-c', 'android.intent.category.LAUNCHER', '1']
      await (this.runner.execBounded?.(hostBound(AM_START_WAIT_SEC), ...args) ?? this.runner.exec(...args))
    } catch (e) {
      // The reason reaches a dashboard toast. Node's message leads with the argv — the host's SDK path
      // and the serial — and monkey echoes its own arguments on stderr, so keep only a line that says
      // something: monkey's `** ` diagnostics or adb's own error. A package with no launchable activity
      // leaves neither, because monkey prints that verdict to stdout — but its argument echo (`args: [`)
      // shows it ran. Without the echo, monkey may never have run at all.
      const lines = (e as Error).message.split('\n').map((l) => l.trim())
      const said = lines.find((l) => l.startsWith('** ') || l.startsWith('adb:') || l.startsWith('error:'))
      const ran = lines.some((l) => l.startsWith('args: ['))
      const reason = said?.replace(/^\*\* /, '')
        ?? (ran ? `No launchable activity found for ${packageName}` : 'adb did not finish the launch')
      throw new PlatformError(reason, { cause: e })
    }
  }

  async openUrl(serial: string, url: string): Promise<void> {
    // Bounded on the host like the launch (`hostBound`): a cut call whose intent went out still opened the link.
    // `adb shell` joins its arguments and the device shell parses them again, so the URL is quoted for that shell:
    // an unquoted `&` backgrounds the command and cuts the URL (#1307).
    const args = ['-s', serial, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', shellQuote(url)]
    try {
      await (this.runner.execBounded?.(hostBound(AM_START_WAIT_SEC), ...args) ?? this.runner.exec(...args))
    } catch (e) {
      if (!((e as { stdout?: string }).stdout ?? '').includes('Starting: Intent')) throw e
    }
  }

  /**
   * The screen as a PNG.
   *
   * On a device with several displays, `screencap -p` writes a warning ahead of the PNG (#1118), so the
   * bytes are not an image. The warning is cut here, where the bytes are read, so that every consumer gets
   * a PNG — the MCP reply, the relay's screenshot endpoint and the platform-neutral `DeviceAgent.screenshot()`
   * alike. Bytes with no picture behind the warning are refused: they are not an image, and handing them out
   * would leave every consumer with a broken one. Which display was captured is still the device's choice;
   * pinning it is a separate change (#1118).
   */
  async screenshot(serial: string): Promise<Buffer> {
    const shot = await this.runner.execBinary('-s', serial, 'exec-out', 'screencap', '-p')
    const png = withoutLeadingText(shot)
    if (!isPng(png)) {
      const said = png.subarray(0, 160).toString('utf8').replace(/\s+/g, ' ').trim()
      throw new PlatformError(
        `screencap returned no image on ${serial}: ${png.length} bytes, no PNG signature${said ? ` — "${said}"` : ''}`,
      )
    }
    return png
  }

  /**
   * The screen's UI hierarchy as `uiautomator dump` XML.
   *
   * `uiautomator dump` waits for a second of quiet and fails after ten on a screen that never settles (measured: a
   * running stopwatch, 2 of 2 after 11 s), so every selector step there failed. The tree dump jar reads the same
   * tree with the wait bounded and not fatal (a running stopwatch: 2.0 s, 4 of 4; a still screen: 1.3 s against
   * 2.05 s), and writes the same XML but for three attributes nothing reads (`Dump.java`).
   * `uiautomator dump` stays the fallback: for a device whose image lacks those classes (remembered), or when the jar
   * cannot be pushed or produced no XML. A dump with no XML is an explicit `PlatformError`, never a silent empty tree.
   *
   * `keep`: the caller reads again and again and can say whether the device was just acted on, so its reads may share a
   * connection (`dumpKept`). Without it, a read connects for itself.
   */
  async dumpUiHierarchy(serial: string, timeoutSec = 10, keep?: { actedRecently: () => boolean }): Promise<string> {
    // Before queueing as well: a re-hold due while this dump waits its turn would be queued ahead of it.
    clearTimeout(this.reholdTimers.get(serial))
    this.reholdTimers.delete(serial)
    return this.inDumpQueue(serial, async () => {
      // Through the field server first, on its connection, held or not: no app_process to start (one-shot p50 1306 ms,
      // served ~340 ms, held ~15–300 ms on Pixel_9_tapflow Android 14), and a held connection stays held. The same XML
      // (TreeDump.answer). Anything it cannot answer goes the one-shot way below, as before.
      const started = this.now()
      const served = keep && !this.holdWanted.has(serial)
        ? await this.dumpKept(serial, keep.actedRecently)
        : await this.dumpAlone(serial)
      if (served !== undefined) {
        // A one-shot dump just before this one let the hold go and set a re-hold, which this dump's queueing cleared:
        // set it again, or a recording would stay unheld and its next touch pay the hold (CodeRabbit on #1193).
        if (this.holdWanted.has(serial) && !this.focusedServers?.isHeld(serial)) this.scheduleRehold(serial)
        return served
      }
      // What the server spent comes off the one-shot's budget: together they must fit the relay's 15 s tree deadline.
      timeoutSec = Math.max(1, timeoutSec - Math.ceil((this.now() - started) / 1000))
      // The one-shot dump connects its own UiAutomation, which a held one refuses: let go for it. Held again once dumps stop for
      // REHOLD_AFTER_MS, not after each: a Match or Verify replay dumps before every step, and a hold settling the window
      // list each time (up to 400 ms) would be paid by the replay. Left to the 30 s ping instead, the first tap after a
      // Match or a tree read paid that settling itself, past its up, and went unreported (Compose sample, measured).
      const servers = this.focusedServers
      const jar = this.uidumpDevicePath
      // A re-hold due during a long dump would run right after it and take the connection back between two dumps.
      clearTimeout(this.reholdTimers.get(serial))
      this.reholdTimers.delete(serial)
      if ((servers?.isHeld(serial) || servers?.isKept(serial)) && jar) await servers.request(serial, jar, 'release')
      try {
        return await this.dumpNow(serial, timeoutSec)
      } finally {
        if (this.holdWanted.has(serial)) this.scheduleRehold(serial)
      }
    })
  }

  /**
   * A dump on the connection the last one left up, when that is safe, and on a new one that is left up when it is not.
   * A new connection counts 300 ms of quiet from its start, so a poll of a still screen cost ~330 ms a read, ~5 ms on
   * a kept one (measured, Android 9, 14 and 16). That quiet is also what keeps a read from answering mid-change, and
   * what gives a screen time to show what follows: an error drawn after a result, which the next step checks is not
   * there. Compose tells UiAutomation nothing, so a kept connection does neither. Hence a new one:
   * - soon after an action (`ActionClock`): the screen it is about to replace is still up;
   * - until two reads in a row, the second on a new connection, have answered with the same screen. Each half was
   *   measured as a false pass: the changed screen answered from the kept read missed an error 50–250 ms after the
   *   result 98 times of 135 (0 when read again), and trusted from its first answer, one 350–650 ms after it 35 times
   *   of 48 (10 with every read on a new connection).
   * So the fast answer is only ever given for a screen that has been still, and one that never is (a stopwatch) is
   * read as if nothing were kept.
   */
  private async dumpKept(serial: string, actedRecently: () => boolean): Promise<string | undefined> {
    const last = this.keptXml.get(serial)
    let xml: string | undefined
    if (last?.still && this.focusedServers?.isKept(serial) && !actedRecently()) {
      xml = await this.dumpViaServer(serial, 'dump')
      // Not answered: the one-shot dump's to try, as for any read.
      if (xml === undefined) { this.forgetKept(serial); return undefined }
      if (xml !== last.xml) xml = undefined
    }
    xml ??= await this.dumpViaServer(serial, 'dump-keep')
    this.forgetKept(serial)
    if (xml !== undefined && this.focusedServers?.isKept(serial)) {
      this.keptXml.set(serial, { xml, still: xml === last?.xml })
      // Nothing says a flow is over, or was cancelled: the reads stopping does. While it is up, a Views app sees
      // accessibility on, and no other UiAutomation can connect.
      const timer = setTimeout(() => { void this.releaseKept(serial, timer).catch(() => {}) }, KEPT_IDLE_MS)
      timer.unref?.()
      this.keptTimers.set(serial, timer)
    }
    return xml
  }

  /** A dump that shares nothing: a connection left up by another reader's is let go first, unless it is a recording's. */
  private async dumpAlone(serial: string): Promise<string | undefined> {
    const jar = this.uidumpDevicePath
    if (this.focusedServers?.isKept(serial) && jar) await this.focusedServers.request(serial, jar, 'release')
    return this.dumpViaServer(serial, 'dump')
  }

  private forgetKept(serial: string): void {
    clearTimeout(this.keptTimers.get(serial))
    this.keptTimers.delete(serial)
    this.keptXml.delete(serial)
  }

  /** Write the rotation lock with no dump's connection up: a UiAutomation connection puts back the lock it found when it
   *  closes, undoing what was written meanwhile (`UiAutomationConnection.disconnect`). In the queue, so that a dump
   *  running or waiting when the turn was asked for cannot leave one up, nor a later one connect during the write. */
  private async writeRotation(serial: string, ...lock: string[]): Promise<void> {
    await this.inDumpQueue(serial, async () => {
      await this.letGoOfKept(serial).catch(() => {})
      await this.runner.exec('-s', serial, 'shell', 'wm', 'user-rotation', ...lock)
    })
  }

  private async releaseKept(serial: string, timer: ReturnType<typeof setTimeout>): Promise<void> {
    await this.inDumpQueue(serial, async () => {
      // A dump that was queued ahead of this has set its own.
      if (this.keptTimers.get(serial) === timer) await this.letGoOfKept(serial)
    })
  }

  /** Only inside `inDumpQueue`. */
  private async letGoOfKept(serial: string): Promise<void> {
    this.forgetKept(serial)
    const jar = this.uidumpDevicePath
    // Asked only of a server that is up: a request starts one, which nobody wants on a device that has gone.
    if (this.focusedServers?.isKept(serial) && jar) await this.focusedServers.request(serial, jar, 'release')
  }

  private async dumpViaServer(serial: string, op: 'dump' | 'dump-keep'): Promise<string | undefined> {
    if (!this.focusedServers || this.uidumpUnsupported.has(serial)) return undefined
    const jar = await this.pushUidump(serial)
    if (!jar) return undefined
    const outcome = await this.focusedServers.request(serial, jar, op, String(UIDUMP_IDLE_MS), (UIDUMP_TIMEOUT_SEC + 1) * 1000)
    this.noteStart(serial, outcome)
    if (!outcome.sent || outcome.out === null) return undefined
    const answer = parseJsonLine(outcome.out) as { xml?: unknown; error?: unknown } | null
    if (typeof answer?.xml !== 'string') {
      // Warn, not debug: a dump that falls back is a tree read that may then fail, and the reason is gone otherwise.
      logger.warn(`${serial}: field server dump fell back: ${typeof answer?.error === 'string' ? answer.error.slice(0, 200) : 'no XML'}`)
      return undefined
    }
    return hierarchyXml(Buffer.from(answer.xml, 'base64').toString('utf8'))
  }

  /** A server that could not start may be missing its jar (a wiped emulator on the same serial): pushed again next time. */
  private noteStart(serial: string, outcome: { startFailed?: true }): void {
    if (outcome.startFailed) this.uidumpPushed.delete(serial)
  }

  private scheduleRehold(serial: string): void {
    clearTimeout(this.reholdTimers.get(serial))
    const timer = setTimeout(() => {
      this.reholdTimers.delete(serial)
      void this.pingFocusedServer(serial).catch(() => {})
    }, REHOLD_AFTER_MS)
    timer.unref?.()
    this.reholdTimers.set(serial, timer)
  }

  /**
   * Keep the field server's UiAutomation connection for as long as a person is recorded on the device (P4), or let it
   * go: a touch's hit through a held connection costs its walk and a cleared cache (30–45 ms), against p50 140 ms
   * connecting per request, which outlasts a tap. A tree dump through the server keeps it; one the server cannot answer
   * lets go of it for the one-shot dump, and the next hit or ping holds it again.
   */
  async holdConnection(serial: string, on: boolean): Promise<void> {
    if (on) this.holdWanted.add(serial)
    else { this.holdWanted.delete(serial); clearTimeout(this.reholdTimers.get(serial)); this.reholdTimers.delete(serial) }
    const servers = this.focusedServers
    if (!servers) return
    await this.inDumpQueue(serial, async () => {
      if (!on && !servers.isHeld(serial)) return
      const jar = await this.pushUidump(serial)
      if (jar) this.noteStart(serial, await servers.request(serial, jar, on ? 'hold' : 'release'))
    })
  }

  // One UiAutomation connection per device at a time: every jar run, the dump fallback, and a rotation (`writeRotation`), waits its turn.
  private async inDumpQueue<T>(serial: string, run: () => Promise<T>): Promise<T> {
    const previous = this.dumpQueue.get(serial) ?? Promise.resolve()
    const mine = previous.catch(() => {}).then(run)
    this.dumpQueue.set(serial, mine)
    try {
      return await mine
    } finally {
      if (this.dumpQueue.get(serial) === mine) this.dumpQueue.delete(serial)
    }
  }

  /**
   * The focused text field and the soft keyboard, through the jar's `Focused read` (#1135): ~30 ms through the device's
   * field server, ~1 s when it runs on its own (starting app_process). `null` when the jar cannot run. The answer can
   * hold what a person typed: never logged.
   */
  async readFocused(serial: string): Promise<FocusedRead | null> {
    return this.inDumpQueue(serial, async () => {
      const jar = await this.pushUidump(serial)
      if (!jar) return null
      // A read changes nothing, so one the server lost is asked again the slow way.
      const served = await this.viaServer(serial, jar, 'read')
      if (served) return parseJsonLine(served) as FocusedRead | null
      const out = await this.runner.exec(
        '-s', serial, 'exec-out', `CLASSPATH=${jar}:/system/framework/uiautomator.jar`,
        'timeout', String(UIDUMP_TIMEOUT_SEC), 'app_process', '/system/bin', 'dev.tapflow.uidump.Focused', 'read',
      ).catch(() => '')
      const read = parseJsonLine(out) as FocusedRead | null
      if (!read) this.uidumpPushed.delete(serial)
      return read
    })
  }

  /**
   * Where touches meant for `targets` land (#1125), through the jar's `Focused reach` (`Reach.java`): the node that takes
   * a touch at a point, read from the accessibility tree's windows, drawing order and touch flags. `null` when the jar
   * cannot run here. The targets go as base64 JSON, the way `set` sends its text.
   *
   * A point that could not be read is asked again: a screen just coming up is in the tree before its window is in the
   * list, and a touch sent then was lost (3 of 180, and 0 of 180 asking again; every one resolved on the first ask,
   * 110–160 ms, measured on Android 14 and 16). Not while a person is recorded: this waits in the queue their hits use.
   */
  async reach(serial: string, targets: ReachTarget[]): Promise<ReachResult[] | null> {
    const execInput = this.runner.execInput?.bind(this.runner)
    return this.inDumpQueue(serial, async () => {
      const jar = await this.pushUidump(serial)
      if (!jar) return null
      const body = JSON.stringify(targets)
      const started = this.now()
      const served = await this.viaServer(serial, jar, 'reach', body)
      const read = (out: string | null | undefined) => (parseJsonLine(out ?? '') as { results?: ReachResult[] } | null)?.results ?? null
      if (served !== undefined) {
        const results = read(served)
        return results && results.length === targets.length ? this.askUnreadAgain(serial, jar, targets, results, started) : results
      }
      if (!execInput) return null
      const out = await execInput(
        `${Buffer.from(body, 'utf8').toString('base64')}\n`, (UIDUMP_TIMEOUT_SEC + 2) * 1000,
        '-s', serial, 'shell', `CLASSPATH=${jar}:/system/framework/uiautomator.jar`,
        'timeout', String(UIDUMP_TIMEOUT_SEC), 'app_process', '/system/bin', 'dev.tapflow.uidump.Focused', 'reach',
      ).catch(() => '')
      return read(out)
    })
  }

  private async askUnreadAgain(serial: string, jar: string, targets: ReachTarget[], results: ReachResult[], started: number): Promise<ReachResult[]> {
    const answers = [...results]
    for (let i = 0; i < REACH_AGAIN_MAX; i++) {
      const unread = answers.flatMap((r, at) => (r.state === 'unknown' && r.reason === REACH_UNREAD ? [at] : []))
      if (unread.length === 0 || this.holdWanted.has(serial) || this.now() - started >= REACH_AGAIN_WITHIN_MS) break
      await this.sleep(REACH_AGAIN_MS)
      const served = await this.viaServer(serial, jar, 'reach', JSON.stringify(unread.map((at) => targets[at])))
      const again = (parseJsonLine(served ?? '') as { results?: ReachResult[] } | null)?.results
      // Not answered: what the first ask said stands.
      if (!again || again.length !== unread.length) break
      unread.forEach((at, n) => { answers[at] = again[n]! })
    }
    return answers
  }

  /**
   * What a touch-down at a point hit, through the field server's `hit` (Flow Capture P4, `Hit.java`): the point as a
   * fraction of the screen as drawn. Only through the server — the one-shot run's ~1 s start would answer after the
   * touch changed the screen. `null` when there is no server or no answer; `writtenAt` is when the request went out,
   * on `performance.now()`, which the answer's device times are set against.
   */
  async hitTest(serial: string, x: number, y: number): Promise<{ answer: string; writtenAt: number } | null> {
    if (!this.focusedServers) return null
    const servers = this.focusedServers
    return this.inDumpQueue(serial, async () => {
      const jar = await this.pushUidump(serial)
      if (!jar) return null
      // A server restarted since (an answer it missed, its idle exit) holds nothing: held again first.
      if (this.holdWanted.has(serial) && !servers.isHeld(serial) && servers.mayHold(serial)) this.noteStart(serial, await servers.request(serial, jar, 'hold'))
      const outcome = await servers.request(serial, jar, 'hit', `${x.toFixed(5)} ${y.toFixed(5)}`)
      if (outcome.startFailed) this.uidumpPushed.delete(serial)
      return outcome.sent && outcome.out !== null ? { answer: outcome.out, writtenAt: outcome.writtenAt } : null
    })
  }

  /** Start the device's field server, or keep it from its idle exit, without a UiAutomation connection: while a person
   *  is recorded, so a touch after a pause is not the one that waits ~1 s for app_process. */
  async pingFocusedServer(serial: string): Promise<void> {
    if (!this.focusedServers) return
    const servers = this.focusedServers
    await this.inDumpQueue(serial, async () => {
      const jar = await this.pushUidump(serial)
      if (!jar) return
      // A hold a dump let go of, or a restarted server lost, comes back here before a touch has to wait for it.
      this.noteStart(serial, await servers.request(serial, jar, this.holdWanted.has(serial) && !servers.isHeld(serial) && servers.mayHold(serial) ? 'hold' : 'ping'))
    })
  }

  /** `dumpsys gfxinfo <pkg> framestats`: the app's recent frames (P4). Read on a binder thread of the app, not its UI
   *  thread; ~40 ms (measured). '' when it cannot be read. */
  async framestats(serial: string, pkg: string): Promise<string> {
    if (!PACKAGE_NAME.test(pkg)) return ''
    const args = ['-s', serial, 'shell', 'dumpsys', 'gfxinfo', pkg, 'framestats']
    return (this.runner.execBounded?.(FRAMESTATS_TIMEOUT_MS, ...args) ?? this.runner.exec(...args)).catch(() => '')
  }

  /**
   * Type `text` into the focused field with `ACTION_SET_TEXT` (#1135), where typing it would land: at the caret, over
   * the selection (a select-all first makes it the whole value). The field takes it whatever the keyboard's language or
   * composition, with no clipboard and no key events (Appium's sendKeys does the same). The text goes on stdin as
   * base64 — never argv, where `ps` and a failed exec's message would show it, and it can be a password.
   */
  async setFocusedText(serial: string, text: string): Promise<SetTextResult> {
    if (!this.runner.execInput) return 'unavailable'
    const execInput = this.runner.execInput.bind(this.runner)
    return this.inDumpQueue(serial, async () => {
      const jar = await this.pushUidump(serial)
      if (!jar) return 'unavailable'
      const served = await this.viaServer(serial, jar, 'set', text)
      if (served !== undefined) {
        const result = served === null ? undefined : (parseJsonLine(served) as { result?: string } | null)?.result
        if (SET_TEXT_RESULTS.has(result ?? '')) return result as SetTextResult
        if (served !== null) logUnusable(serial, 'set', served)
        return 'failed'
      }
      const out = await execInput(
        `${Buffer.from(text, 'utf8').toString('base64')}\n`, (UIDUMP_TIMEOUT_SEC + 2) * 1000,
        '-s', serial, 'shell', `CLASSPATH=${jar}:/system/framework/uiautomator.jar`,
        'timeout', String(UIDUMP_TIMEOUT_SEC), 'app_process', '/system/bin', 'dev.tapflow.uidump.Focused', 'set',
      ).catch(() => '')
      const result = (parseJsonLine(out) as { result?: string } | null)?.result
      if (SET_TEXT_RESULTS.has(result ?? '')) return result as SetTextResult
      logUnusable(serial, 'set', out)
      return 'failed'
    })
  }

  /** Press the focused field's IME action (Done, Next, Search, …) with `ACTION_IME_ENTER`, API 30+ (#1135). */
  async imeAction(serial: string): Promise<'ok' | 'no-focus' | 'rejected' | 'unsupported' | 'failed'> {
    return this.inDumpQueue(serial, async () => {
      const jar = await this.pushUidump(serial)
      if (!jar) return 'failed'
      const served = await this.viaServer(serial, jar, 'ime')
      const out = served !== undefined ? served ?? '' : await this.runner.exec(
        '-s', serial, 'exec-out', `CLASSPATH=${jar}:/system/framework/uiautomator.jar`,
        'timeout', String(UIDUMP_TIMEOUT_SEC), 'app_process', '/system/bin', 'dev.tapflow.uidump.Focused', 'ime',
      ).catch(() => '')
      const result = (parseJsonLine(out) as { result?: string } | null)?.result
      if (result === 'ok' || result === 'no-focus' || result === 'rejected' || result === 'unsupported') return result
      logUnusable(serial, 'ime', out)
      return 'failed'
    })
  }

  /**
   * Whether the soft keyboard is up, and where it takes touches, from `dumpsys window InputMethod` (#1135): about
   * 30 ms (measured), outside the dump queue. A docked keyboard's touchable region is the jar's input-method window
   * bounds exactly (measured); a hidden keyboard reads `isVisible=false`. `null` when the output cannot be read.
   */
  async imeWindow(serial: string): Promise<ImeWindow | null> {
    const out = await this.runner.exec('-s', serial, 'shell', 'dumpsys', 'window', 'InputMethod').catch(() => null)
    return out === null ? null : parseImeWindow(out)
  }

  /**
   * The package of the device's home screen, for telling a tap on it from one in an app (Flow Capture's `onHome`). Read
   * once per device: the launcher does not change under a recording. `null` when no single one is the default (the
   * system's chooser answers then, as package `android`), and a failed read is asked again next time.
   */
  homePackage(serial: string): Promise<string | null> {
    let known = this.homePackages.get(serial)
    if (!known) {
      // Bounded: a hung read would stay cached, and every keyboard read after it waits on this one (`Promise.all`).
      const args = ['-s', serial, 'shell', 'cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.HOME']
      known = (this.runner.execBounded?.(HOME_PACKAGE_TIMEOUT_MS, ...args) ?? this.runner.exec(...args))
        .then((out) => parseHomePackage(out))
        .catch(() => { this.homePackages.delete(serial); return null })
      this.homePackages.set(serial, known)
    }
    return known
  }

  private async dumpNow(serial: string, timeoutSec: number): Promise<string> {
    if (!this.uidumpUnsupported.has(serial)) {
      const jar = await this.pushUidump(serial)
      if (jar) {
        const output = await this.runner.exec(
          '-s', serial, 'exec-out',
          `CLASSPATH=${jar}:/system/framework/uiautomator.jar`,
          // Its own work is bounded (the idle wait, then a second at most for a window), so a short cap: with
          // `uiautomator dump` after it, the two must fit the relay's 15 s tree deadline.
          'timeout', String(Math.min(timeoutSec, UIDUMP_TIMEOUT_SEC)), 'app_process', '/system/bin', 'dev.tapflow.uidump.TreeDump', '/dev/tty', String(UIDUMP_IDLE_MS),
        ).catch((e: unknown) => (e as { stdout?: string }).stdout ?? '')
        const xml = hierarchyXml(output)
        if (xml) return xml
        // `exec-out` does not carry the exit status, so the marker is what says the image is the problem.
        if (output.includes('TAPFLOW_UIDUMP_UNSUPPORTED')) {
          this.uidumpUnsupported.add(serial)
          logger.warn(`tree dump unsupported on ${serial}, using uiautomator dump: ${output.trim().slice(0, 200)}`)
        } else {
          // The jar may be gone: a wiped emulator comes back on the same serial with an empty /data/local/tmp. Push
          // again next time rather than fall back for the rest of the agent's life.
          this.uidumpPushed.delete(serial)
        }
      }
    }
    return this.dumpWithUiautomator(serial, timeoutSec)
  }

  // The jar's path on the device, named by its content so a device never runs a stale one; undefined if it cannot be
  // pushed (the dump then falls back). Once per serial for the agent's life.
  private pushUidump(serial: string): Promise<string | undefined> {
    let pushed = this.uidumpPushed.get(serial)
    if (!pushed) {
      pushed = (async () => {
        try {
          this.uidumpDevicePath ??= `/data/local/tmp/tapflow-uidump-${createHash('sha256').update(readFileSync(UIDUMP_JAR)).digest('hex').slice(0, 12)}.jar`
          await this.runner.exec('-s', serial, 'push', UIDUMP_JAR, this.uidumpDevicePath)
          return this.uidumpDevicePath
        } catch (e) {
          logger.warn(`could not push the tree dump to ${serial}, using uiautomator dump: ${(e as Error).message.slice(0, 200)}`)
          return undefined
        }
      })()
      this.uidumpPushed.set(serial, pushed)
    }
    return pushed
  }

  // uiautomator waits for an idle window, so screens with continuous animation
  // can block forever — the device-side toybox `timeout` kills the dump and we
  // surface an explicit error instead of hanging (never a silent empty tree).
  private async dumpWithUiautomator(serial: string, timeoutSec: number): Promise<string> {
    const output = await this.runner.exec(
      '-s', serial, 'exec-out',
      'timeout', String(timeoutSec), 'uiautomator', 'dump', '/dev/tty',
    )
    const xml = hierarchyXml(output)
    if (!xml) {
      const detail = output.trim().slice(0, 200)
      const reason = `uiautomator dump produced no XML within ${timeoutSec}s`
      const hint = ' — screens with continuous animation block the dump; retry on a settled screen'
      throw new DumpNoXmlError(reason + (detail ? ` (${detail})` : '') + hint, reason + hint)
    }
    return xml
  }

  // rotation is an Android user_rotation value (0=portrait, 3=canonical landscape home-left/punch-right).
  // `wm user-rotation lock` over legacy `settings put system user_rotation`: the latter is silently
  // ignored on newer Android (API 35+) — the display never rotates, only a rotation-suggestion appears.
  // wm user-rotation locks regardless of auto-rotate and works on API 34 through 37 alike.
  async setRotation(serial: string, rotation: 0 | 1 | 2 | 3): Promise<void> {
    await this.writeRotation(serial, 'lock', String(rotation))
  }

  /**
   * The rotation lock `setRotation` writes: `free` when the device auto-rotates, else the locked
   * quarter. Read with the same command family, so an image that lacks one lacks the other. The
   * output is `free` or `lock 3`, measured on API 34.
   */
  async getUserRotation(serial: string): Promise<{ mode: 'free' } | { mode: 'lock'; rotation: 0 | 1 | 2 | 3 }> {
    const out = (await this.runner.exec('-s', serial, 'shell', 'wm', 'user-rotation')).trim()
    if (out === 'free') return { mode: 'free' }
    const lock = /^lock ([0-3])$/.exec(out)
    if (lock) return { mode: 'lock', rotation: Number(lock[1]) as 0 | 1 | 2 | 3 }
    // An answer this cannot read is not "free": the caller would leave a landscape lock in place.
    throw new PlatformError(`Cannot read the rotation lock from: ${out || '(empty)'}`)
  }

  /** Let Android rotate with the device again (`wm user-rotation free`): what an AVD comes with. */
  async freeRotation(serial: string): Promise<void> {
    await this.writeRotation(serial, 'free')
  }

  /**
   * How far an emulator's body is turned clockwise, from the **console's** accelerometer — no gRPC, so it
   * reads a device streaming over scrcpy too. Gravity is +9.81 on the axis pointing up (measured): upright
   * reads y+, a quarter clockwise x−, upside down y−, a quarter anticlockwise x+. Null when the reading is
   * not one of those — lying flat, or an answer this cannot parse.
   */
  async readBodyRotation(serial: string): Promise<0 | 90 | 180 | 270 | null> {
    const out = await this.runner.exec('-s', serial, 'emu', 'sensor', 'get', 'acceleration')
    const m = /acceleration\s*=\s*(-?[\d.e+-]+):(-?[\d.e+-]+):(-?[\d.e+-]+)/.exec(out)
    if (!m) return null
    const [x, y] = [Number(m[1]), Number(m[2])]
    if (Math.max(Math.abs(x), Math.abs(y)) < 7) return null
    if (Math.abs(y) >= Math.abs(x)) return y > 0 ? 0 : 180
    return x < 0 ? 90 : 270
  }

  /** Turn an emulator's body a quarter clockwise (`emu rotate`) — relative, so the caller reads before and after. */
  async rotateBodyClockwise(serial: string): Promise<void> {
    const out = await this.runner.exec('-s', serial, 'emu', 'rotate')
    if (/^KO\b/m.test(out)) throw new PlatformError(`emu rotate refused: ${out.trim()}`)
  }

  async sendInput(serial: string, ...args: string[]): Promise<void> {
    await this.runner.exec('-s', serial, 'shell', 'input', ...args)
  }

  // `adb shell input text` runs in the device shell, which splits on spaces and
  // interprets shell metacharacters — encode spaces as %s and backslash-escape
  // the rest. ASCII only (the `input text` command can't emit arbitrary
  // Unicode without a custom IME); non-ASCII is dropped with a thrown error so
  // callers don't silently believe it typed.
  async inputText(serial: string, text: string): Promise<void> {
    if (/[^\x20-\x7e]/.test(text)) {
      throw new PlatformError('Android input text supports ASCII only — non-ASCII characters require a custom IME (not supported)')
    }
    try {
      await this.runner.exec('-s', serial, 'shell', 'input', 'text', encodeAdbInputText(text))
    } catch (e) {
      // The text is in argv, and a failed exec's message is the whole command line: it would reach the agent's log
      // and the client's step failure, and the text can be a flow's secret. Said without it, and without the cause.
      const code = (e as { code?: unknown }).code
      throw new PlatformError(`adb input text failed${code !== undefined ? ` (exit ${String(code)})` : ''}`)
    }
  }

  async sendKeyEvent(serial: string, keyCode: string): Promise<void> {
    await this.runner.exec('-s', serial, 'shell', 'input', 'keyevent', keyCode)
  }

  /**
   * Presses the keys together, holding each until the last is down — the only adb form that carries a
   * meta state, since `keyevent` sends every key on its own. Answers false where `input` has no such
   * command (Android below 13): it prints its usage and the shell still exits 0, so the output is the
   * only sign that nothing was pressed. That output goes to stderr, which the runner drops, hence the
   * redirect — interpreted by the device's shell, not ours. Exit 0 was measured on API 28 only; an
   * `input` that exits non-zero instead rejects with the same text on the error's `stdout`, and is the
   * same answer rather than a failed dispatch.
   */
  async sendKeyCombination(serial: string, keyCodes: string[]): Promise<boolean> {
    const unknown = (out: unknown) => typeof out === 'string' && /Unknown command/.test(out)
    try {
      return !unknown(await this.runner.exec('-s', serial, 'shell', 'input', 'keycombination', ...keyCodes, '2>&1'))
    } catch (e) {
      if (unknown((e as { stdout?: unknown } | null)?.stdout)) return false
      throw e
    }
  }

  /**
   * Enabled and disabled package names, for Lean mode. Disabled is **every package minus the enabled
   * ones**, not `-d`: a `-d` read that came back empty would say a disabled app is gone, and a
   * missing app is one Lean mode stops tracking. Both reads must name `android`, or neither is trusted.
   */
  async packageStates(serial: string): Promise<{ enabled: Set<string>; disabled: Set<string> }> {
    const list = async (...flag: string[]) => new Set(
      (await this.runner.exec('-s', serial, 'shell', 'pm', 'list', 'packages', ...flag))
        .split('\n').map((l) => l.trim()).filter((l) => l.startsWith('package:')).map((l) => l.slice('package:'.length)),
    )
    const all = await list()
    const enabled = await list('-e')
    if (!all.has('android') || !enabled.has('android')) throw new PlatformError('pm gave no usable package list yet')
    return { enabled, disabled: new Set([...all].filter((p) => !enabled.has(p))) }
  }

  /** `pm` prints its errors with exit code 0, so "new state" in the output is what says it took. */
  async setPackageEnabled(serial: string, pkg: string, enabled: boolean): Promise<void> {
    const out = await this.runner.exec('-s', serial, 'shell', 'pm', enabled ? 'enable' : 'disable-user', '--user', '0', pkg)
    if (!out.includes('new state')) throw new PlatformError(`pm ${enabled ? 'enable' : 'disable-user'} ${pkg} failed: ${out.trim() || 'no output'}`)
  }

  /** Whether an installed package runs an update from /data/app rather than its /system version. */
  async hasSystemUpdates(serial: string, pkg: string): Promise<boolean> {
    const out = await this.runner.exec('-s', serial, 'shell', 'pm', 'path', pkg)
    return out.split('\n').some((l) => l.trim().startsWith('package:/data/app/'))
  }

  /**
   * Roll a system app back to its /system version. `pm` exits 1 here even when it succeeds —
   * measured on API 35, with and without an update to remove — so its output is what says it took.
   */
  async uninstallSystemUpdates(serial: string, pkg: string): Promise<void> {
    let out: string
    try {
      out = await this.runner.exec('-s', serial, 'shell', 'pm', 'uninstall-system-updates', pkg)
    } catch (e) {
      out = (e as { stdout?: string }).stdout ?? ''
      if (!out.includes('Success')) throw new PlatformError(`pm uninstall-system-updates ${pkg} failed: ${(e as Error).message}`, { cause: e })
    }
    if (!out.includes('Success')) throw new PlatformError(`pm uninstall-system-updates ${pkg} failed: ${out.trim() || 'no output'}`)
  }

  /** A file's contents, or `null` when it does not exist — told apart from an empty file. */
  async readDeviceFile(serial: string, path: string): Promise<string | null> {
    const out = await this.runner.exec('-s', serial, 'shell', `if [ -f ${path} ]; then cat ${path}; else echo ${NO_FILE}; fi`)
    return out.trim() === NO_FILE ? null : out.replace(/\r?\n$/, '')
  }

  /**
   * Written to a temp file, renamed into place and synced, so an `emu kill` right after cannot leave
   * half a file or one still in the guest's page cache. Base64, so the content never meets the shell.
   */
  async writeDeviceFile(serial: string, path: string, content: string): Promise<void> {
    const b64 = Buffer.from(content).toString('base64')
    await this.runner.exec('-s', serial, 'shell', `echo ${b64} | base64 -d > ${path}.tmp && mv ${path}.tmp ${path} && sync`)
  }

  async removeDeviceFile(serial: string, path: string): Promise<void> {
    await this.runner.exec('-s', serial, 'shell', `rm -f ${path} && sync`)
  }

  async shutdown(serial: string): Promise<void> {
    await this.runner.exec('-s', serial, 'emu', 'kill')
  }

  async pkill(serial: string, pattern: string): Promise<void> {
    await this.runner.exec('-s', serial, 'shell', 'pkill', '-f', pattern)
  }
}

// The XML document in a dump's output, without the status lines around it; undefined when it is missing or cut off.
function hierarchyXml(output: string): string | undefined {
  const start = output.indexOf('<?xml') >= 0 ? output.indexOf('<?xml') : output.indexOf('<hierarchy')
  const end = output.lastIndexOf('</hierarchy>')
  return start < 0 || end < 0 ? undefined : output.slice(start, end + '</hierarchy>'.length)
}

// The part of the relay's defaults `launchFresh` can deliver, or undefined when none of it can. A relay that knows this
// agent has no `launch-env` sends no env default, so env here means a relay that checked less.
function deliverableDefaults(packageName: string, options: LaunchOptions, component: string | undefined): LaunchOptions | undefined {
  if (Object.keys(options.env ?? {}).length > 0) console.warn(`[tapflow] ${packageName}: env defaults left out — Android cannot set an app's environment`)
  if (Object.keys(options.arguments ?? {}).length === 0) return undefined
  if (!component) {
    console.warn(`[tapflow] ${packageName}: no single launcher activity, so its launch defaults were left out and the app launched without them`)
    return undefined
  }
  return { arguments: options.arguments }
}

/** What the jar's `Focused read` prints: device pixels, in the display's space. */
/** An Android package name: nothing a device shell would read as more than one word. */
const PACKAGE_NAME = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/

/** For a package name that reaches `adb shell` from outside the device: `app:clear-state` (a flow's `clearState`,
 *  MCP), or an uploaded APK's manifest, through its launch, the app log watch a launch starts, and the data clear
 *  before its install. adb joins what follows `shell` with spaces and the device shell parses the line again,
 *  so `com.x; touch f` ran `touch f` as `shell`. Refused rather than quoted: no real package needs quoting, and a
 *  ValidationError says what was wrong where a quoted name would only fail later as "unknown package". Names this
 *  wrapper reads back from the device (Lean mode's `pm list`) do not pass through here, and `android` would not pass. */
function requirePackageName(name: string): void {
  if (!PACKAGE_NAME.test(name)) throw new ValidationError(`Not an Android package name: ${JSON.stringify(name)}`)
}

const FRAMESTATS_TIMEOUT_MS = 3_000
const REHOLD_AFTER_MS = 3_000
/** How long a tree dump's connection outlives the last dump on it: longer than a poll's gaps (at most 1.5 s). */
const KEPT_IDLE_MS = 2_000
/** What `Reach.java` answers when nothing it lists at the point leads to the element. Its window may not be listed yet, on
 *  a screen just coming up; or it is drawn outside its parent's bounds, which no second ask changes: that costs one. */
const REACH_UNREAD = 'no point of it could be read'
const REACH_AGAIN_MS = 50
const REACH_AGAIN_MAX = 2
/** No further ask once the check has taken this long: its callers wait 2 s, and a slow device's one ask can take that. */
const REACH_AGAIN_WITHIN_MS = 200

export interface FocusedRead {
  identifier?: string
  frame?: { x: number; y: number; width: number; height: number }
  secure?: boolean
  value?: string
  reason?: string
  keyboard?: { x: number; y: number; width: number; height: number }
  language?: string
}

export type SetTextResult = 'ok' | 'transformed' | 'refused' | 'rejected' | 'no-focus' | 'cannot-append-secure' | 'unavailable' | 'failed'
const SET_TEXT_RESULTS = new Set<string>(['ok', 'transformed', 'refused', 'rejected', 'no-focus', 'cannot-append-secure'])

/**
 * Why a set or an IME action came back `failed`, which said nothing (Android 16, wdio demo app: four in one evening,
 * no reason anywhere). Only the jar's `error` — an exception's class and message, never the text being set, which
 * goes in on stdin and is not echoed — or that the answer held none.
 */
function logUnusable(serial: string, op: 'set' | 'ime', out: string): void {
  const error = (parseJsonLine(out) as { error?: unknown } | null)?.error
  logger.warn(`${serial}: field ${op} failed: ${typeof error === 'string' ? error.slice(0, 300) : 'no usable answer'}`)
}

function parseJsonLine(out: string): unknown {
  const line = out.split('\n').map((l) => l.trim()).find((l) => l.startsWith('{'))
  if (!line) return null
  try { return JSON.parse(line) } catch { return null }
}

/** `dumpsys window InputMethod`: `isVisible=` and `touchable region=SkRegion((l,t,r,b))`. */
export interface ImeWindow {
  shown: boolean
  rect?: { x: number; y: number; width: number; height: number }
  /** The package of the window the keyboard would type into: the app in front, or the launcher on the home screen. */
  target?: string
}

export function parseImeWindow(out: string): ImeWindow | null {
  const visible = /isVisible=(true|false)/.exec(out)
  if (!visible) return null
  // Measured (API 34): the input target names the app under the notification shade, where `mCurrentFocus` names the
  // shade, and the launcher on the home screen, its app drawer and recents. A window with no package (the shade) is none.
  const t = /imeInputTarget in display# \d+ Window\{\S+ u\d+ ([\w.]+)\//.exec(out) ?? /imeLayeringTarget in display# \d+ Window\{\S+ u\d+ ([\w.]+)\//.exec(out)
  const target = t ? { target: t[1]! } : {}
  if (visible[1] === 'false') return { shown: false, ...target }
  // One rectangle only. Gboard's floating toolbar takes two (a strip at the side, one along the bottom), and the box
  // around them holds the app between: named the keyboard's, a touch there would be left out of a recording.
  const r = /touchable region=SkRegion\(\((\d+),(\d+),(\d+),(\d+)\)\)/.exec(out)
  if (!r) return { shown: true, ...target }
  const [l, tp, rt, b] = r.slice(1).map(Number) as [number, number, number, number]
  return { shown: true, rect: { x: l, y: tp, width: rt - l, height: b - tp }, ...target }
}

/** `cmd package resolve-activity --brief`'s last line, `package/activity`; the system chooser (`android`) is none. */
export function parseHomePackage(out: string): string | null {
  const last = out.trim().split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? ''
  const m = /^([\w.]+)\/\S+$/.exec(last)
  return m && m[1] !== 'android' ? m[1]! : null
}
