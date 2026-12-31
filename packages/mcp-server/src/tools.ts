import * as z from 'zod'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { fromFramePoint, toFramePoint, type InterfaceTurn } from '@tapflowio/protocol/screen'
import type { CapturePhase, UIElementFrame } from '@tapflowio/protocol'
import { createHash } from 'crypto'
import { DeviceLacksError, EnvironmentStepError, HOST_CPU_TIMEOUT_MS, InputRefusedError, Mp4Recorder, RecordingNotReadyError, activityLabel, hostCpuOf, isEligible, missingSecret, missingSecretMessage, parseFlow, positionOf, reachTargetOf, refusedFlow, runFlow, switchNetwork, unavailableButton, unavailableButtonMessage, viewportOf, waitForStableScreen, type FinishedRecording, type FlowDriver, type FlowResult, type EngineOptions, type EngineClock, type LastAction, type NetworkPosition } from '@tapflowio/flow-runner'
import { agentFlow, agentSteps, effectsByVerify, namedByVerify, type AgentFlow, type AgentStep } from '@tapflowio/flow-runner/browser'
import { SessionEndedError, SessionLeftError, UNCONFIRMED_INPUT_PREFIX, type TapflowClient } from './client.js'
import { AgentCaptureRecorder, KEEP_AFTER_RELEASE_MS, recordingDriver } from './capture.js'
import { FLOWS_GUIDE, MIGRATION_GUIDE, TESTING_GUIDE } from './guide.js'
import { compactLaunchOptions, launchOptionsProblem, type LaunchApplied } from '@tapflowio/protocol/launch'

// Input refusal reasons that name the environment rather than the product,
// mirroring flow-runner's ENVIRONMENTAL_INPUT_REASONS. `unsupported`,
// `malformed` and `no-gesture` stay product: the first two name the test's own
// request, and no-gesture cannot tell a clean refusal from a partially applied
// gesture, so retry safety and failure classification stay separate concerns.
const ENVIRONMENTAL_REASONS = new Set([
  'not-booted',
  'channel-unavailable',
  'channel-starting',
  'dispatch-failed',
  'not-session-owner',
  'device-lacks',
])

// Session lifecycle notes TapflowClient.failed() appends when the relay has
// told us the session is gone or unbound. A failure carrying one is
// environmental even when the prose names the request, not the session.
const SESSION_NOTE_MARKERS = [
  'the relay ended this session',
  "the agent's connection to the relay went away",
  'the agent reconnected and cleared its device binding',
]

// TapflowClient rebuilds timeout/disconnect input failures, and an agent's
// `unconfirmed` answer or a reason this build does not know, as prose instead of
// a typed error, so they carry no class to branch on — but the prefix
// (`UNCONFIRMED_INPUT_PREFIX`, from the client that writes it) is the contract
// this package's own tests hold (see client.test.ts), not free prose. No
// `unconfirmed` in the reason set or regex below: the prefix is checked first.
/** How long a tap on an element waits for it, in seconds: a screen the agent just read, so shorter than a flow's 10 s. */
const ELEMENT_WAIT_S = 5
/**
 * The keys a capture takes as keys: none types a character. An allowlist, so a code that types one on some device
 * (`Numpad1`, a layout's punctuation) is refused rather than written into the flow as it is — typed text has to go
 * through `type_text`, which reads the field first and keeps a password out of the file (CodeRabbit, #1248).
 */
const CAPTURE_KEYS = new Set(['Enter', 'Return', 'Backspace', 'Delete', 'Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'])
/** The largest YAML a Verify's end carries to watchers, in UTF-16 units: the relay's own cap (`CAPTURE_YAML_MAX` in
 *  protocol's validate entry, which this package does not import). Past it the end says `yamlOmitted` instead. */
const CAPTURE_YAML_MAX = 256 * 1024

/** The first row a Verify shows its watchers: the reset it starts with. */
const VERIFY_RESET_LABEL = 'Verify: reset the device'
const CAPTURE_RESET_LABEL = 'Capture: reset the device'
const VERIFY_NAMES_LABEL = 'Verify: reset the device, to replay the names'
const VERIFY_EFFECTS_LABEL = 'Verify: reset the device, to look at each touch again'

const CAPTURE_KEY_REFUSAL = 'while a capture is open, only keys that type no character are pressed; type text with type_text, so the capture can tell a password from plain text'

function toEnvironmentError(e: unknown): unknown {
  if (e instanceof EnvironmentStepError) return e
  // Session lifecycle failures the client rethrows as their own class: the CLI
  // maps both to exit 2 via RelayDriver, so run_flow must do the same before
  // falling back to message matching (their prose carries no session marker).
  if (e instanceof SessionEndedError || e instanceof SessionLeftError) {
    return new EnvironmentStepError(e.message, { cause: e })
  }
  const message = e instanceof Error ? e.message : String(e)
  // The client's unconfirmed-input error mirrors flow-runner's
  // InputUnconfirmedError, which RelayDriver also maps to exit 2.
  if (message.startsWith(UNCONFIRMED_INPUT_PREFIX)) {
    return new EnvironmentStepError(message, { cause: e })
  }
  const reason = /\((not-booted|channel-unavailable|channel-starting|dispatch-failed|not-session-owner|device-lacks|field-refused|unsupported|malformed|no-gesture)\)/.exec(message)?.[1]
  if (reason !== undefined) {
    // The field refuses paste (F8): flow-runner's class, so the engine types it again as keys, as under `tapflow run`.
    if (reason === 'field-refused') return new InputRefusedError('field-refused', e instanceof Error ? e : new Error(message))
    // The device cannot press it (#1126): the same class flow-runner's driver throws, so the result says so.
    if (reason === 'device-lacks') return new DeviceLacksError(message, { cause: e })
    // Environmental reasons retype without changing a word the operator reads;
    // product reasons (unsupported, malformed, no-gesture) pass through.
    if (ENVIRONMENTAL_REASONS.has(reason)) {
      return new EnvironmentStepError(message, { cause: e })
    }
    return e
  }
  if (SESSION_NOTE_MARKERS.some((marker) => message.includes(marker))) {
    return new EnvironmentStepError(message, { cause: e })
  }
  return e
}

/** Turn an app-space normalized frame into the portrait framebuffer's space, matching `screenshot` (#1119). */
function toFrameRect(turn: InterfaceTurn | undefined, frame: UIElementFrame): UIElementFrame {
  if (!turn) return frame
  const [x1, y1] = toFramePoint(turn, [frame.x, frame.y])
  const [x2, y2] = toFramePoint(turn, [frame.x + frame.width, frame.y + frame.height])
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  }
}

// Adapts TapflowClient (this process's single relay connection) to the
// flow-runner engine surface, so run_flow shares the session the agent
// already joined via connect_device instead of opening a second one.
// The guard gives run_flow the same failureKind as the CLI's RelayDriver:
// without it every input refusal reads as product here while the CLI reports
// the environmental ones as environment.
export function makeFlowDriver(client: TapflowClient, sessionId: string, buildId?: number): FlowDriver {
  const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn()
    } catch (e) {
      throw toEnvironmentError(e)
    }
  }
  /** A read a step decides by: it counts only while the session is still this client's. */
  const read = async <T>(fn: () => Promise<T>): Promise<T> => {
    const value = await guard(fn)
    const released = client.releasedError(sessionId)
    if (released) throw released
    return value
  }
  // The app's interface turn from the latest tree this driver read, held by this driver — one `run_flow` call — so a
  // value from another call or from `query_ui_tree` is never applied. Every point a flow sends is turned by it, the way
  // flow-runner's `RelayDriver` does; undefined (Android, an older agent) turns nothing.
  let turn: InterfaceTurn | undefined
  const at = (x: number, y: number) => toFramePoint(turn, [x, y])
  return {
    queryUITree: async (signal) => {
      const tree = await read(() => client.queryUITreeWithTurn(sessionId, signal))
      turn = tree.interfaceTurn
      return tree.elements
    },
    tap: async (x, y) => { const [fx, fy] = at(x, y); return guard(() => client.tap(sessionId, fx, fy)) },
    // Points come back in the app's interface, as a selector's centre is, so `tap` turns them as it turns any point.
    reach: async (targets, signal) => {
      const results = await read(() => client.reach(sessionId, targets.map(reachTargetOf), signal))
      return results.map((r) => (r.state === 'reachable' ? { ...r, point: fromFramePoint(turn, r.point) } : r))
    },
    // `assertField` (#1486). Left out, the step would fail on every MCP run as a host that cannot read a field.
    readField: (signal) => read(() => client.readField(sessionId, signal)),
    hostCpu: async () => hostCpuOf(await client.listDevices(HOST_CPU_TIMEOUT_MS), sessionId),
    // `holdMs` passed on, for `scroll { until }`'s drags (see `holdStill`).
    swipe: (from, to, durationMs, holdMs) => {
      const [fx, fy] = at(...from), [tx, ty] = at(...to)
      return guard(() => client.swipe(sessionId, fx, fy, tx, ty, durationMs, holdMs))
    },
    inputText: async (text, replace) => guard(() => client.typeText(sessionId, text, replace)),
    // Names the modifiers for the reason `launchApp` names its options below: a function that drops the second
    // parameter still satisfies `FlowDriver.pressKey`, and would press Cmd+A as a plain A with nothing failing.
    pressKey: async (code, modifiers) => guard(() => client.pressKey(sessionId, code, modifiers)),
    openUrl: (url) => guard(() => client.openUrl(sessionId, url)),
    // Takes the options explicitly: a function with no parameter still satisfies `FlowDriver.launchApp`, and would
    // have run a flow's launch arguments as a plain launch with nothing failing to compile. The return type is spelled
    // out for the same reason: the interface allows `void`, and a body that dropped `applied` would compile.
    launchApp: async (options): Promise<LaunchApplied | undefined> => {
      if (buildId === undefined) {
        throw new EnvironmentStepError('this flow uses launchApp — pass buildId (see list_builds)')
      }
      return guard(() => client.launchApp(sessionId, buildId, options))
    },
    clearState: (appId) => guard(() => client.clearState(sessionId, appId)),
    screenshot: (signal) => guard(() => client.screenshot(sessionId, 'png', signal)),
    pressButton: (name) => guard(() => client.pressButton(sessionId, name)),
    longPress: (x, y, durationMs) => { const [fx, fy] = at(x, y); return guard(() => client.longPress(sessionId, fx, fy, durationMs)) },
    // `unsupported` stays product for every other input (it names the request), but a pinch refused as unsupported
    // is Android's adb fallback — the device's backend, not the app. Same rule as flow-runner's `RelayDriver.pinch`.
    pinch: async (start, end, durationMs) => {
      try {
        const turned = (f: [[number, number], [number, number]]): [[number, number], [number, number]] => [at(...f[0]), at(...f[1])]
        await guard(() => client.pinch(sessionId, turned(start), turned(end), durationMs))
      } catch (e) {
        if (!(e instanceof EnvironmentStepError) && e instanceof Error && e.message.includes('(unsupported)')) {
          throw new EnvironmentStepError(e.message, { cause: e })
        }
        throw e
      }
    },
    chrome: (timeoutMs) => guard(() => client.chrome(sessionId, timeoutMs)),
    // After the device turns, read which way the app stands until two reads agree (at most 2 s), as `RelayDriver`
    // does: the chrome answers before the app has finished turning. Where a turn is expected (an iOS chrome, or one
    // already read), a read with none is a turn caught mid-way and is passed over; elsewhere (Android) it ends the loop.
    setOrientation: async (orientation, timeoutMs) => {
      await guard(() => client.setOrientation(sessionId, orientation, timeoutMs))
      const chrome = await client.chrome(sessionId, 1).catch(() => null)
      const expected = turn !== undefined || (chrome !== null && 'framePng' in chrome)
      // The turn from before the call is wrong now; a loop that never settles leaves none rather than that one.
      turn = undefined
      const until = Date.now() + 2_000
      let previous: InterfaceTurn | null = null
      while (Date.now() < until) {
        let read: InterfaceTurn | undefined
        try {
          read = (await client.queryUITreeWithTurn(sessionId, AbortSignal.timeout(Math.max(1, until - Date.now())))).interfaceTurn
        } catch {
          return
        }
        if (read === undefined) {
          if (!expected) {
            turn = undefined
            return
          }
        } else {
          turn = read
          if (read === previous) return
          previous = read
        }
        await new Promise((r) => setTimeout(r, 200))
      }
    },
    setPosture: (posture, timeoutMs) => guard(() => client.setPosture(sessionId, posture, timeoutMs)),
    setNetwork: (offline) => guard(() => client.setNetwork(sessionId, offline)),
    networkLost: () => client.networkLost(sessionId),
  }
}

/** The platform of the agent holding `sessionId`, or undefined when the listing does not say — then nothing is
 *  checked against the platform, as before. */
/** What to call a session's device on another session's watch page; the session id when the relay cannot say. */
async function deviceNameOf(client: TapflowClient, sessionId: string): Promise<string> {
  try {
    const agents = await client.listDevices()
    return agents.flatMap((a) => a.devices).find((d) => d.sessionId === sessionId)?.name ?? sessionId
  } catch {
    return sessionId
  }
}

async function platformOf(client: TapflowClient, sessionId: string): Promise<string | undefined> {
  try {
    const agents = await client.listDevices()
    return agents.find((a) => a.devices.some((d) => d.sessionId === sessionId))?.platform
  } catch {
    return undefined
  }
}

/** What `connect_device` says when the device's screen is not streaming and it did not start it. */
const WATCH_WAITS = 'The watch page shows the device only once it is booted: call boot_device, even on a device that is already running.'
/** Where connect_device chose not to boot: telling the agent to would only move the boot one call later. */
const WATCH_WAITS_CAPTURE = 'The watch page shows this device once it is booted again; it was not booted now, so as not to restart it under an open capture or a Verify.'
const WATCH_WAITS_AWAY = 'The device\'s agent is not connected, so its screen cannot start: call boot_device once the agent is back.'
/** How long connect_device waits for that boot: a booted device answers in seconds, and a tool call held longer may be
 *  cut off by the MCP host with the session already joined. Only this call stops waiting: the boot's own waiter keeps
 *  boot_device's deadline, so a late answer still lands where it belongs, and a later boot_device takes the boot over. */
const RUNNING_BOOT_DEADLINE_MS = 30_000

/**
 * Starts the screen of a device the agent found running (#1402). The stream starts on a boot, and an agent that joins a
 * running device and skips boot_device (as the guide used to say) never sends one, so its watchers wait on a screen
 * that will not come. A boot of a running device restarts its stream and helpers and starts nothing (IOSAgent's
 * `cold` check, AndroidAgent's `launched`), and the relay charges it to nobody (`settleLastBoot`). An off device is
 * left off: booting one spends the Mac's memory, which stays the agent's call. As far as the relay knows, that is: it
 * learns of a device started or quit outside tapflow from the agent's next device list, up to about 30 s later (#1410;
 * longer on Android while a re-read cannot place every emulator), and until then this boot may start a device that was
 * just quit. Returns what to tell the agent, if anything.
 */
async function startRunningScreen(
  client: TapflowClient, sessionId: string, mayBoot: () => boolean, starting: Map<string, Promise<unknown>>,
): Promise<string | undefined> {
  // A device started outside tapflow in the last ~30 s still reads as off here, and the agent is told to boot it.
  let listed: Awaited<ReturnType<TapflowClient['listDevices']>>
  try {
    listed = await client.listDevices()
  } catch (e) {
    // A listing lost with the socket took the session with it.
    if (!client.holds(sessionId)) throw e
    return WATCH_WAITS
  }
  // Asked again after the listing's await, before any answer: a disconnect_device or the relay's session:terminated may
  // have come meanwhile, and a session left or ended is no connection, with or without a note.
  if (!client.holds(sessionId)) throw client.notHeld(sessionId)
  const device = listed.flatMap((a) => a.devices).find((d) => d.sessionId === sessionId)
  // The listing leaves out a session whose agent is away, and the relay refuses a boot there with `agent offline`.
  if (device === undefined) return WATCH_WAITS_AWAY
  if (device.status !== 'booted') return WATCH_WAITS
  // Asked again after the listing's await, synchronously before the boot is sent: a capture may have opened on this
  // device, or a Verify started, meanwhile.
  if (!mayBoot()) return WATCH_WAITS_CAPTURE
  // One boot per device at a time: a second connect_device waits on the first's rather than superseding it, so a Verify
  // that waits for the boot in the map (capture_flow, before its reset) waits for the only one the agent is running.
  let boot = starting.get(sessionId)
  if (boot === undefined) {
    const sent = client.bootDevice(sessionId, device.id)
    boot = sent
    starting.set(sessionId, sent)
    void sent.then(() => undefined, () => undefined).then(() => { if (starting.get(sessionId) === sent) starting.delete(sessionId) })
  }
  let timer: NodeJS.Timeout | undefined
  const out = new Promise<'out'>((resolve) => { timer = setTimeout(() => resolve('out'), RUNNING_BOOT_DEADLINE_MS) })
  try {
    if (await Promise.race([boot, out]) === 'out') return `${WATCH_WAITS} Starting its screen is taking longer than ${RUNNING_BOOT_DEADLINE_MS / 1000} s.`
    return undefined
  } catch (e) {
    // A session this client no longer holds is not a connection with a note: it is no connection.
    if (e instanceof SessionEndedError || !client.holds(sessionId)) throw e
    return `${WATCH_WAITS} Starting its screen did not finish: ${(e as Error).message}`
  } finally {
    clearTimeout(timer)
  }
}

/**
 * What a buffer actually is, from its magic bytes, or `null` for anything else.
 *
 * The request's `format` is a **preference** (see `ScreenshotRequest` in protocol) and the reply's is
 * a claim, so neither can decide how to parse these bytes. An older Android agent produces PNG whatever is
 * asked — `screencap -p` takes no format — and used to echo the request, so a JPEG request arrived as PNG
 * bytes that `getImageDimensions` then scanned for a JPEG SOF0 marker. In a few hundred KB of IDAT a
 * stray `ff c0` is close to certain, which yielded a **wrong** width and height, and those numbers go
 * into the response text the LLM reads and hands back as `tap`'s divisors. The tap lands somewhere
 * else on the screen (#508).
 *
 * Sniffing here rather than trusting the agent's fix is what makes this work against an agent that
 * has *not* been upgraded: agents are separate processes on separate release lines and this protocol
 * has no version handshake, so a self-hosted user running an older Mac agent is the ordinary case.
 *
 * Duplicated in the relay for the same reason its copy is duplicated here — see that one's note.
 */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function sniffImageFormat(buf: Buffer): 'png' | 'jpeg' | null {
  // All eight signature bytes, not the leading four. The trailing `0d 0a 1a 0a` is the part that
  // detects a mangled transfer — CRLF translation, a truncated read — and those produce exactly the
  // buffer this must not call a PNG, because `getImageDimensions` would then read a width and height
  // out of whatever sits at bytes 16-23.
  if (buf.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => buf[i] === b)) return 'png'
  // JPEG has no counterpart: SOI is two bytes and that is the whole marker.
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) return 'jpeg'
  return null
}

function getImageDimensions(buf: Buffer, format: string): { width: number; height: number } | null {
  if (format === 'png' && buf.length >= 24) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  }
  if (format === 'jpeg') {
    for (let i = 2; i < buf.length - 8; i++) {
      if (buf[i] === 0xff && buf[i + 1] === 0xc0) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
      }
    }
  }
  return null
}

type ToolResult = { content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>; isError?: boolean }

const RUNS_LIMIT = 50
const RUN_SCREENSHOTS_MAX = 4
/** Raw bytes across get_run's images, about 5.3 MB once base64'd. */
const RUN_SCREENSHOT_BYTES = 4 * 1024 * 1024

function ok(text: string): ToolResult {
  return { content: [{ type: 'text', text }] }
}

function err(text: string): ToolResult {
  return { content: [{ type: 'text', text }], isError: true }
}

/**
 * How long `launch_app` waits, after the launch, for the app's screen to be read and hold still, as `run_flow`'s
 * `launchApp` does. Measured (Mac mini, iOS 27.0): the screen was readable ~8 s after the launch answered, and a tap
 * right after it failed its 5 s wait as "not readable yet"; with this wait launch_app took 10.7–14.2 s and the tap
 * passed 4/4. An Android emulator settled ~2 s after the launch (Galaxy S23, API 35). 20 s leaves a slower Mac room.
 * Added to the launch's own `LAUNCH_DEADLINE_MS` (30 s, client.ts), the worst case is 50 s, still under the 60 s tool
 * timeout an MCP host may hold (#549). Only a screen that never settles pays it; one that does pays at most 3 s past
 * its first read (`waitForStableScreen`).
 */
const LAUNCH_SCREEN_WAIT_MS = 20_000
// How long a point tap during a capture waits for the device's reach before tapping without it (#1485). One reach of
// one element took ~130 ms on iOS when the tree runner answered it (milliseconds where the app does, #1505); past this the tree's frames name the step, as they did before.
const POINT_REACH_MS = 2_000

export interface ToolOptions {
  /** `LAUNCH_SCREEN_WAIT_MS` by default; 0 skips the wait (tests that do not look at it). */
  launchScreenWaitMs?: number
  /** How long a point tap during a capture waits for the device's reach; `POINT_REACH_MS` unless a test sets it. */
  pointReachMs?: number
  /** The clock capture_flow's Verify replays wait by while they watch each touch; the real one unless a test sets it. */
  engineClock?: EngineClock
  /** Calls `tick` every `PROGRESS_HEARTBEAT_MS` until the returned stop is called; a test passes one it ticks by hand. */
  progressHeartbeat?: (tick: () => void) => () => void
}

/** How often a tool call whose client asked for progress (#1496) is told it is still running. Under the 60 s a client
 *  waits by default, and long enough that a quick call sends none. */
export const PROGRESS_HEARTBEAT_MS = 10_000

const heartbeatEvery = (tick: () => void): (() => void) => {
  // periodic: mcp-progress-heartbeat
  const timer = setInterval(tick, PROGRESS_HEARTBEAT_MS)
  return () => clearInterval(timer)
}

/** What a tool handler's last argument carries, as far as progress needs it (the SDK's `RequestHandlerExtra`). */
interface ProgressExtra {
  _meta?: { progressToken?: string | number }
  sendNotification?: (n: { method: 'notifications/progress'; params: { progressToken: string | number; progress: number; message?: string } }) => Promise<void>
}

export function registerTools(server: McpServer, client: TapflowClient, options: ToolOptions = {}): void {
  const launchScreenWaitMs = options.launchScreenWaitMs ?? LAUNCH_SCREEN_WAIT_MS
  const pointReachMs = options.pointReachMs ?? POINT_REACH_MS
  const verifyClock = options.engineClock ? { clock: options.engineClock } : {}
  /**
   * A tool's flow run picks up the session's last action (#1524): each `tap` is a run of its own, and a touch right
   * after another call opened a screen would otherwise not wait out the screen sliding in. Not for Verify, which
   * starts from a reset and launch of its own. One clock for the run and the stamps it is compared with.
   */
  const carried = (sessionId: string): { lastAction?: LastAction; clock?: EngineClock } => {
    const lastAction = client.lastAction(sessionId)
    return { ...verifyClock, ...(lastAction ? { lastAction } : {}) }
  }
  const progressHeartbeat = options.progressHeartbeat ?? heartbeatEvery
  /** Each running call's progress reporter, by the request context the SDK handed it: set by `register` only when the
   *  client asked for progress, so a tool calls it through `progressOf(extra)` and a call nobody watches sends nothing. */
  const progressReporters = new WeakMap<object, (message: string) => void>()
  const progressOf = (extra: unknown): ((message: string) => void) | undefined =>
    typeof extra === 'object' && extra !== null ? progressReporters.get(extra) : undefined
  // MCP Flow Capture (L6a): one capture per server process, opened by `connect_device` with `capture: true` (D8).
  let capture: AgentCaptureRecorder | null = null
  // Video recording (#1065): one per server process. Stream frames carry no session id in their
  // envelope, so a second recording could not tell its frames from the first one's. A finished
  // recording whose upload failed is kept, so stop_recording again retries the upload alone.
  // An orphan is stream ownership with no recording: turning the stream off was not confirmed,
  // so it may still be sending frames, and no listener attaches until it is confirmed off.
  type VideoRecording =
    | {
        kind: 'recording'; sessionId: string; recorder: Mp4Recorder; detach: () => void
        /** True until the stream-on answer lands: a rejoin or a discard in that window races it. */
        starting: boolean
        /** True once a stop has detached and frozen this recording: a loss after that point
         *  did not interrupt it, since its content already ends at the detach. */
        finalizing?: boolean
        interrupted?: boolean
        startPromise?: Promise<ToolResult>
      }
    | { kind: 'finished'; sessionId: string; finished: FinishedRecording; streamLeftOn?: boolean; interrupted?: boolean }
    | { kind: 'orphan'; sessionId: string; clearing?: Promise<boolean> }
  type RecordingState = Extract<VideoRecording, { kind: 'recording' }>
  let videoRecording: VideoRecording | null = null
  /**
   * The stop or upload in flight, shared by an overlapping stop_recording of the same
   * recording rather than doubled. It names the recording by identity, not only its session:
   * a recording discarded under its stop and replaced on the same session is a different
   * recording, and its stop must run its own upload, never return the discarded one's result.
   * `state` follows the recording into its finished state, so the sharing survives that move.
   */
  let pendingStop: { sessionId: string; state: VideoRecording; promise?: Promise<ToolResult> } | null = null
  /**
   * The stream-on still in flight, by the recording that asked for it. Its slot may already be
   * freed by a discard or an interruption, but until the enable settles and its cleanup is
   * confirmed, the stream state is uncertain, and no new frame listener attaches: frames carry
   * no session id, so a stream this start turns on late would be recorded as another session's.
   */
  let pendingStart: { state: RecordingState; promise: Promise<ToolResult> } | null = null
  /** Recordings disconnect_device discarded: the leave ends their stream ownership at the relay,
   *  so a late start or stop cleanup must not resurrect them as orphans. */
  const discardedRecordings = new WeakSet<object>()
  /**
   * Turn a session's stream off and say whether off is confirmed. A lost session has no holder
   * stream left to turn off, so that counts as confirmed: local finalization is never held
   * hostage to a session that is already gone.
   */
  const streamOffConfirmed = async (sessionId: string): Promise<boolean> => {
    if (client.sessionLost(sessionId)) return true
    try {
      return (await client.setSessionStream(sessionId, false)) === false
    } catch {
      return client.sessionLost(sessionId)
    }
  }
  /**
   * A session lost without a leave, at `atMs` when the loss itself says so, or with no time
   * when a later tool only discovers it. A recording on it ends as interrupted, frozen at the
   * loss, or at its last retained frame when the loss time is not known, and is kept for
   * stop_recording to upload marked interrupted, through however many upload retries that
   * takes. Stream ownership ends with the loss, so an orphan is cleared and a finished
   * recording holds no stream left on; a finished recording's own interrupted mark is left as
   * it was, since a loss after it finished did not interrupt it.
   */
  const noteSessionLost = (sessionId: string, atMs?: number): void => {
    const state = videoRecording
    if (!state || state.sessionId !== sessionId) return
    if (state.kind === 'orphan') {
      videoRecording = null
      return
    }
    if (state.kind === 'finished') {
      state.streamLeftOn = false
      return
    }
    if (state.finalizing) return
    state.interrupted = true
    state.detach()
    state.recorder.freeze(atMs)
    try {
      const finishedState: VideoRecording = {
        kind: 'finished', sessionId, finished: state.recorder.finish(), interrupted: true,
      }
      videoRecording = finishedState
      // A stop already waiting on this recording's start now waits on its finished state, so
      // an overlapping stop still shares that one upload rather than starting a second.
      if (pendingStop?.state === state) pendingStop.state = finishedState
    } catch {
      // Nothing decodable was kept, and the loss ended the stream ownership, so no orphan.
      videoRecording = null
    }
  }
  /** The same, for a loss no event delivered: discovered by the tool that finds the session gone. */
  const noteSessionLostIfSo = (): void => {
    if (videoRecording && client.sessionLost(videoRecording.sessionId)) {
      noteSessionLost(videoRecording.sessionId)
    }
  }
  // Listened to from the first recording on: a server nobody records with pays nothing.
  let listeningForLoss = false
  const listenForLoss = (): void => {
    if (listeningForLoss) return
    listeningForLoss = true
    client.onSessionLost((sessionId) => noteSessionLost(sessionId, Date.now()))
  }
  let dropTimer: NodeJS.Timeout | undefined
  /** The device a Verify is resetting and replaying on, which can be another than the capture's (same platform). Held by
   *  the tools rather than the recorder: a recorder replaced mid-Verify would carry no trace of it (CodeRabbit, #1248). */
  let verifyingOn: string | undefined
  /** The device a capture is being opened on with `reset`, until its reset answers. Like `verifyingOn`, it keeps a Verify
   *  or a second reset from running on a device that is being reset under it (the reset can take minutes). */
  let resettingOn: string | undefined
  /** Which call holds `resettingOn`: only that call releases it, so one that published and is still finishing cannot
   *  release the reservation a newer call took meanwhile (CodeRabbit, #1490). */
  let resetHold: object | undefined
  /** Captures published so far: an opening that sees it move during its awaits knows another opening ran then, which may
   *  have turned off the device this one armed (CodeRabbit, #1490). */
  let publications = 0
  /** Boots connect_device sent to start a running device's screen, until they answer (#1402). */
  const startingScreen = new Map<string, Promise<unknown>>()
  // Listened to from the first capture on: a server nobody captures with pays nothing per message.
  let listening = false
  const listen = () => {
    if (listening) return
    listening = true
    client.onSend((msg) => capture?.noteSent(msg))
    client.onObservation((msg) => capture?.noteObservation(msg))
    client.onNetworkState((id, state) => capture?.noteNetwork(id, positionOf(state)))
  }
  /** The capture, unless it outlived its device by the hour it is kept. */
  const currentCapture = (): AgentCaptureRecorder | null => {
    if (capture?.expired) capture = null
    return capture
  }
  /** Whether a capture is open on this session, recording or in its own Verify: what keeps typed text out of results. */
  const captured = (sessionId: string): boolean => currentCapture()?.sessionId === sessionId
  /** Each step of a replay as it starts, for whoever watches the session it runs on (A2): `run_flow`'s and a Verify's,
   *  named alike and without anything it types (`activityLabel`), so a Verify is not read as the agent acting again.
   *  The same line goes to the MCP client as progress (#1496), with `prefix` naming which replay of a Verify it is. */
  const stepsToWatchers = (sessionId: string, progress?: (message: string) => void, prefix = ''): NonNullable<EngineOptions['onStep']> =>
    (mark) => {
      if (mark.phase !== 'start' || !mark.label) return
      const line = `step ${mark.index + 1}: ${mark.label}`
      client.activity(sessionId, line)
      progress?.(prefix + line)
    }
  /** The capture recording this session's actions now: open, on this session, and not in its own Verify. */
  const recording = (sessionId: string): AgentCaptureRecorder | null => {
    const c = currentCapture()
    return c && c.sessionId === sessionId && !c.verifying ? c : null
  }

  /** Sessions a flow took offline and could not bring back: found offline by the next flow, which must not leave them so. */
  const stranded = new Set<string>()
  /** Told rather than undone: someone may have left the device offline on purpose. */
  const offlineNote = (sessionId: string) => (client.isOffline(sessionId)
    ? { network: { offline: true, note: 'This device was already offline. set_network with offline: false brings it back.' } } : {})
  const networkClock: EngineClock = options.engineClock ?? { now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) }
  const switchTo = (sessionId: string, to: NetworkPosition) => switchNetwork((offline) => client.setNetwork(sessionId, offline), networkClock, to)

  // Every tool first gives a socket the relay closed its one reconnect (`reconnectIfClosed`), and a tool aimed at a
  // session the relay released because of it says so instead of failing for a reason it cannot name.
  /** Sessions `set_network` left offline, until the agent has them online or was told they are. */
  const heldOffline = new Set<string>()
  const register = ((name: string, config: unknown, cb: (...args: unknown[]) => unknown) =>
    server.registerTool(name, config as never, (async (...args: unknown[]) => {
      // Progress (#1496): only for a client that asked (`progressToken`, which the SDK client sends with `onprogress`).
      // A heartbeat keeps a client that resets its timeout on progress from giving up on a call that is still running
      // (a Verify, an install); a tool that knows its steps adds a line per step. `progress` only grows, and no `total`
      // is sent: no tool knows its length in advance. Started before the reconnect below, whose handshake can take its
      // whole 10 s: started after it, the first beat could come 20 s in, past a 15 s client (CodeRabbit, #1508).
      const extra = args.at(-1) as ProgressExtra | undefined
      const token = extra?._meta?.progressToken
      const notify = extra?.sendNotification
      let stop: (() => void) | undefined
      if (token !== undefined && notify) {
        let progress = 0
        let last: string | undefined
        const report = (message?: string) => {
          if (message !== undefined) last = message
          progress++
          notify({ method: 'notifications/progress', params: { progressToken: token, progress, ...(last !== undefined ? { message: last } : {}) } })
            .catch(() => { /* a client that went away gets the tool's answer, or nothing, as before */ })
        }
        progressReporters.set(extra as object, report)
        stop = progressHeartbeat(() => report())
      }
      try {
        await client.reconnectIfClosed().catch(() => { /* the tool reports the closed socket itself */ })
        // Only a tool whose schema has a sessionId gets its input as the first argument; a schema-less one gets the
        // SDK's request context there, whose own `sessionId` is a transport's, not a device's.
        const takesSession = (config as { inputSchema?: Record<string, unknown> }).inputSchema?.['sessionId'] !== undefined
        const sessionId = takesSession ? (args[0] as { sessionId?: unknown } | undefined)?.sessionId : undefined
        // Local recording finalization is not a remote device action: a session lost to a
        // reconnect must not block stop_recording's upload retry, recording_status, or
        // disconnect_device discarding the recording. Everything that drives the device,
        // start_recording included, stays gated.
        const localRecording = name === 'stop_recording' || name === 'recording_status' || name === 'disconnect_device'
        const note = name !== 'connect_device' && !localRecording && typeof sessionId === 'string'
          ? client.releasedByReconnect(sessionId) : undefined
        if (note) return err(`${name} failed: ${note}`)
        const res = await cb(...args) as { content: unknown[] }
        // Said once, by whatever tool comes next: what is seen from here on is not how the app behaves offline.
        if (typeof sessionId === 'string' && heldOffline.has(sessionId) && client.isOffline(sessionId) === false) {
          heldOffline.delete(sessionId)
          return { ...res, content: [...res.content, { type: 'text', text: 'The device is online again: a reset, a boot or the device itself ended the set_network offline.' }] }
        }
        return res
      } finally {
        stop?.()
        if (extra) progressReporters.delete(extra as object)
      }
    }) as never)) as McpServer['registerTool']

  // The methodology is a tool rather than server instructions so that it costs nothing until it is asked for:
  // instructions ride along in every session, testing or not. See guide.ts.
  register(
    'get_testing_guide',
    {
      // What the guide covers is in the server instructions, and the name says what it is; this says only when to call
      // it, and that the topics exist.
      description: 'Call once before testing; topic flows before a flow, migration for another tool\'s tests.',
      inputSchema: { topic: z.enum(['flows', 'migration']).optional() },
    },
    async ({ topic }) => ok(topic === 'flows' ? FLOWS_GUIDE : topic === 'migration' ? MIGRATION_GUIDE : TESTING_GUIDE),
  )

  register(
    'list_builds',
    { description: 'List all apps and their builds available on the relay. Use this to find buildId before calling install_app or launch_app.' },
    async () => {
      try {
        const apps = await client.listBuilds()
        return ok(JSON.stringify(apps, null, 2))
      } catch (e) {
        return err(`list_builds failed: ${(e as Error).message}`)
      }
    },
  )

  register(
    'list_runs',
    {
      description:
        'List the flow runs `tapflow flow run` recorded on the relay (CI and local), newest first. Use it to find a failed ' +
        'run, then get_run to see why. When nextCursor is not null, pass it as "before" for the older runs. Read-only.',
      inputSchema: {
        status: z.enum(['running', 'passed', 'failed', 'aborted']).optional().describe('Only runs that ended this way ("aborted" is a cancelled run)'),
        buildId: z.number().int().optional().describe('Only runs of this build (from list_builds)'),
        flow: z.string().optional().describe('Only runs with a flow whose name contains this'),
        ci: z.boolean().optional().describe('true for CI runs only, false for local runs only'),
        limit: z.number().int().optional().describe(`How many (default 10, at most ${RUNS_LIMIT})`),
        before: z.string().optional().describe('nextCursor from an earlier list_runs, for the runs older than that page'),
      },
    },
    async ({ status, buildId, flow, ci, limit, before }) => {
      try {
        const page = await client.listRuns({ status, buildId, flow, ci, limit: limit ?? 10, before })
        return ok(JSON.stringify(page, null, 2))
      } catch (e) {
        return err(`list_runs failed: ${(e as Error).message}`)
      }
    },
  )

  register(
    'get_run',
    {
      description:
        'Read one recorded flow run: each failed or flaky flow\'s steps (else stepCount), failure message, ' +
        'whether the failure was the app ("product") or the environment, and the flow file\'s path. A failed tapOn, turnOn or turnOff step may ' +
        'carry "suggestions": lines that each tap one element on the screen it failed on. Screenshots of up to four of them come back as images (4 MB in all; one that is missing or over that is ' +
        'named in the text instead). A ' +
        'file path is as the runner was given it, relative to the directory it ran in (the CI job\'s, for a CI run), so ' +
        'find that file in your checkout before editing it (get_testing_guide topic flows); then replay it with run_flow. Read-only.',
      inputSchema: {
        runId: z.string().describe('Run id from list_runs'),
      },
    },
    async ({ runId }) => {
      try {
        const run = await client.getRun(runId)
        // A passed flow's steps are only counted: a suite of twenty flows with thirty steps each would otherwise be
        // tens of KB, and the failed flow an agent came for would sit at the end of it, where a client cuts. Compact
        // JSON for the same reason.
        const brief = {
          ...run,
          flows: run.flows.map(({ steps, ...f }) => (f.status === 'passed' && !f.flaky ? { ...f, stepCount: steps?.length ?? 0 } : { ...f, ...(steps ? { steps } : {}) })),
        }
        const content: ToolResult['content'] = [{ type: 'text', text: JSON.stringify(brief) }]
        // Failed flows, then flaky ones (their screenshot is the failed attempt's): a passed flow's last screen is evidence for a person, and would only make the answer
        // larger here. Capped by count and by bytes, since each image is a screen's worth of tokens and a client may
        // refuse a whole answer over one large image.
        const shown = run.flows.filter((f) => f.hasScreenshot)
        const failed = [...shown.filter((f) => f.status === 'failed'), ...shown.filter((f) => f.flaky)]
        let bytes = 0
        let attached = 0
        let tried = 0
        // Counted by images attached, not candidates: a screenshot that is gone does not use up a place.
        for (const f of failed) {
          if (attached === RUN_SCREENSHOTS_MAX) break
          tried++
          // One screenshot that cannot be read costs that screenshot, not the record already in hand.
          let shot: Awaited<ReturnType<typeof client.runScreenshot>>
          try {
            shot = await client.runScreenshot(run.id, f.idx)
          } catch (e) {
            content.push({ type: 'text', text: `Could not read the screenshot of ${f.name} (flow ${f.idx}): ${(e as Error).message}` })
            continue
          }
          if (shot && bytes + shot.data.length > RUN_SCREENSHOT_BYTES) {
            content.push({ type: 'text', text: `The screenshot of ${f.name} (flow ${f.idx}) is left out to keep this answer small; open the run's page (url) to see it.` })
            continue
          }
          if (shot) bytes += shot.data.length
          if (!shot) {
            content.push({ type: 'text', text: `There is no screenshot of ${f.name} (flow ${f.idx}) on the relay any more.` })
            continue
          }
          content.push({ type: 'text', text: `Screenshot of ${f.name} (flow ${f.idx}), where it failed:` })
          content.push({ type: 'image', data: shot.data.toString('base64'), mimeType: shot.mimeType })
          attached++
        }
        const left = failed.length - tried
        if (left > 0) content.push({ type: 'text', text: `${left} more failed or flaky flows have a screenshot; open the run's page (url) to see them.` })
        return { content }
      } catch (e) {
        return err(`get_run failed: ${(e as Error).message}`)
      }
    },
  )

  register(
    'list_devices',
    { description: 'List all available simulators and emulators registered on the tapflow relay.' },
    async () => {
      try {
        const sessions = await client.listDevices()
        return ok(JSON.stringify(sessions, null, 2))
      } catch (e) {
        return err(`list_devices failed: ${(e as Error).message}`)
      }
    },
  )

  register(
    'connect_device',
    {
      description: 'Join a device session so you can control it. Required before boot_device, install_app, and launch_app. ' +
        'The result carries watchUrl, a dashboard page where the person you are working for can watch the device ' +
        'live while you drive it — give them that link when you start testing. Before testing a feature, call ' +
        'get_testing_guide; when done, call disconnect_device so the device is free for others.',
      inputSchema: {
        sessionId: z.string().describe('Session ID from list_devices'),
        capture: z.boolean().optional().describe('true records your actions for a flow; false ends the capture'),
        reset: z.boolean().optional().describe('With capture: true and buildId, first reset the device as capture_flow\'s Verify will, ' +
          'then install the build. Only for a flow the person asked for: on iOS it clears every app\'s keychain and permission grants, other people\'s too'),
        buildId: z.number().int().optional().describe('The build the reset installs (list_builds)'),
      },
    },
    async ({ sessionId, capture: open, reset, buildId }) => {
      if (reset === true || buildId !== undefined) {
        if (open !== true || reset !== true || buildId === undefined) {
          return err('connect_device: reset needs capture: true and buildId, and buildId is only for reset')
        }
      }
      // The recording this session had when the join began, by identity: the join restates the
      // holder's stream as off (`stream: false`), so a recording on this session stops receiving
      // frames at the rejoin whether or not anyone says so.
      const recordingAtJoin = videoRecording?.sessionId === sessionId ? videoRecording : null
      try {
        const { watchUrl, streaming } = await client.connectDevice(sessionId)
        // End that recording as interrupted rather than let stop_recording upload it as
        // uninterrupted with a silent gap. Frozen here, before any boot or capture await below
        // can stretch it. A stop already in flight owns its own finalization, so it is left.
        let recordingNote: Record<string, unknown> = {}
        if (recordingAtJoin && videoRecording === recordingAtJoin && pendingStop?.state !== recordingAtJoin) {
          if (recordingAtJoin.kind === 'recording') {
            recordingAtJoin.detach()
            try {
              const finished = recordingAtJoin.recorder.finish()
              videoRecording = {
                kind: 'finished', sessionId, finished, interrupted: true,
                // A stream-on still in flight may land after the join's stream-off and turn it
                // back on; the start's own cleanup and stop_recording both re-confirm off.
                ...(recordingAtJoin.starting ? { streamLeftOn: true } : {}),
              }
              recordingNote = {
                recordingInterrupted: true,
                recordingNote: 'The recording on this session was interrupted by rejoining it, which turns its stream off. stop_recording uploads what was kept, marked interrupted.',
              }
            } catch {
              videoRecording = recordingAtJoin.starting ? { kind: 'orphan', sessionId } : null
              recordingNote = {
                recordingInterrupted: true,
                recordingNote: 'The recording on this session was interrupted by rejoining it before anything decodable arrived, so nothing was kept.',
              }
            }
          } else if (recordingAtJoin.kind === 'orphan') {
            // The join restated the stream off: the ownership the orphan held is confirmed over.
            videoRecording = null
          } else if (recordingAtJoin.streamLeftOn) {
            recordingAtJoin.streamLeftOn = false
          }
        }
        // Before the capture's observation and chrome below: a boot clears the chrome and re-arms observation. Not on a
        // return to an open capture's device, where a boot restarts the observer and helpers mid-recording, nor on the
        // device a Verify is replaying on.
        const back = open === undefined && currentCapture()?.sessionId === sessionId
        const watchNote = streaming !== false ? undefined
          // Nor on one being reset for a capture: a boot sent under that reset would abandon it.
          : back || verifyingOn === sessionId || resettingOn === sessionId ? WATCH_WAITS_CAPTURE
          // A new capture is refused below while any Verify runs, and a boot for it would restart the device for nothing.
          // An ordinary rejoin asks `back` again: an overlapping capture-opening call may have published its recorder here.
          : await startRunningScreen(client, sessionId, () => verifyingOn !== sessionId && !(open && verifyingOn !== undefined)
            && resettingOn !== sessionId && !(open && resettingOn !== undefined)
            && !(open === undefined && currentCapture()?.sessionId === sessionId), startingScreen)
        const watch = watchNote ? { watchNote } : {}
        if (open) {
          // On any device: a recorder replacing the one being verified would let a second capture_flow reset and replay
          // beside it (CodeRabbit, #1248).
          if (verifyingOn !== undefined) {
            return err(`connect_device: a capture is being verified on ${verifyingOn} — wait for capture_flow to answer, then open a new one`)
          }
          if (resettingOn !== undefined) return err(`connect_device: ${resettingOn} is being reset for a capture — wait for that call to answer`)
          // The reset runs before the capture before this one is dropped: a refused reset leaves it open and armed, rather
          // than its device armed with no recorder, whose watchers would go on being told a capture is open (#1400).
          // Held until the recorder is published, not just until the reset answers: another reset starting during the awaits
          // between would publish over this one while both calls reported an open capture (CodeRabbit, #1490).
          const hold = {}
          const release = () => { if (resetHold === hold) { resettingOn = undefined; resetHold = undefined } }
          if (reset) { resettingOn = sessionId; resetHold = hold }
          try {
            let resetReport: { done: string[] } | undefined
            if (reset) {
              try {
                const build = await client.lookupBuild(buildId!)
                if (build.kind !== 'found' || !build.bundleId) {
                  return err(`connect_device: cannot reset the app of build ${buildId} (${build.kind === 'unknown' ? build.reason : build.kind === 'not-found' ? 'build not found' : 'no bundle id'}), so no capture was opened`)
                }
                // A boot connect_device sent to start this device's screen would abandon a reset sent under it.
                await startingScreen.get(sessionId)?.catch(() => undefined)
                client.activity(sessionId, CAPTURE_RESET_LABEL)
                const done = await client.runReset(sessionId, [build.bundleId])
                // An agent too old to reset as a run does answers nothing: a capture opened anyway would keep the keychain and
                // grants this reset is for, which its Verify then clears.
                if (!done) return err('connect_device: this device\'s agent cannot reset it as a run does, so no capture was opened — update the tapflow agent, or open the capture without reset')
                if (done.failed.length) return err(`connect_device: the device's reset failed for ${done.failed.join(', ')}, so no capture was opened — try again, or reboot the device`)
                // Then the build installed, as `flow run` installs after its reset. The reset only reinstalls an app already
                // on the device, so on one that never had it the agent's launch_app failed (v0.36 migration check, 12-19).
                try {
                  await client.installApp(sessionId, buildId!)
                } catch (e) {
                  return err(`connect_device: the device was reset, but installing build ${buildId} failed (${(e as Error).message}), so no capture was opened — the app may not be on the device now; try again, or install_app`)
                }
                resetReport = { done: [...done.done, 'app-install'] }
                // The recorder's build is left to launch_app, as without reset: a later launch of another build is what
                // Verify then resets, and this reset of the first did not prepare it. Only an agent's misuse reaches it.
              } catch (e) {
                return err(`connect_device: the device's reset failed (${(e as Error).message}), so no capture was opened — if the device is shut down, boot it with boot_device first`)
              }
            }
            // A new capture replaces the one before, whatever device it was on: it holds what was typed. It is replaced
            // only once this call is past every refusal below, so a refused opening leaves it as it was (CodeRabbit,
            // #1490). On another device its observation is turned off then, or that device's watchers would go on being
            // told a capture is open there (#1400); one that expired was let go, and the relay disarmed it as the holder left.
            listen()
            const seen = publications
            const platform = await platformOf(client, sessionId)
            let observing = false
            let why: string | undefined
            try { observing = await client.observe(sessionId, true) } catch (e) { why = (e as Error).message }
            // Refused here, this call armed this device for nothing: disarmed again unless a capture is open on it.
            const refuse = (message: string) => {
              if (observing && currentCapture()?.sessionId !== sessionId) void client.observe(sessionId, false).catch(() => false)
              return err(message)
            }
            // Again with no await before the assignment: a second connect_device and a capture_flow on its recorder may
            // have run during the ones above.
            if (verifyingOn !== undefined) {
              return refuse(`connect_device: a capture is being verified on ${verifyingOn} — wait for capture_flow to answer, then open a new one`)
            }
            // An opening without reset may have passed the check above before another call's reset began.
            if (!reset && resettingOn !== undefined) return refuse(`connect_device: ${resettingOn} is being reset for a capture — wait for that call to answer`)
            // Held locally: another opening may replace `capture` during the awaits below, and this device's viewport
            // belongs to this recorder, not to whichever is current then (CodeRabbit, #1490).
            const published = new AgentCaptureRecorder(sessionId, platform, observing)
            // Read in the same step as the swap: another opening may have published during the awaits above, and the
            // device to disarm is the one whose recorder this call replaces now (CodeRabbit, #1490).
            const before = capture
            const said = client.networkState(sessionId)
            published.noteNetwork(sessionId, said && positionOf(said))
            capture = published
            publications++
            release()
            clearTimeout(dropTimer)
            if (before && before.sessionId !== sessionId) await client.observe(before.sessionId, false).catch(() => false)
            // Another opening published while this one armed its device, and may have turned that device off as the one its
            // capture replaced: armed again, so the recorder and the device agree. Only then, so an opening costs no extra call.
            if (observing && publications !== seen + 1 && capture === published) await client.observe(sessionId, true).catch(() => false)
            // The screen the capture's points are made on, and so the one its flow is written for, whatever Verify runs on.
            published.viewport = viewportOf(await client.chrome(sessionId, 2_000).catch(() => null))
            const note = observing
              ? 'Touches by coordinates are named by what they hit; on iOS, only in an app started after this (launch_app with arguments, or a fresh install).'
              : `This device's touches cannot be observed${why ? ` (${why})` : ' (an older relay or agent)'}: a tap by coordinates is named by the tree you read before it, or kept as a point.`
            return ok(JSON.stringify({ connected: true, sessionId, watchUrl, ...watch, ...recordingNote, ...offlineNote(sessionId), capture: { open: true, observing, note, ...(resetReport ? { reset: resetReport } : {}) } }))
          } finally {
            release()
          }
        }
        // `capture: false` ends the open capture: what it held (typed text included) goes, and run_flow types again — an
        // edited flow is replayed this way (CodeRabbit, #1258). Never while a Verify of it runs.
        if (open === false) {
          const c = currentCapture()
          if (c?.verifying) return err('connect_device: the capture is being verified — wait for capture_flow to answer, then end it')
          if (c) {
            capture = null
            clearTimeout(dropTimer)
            await client.observe(c.sessionId, false).catch(() => false)
          }
          return ok(JSON.stringify({ connected: true, sessionId, watchUrl, ...watch, ...recordingNote, ...offlineNote(sessionId), capture: { open: false, ended: c !== null } }))
        }
        // Back on the capture's device: it is held again, so the hour after a release starts over at the next.
        if (currentCapture()?.sessionId === sessionId) {
          capture!.hold()
          clearTimeout(dropTimer)
          // The relay disarmed observation as this holder left or its socket dropped: arm it again, so a touch is named by
          // what it hit and the device's watchers are told a capture is open (#1400). The same holder arming twice is no
          // change there.
          if (capture!.observing) await client.observe(sessionId, true).catch(() => false)
        }
        return ok(JSON.stringify({ connected: true, sessionId, watchUrl, ...watch, ...recordingNote, ...offlineNote(sessionId) }))
      } catch (e) {
        return err(`connect_device failed: ${(e as Error).message}`)
      }
    },
  )

  register(
    'disconnect_device',
    {
      description: 'End a device session and release the connection.',
      inputSchema: {
        sessionId: z.string().describe('Session ID to disconnect'),
      },
    },
    async ({ sessionId }) => {
      try {
        // The leave goes first, and the discard follows it with no await between:
        // disconnectDevice is synchronous and its send throws on a closed socket, and a
        // leave that never left must not take the recording with it. Nothing can interleave
        // the two, so no frame lands in a recording about to be discarded and no start or
        // stop continuation runs before the discard is remembered.
        const state = videoRecording?.sessionId === sessionId ? videoRecording : null
        const discarded = state !== null
        client.disconnectDevice(sessionId)
        // Discard by identity, and remember it: a start or stop still in flight for this
        // recording must neither clear a newer one nor resurrect this one as an orphan, since
        // the leave above ended its stream ownership at the relay.
        if (state) {
          discardedRecordings.add(state)
          if (state.kind === 'recording') state.detach()
          if (videoRecording === state) videoRecording = null
        }
        heldOffline.delete(sessionId)
        // The leave asks for online. If that fails too, the next offline heard is taken as somebody's.
        stranded.delete(sessionId)
        const c = currentCapture()
        if (c?.sessionId === sessionId) {
          c.release()
          clearTimeout(dropTimer)
          dropTimer = setTimeout(() => { if (capture === c) capture = null }, KEEP_AFTER_RELEASE_MS)
          dropTimer.unref()
        }
        return ok(JSON.stringify({ disconnected: true, sessionId, ...(discarded ? { recordingDiscarded: true } : {}) }))
      } catch (e) {
        return err(`disconnect_device failed: ${(e as Error).message}`)
      }
    },
  )

  register(
    'boot_device',
    {
      description: 'Boot a simulator/emulator. Requires connect_device first. Waits up to 3 minutes for the device to be ready.',
      inputSchema: {
        sessionId: z.string(),
        deviceId: z.string().describe('Device ID from list_devices'),
        acceptH264: z.boolean().optional().describe('iOS: stream H.264 instead of JPEG, which start_recording needs'),
      },
    },
    async ({ sessionId, deviceId, acceptH264 }) => {
      // A boot under a reset for a capture would abandon the reset.
      if (resettingOn === sessionId) return err(`boot_device: ${sessionId} is being reset for a capture — wait for that connect_device to answer`)
      try {
        await client.bootDevice(sessionId, deviceId, { acceptH264 })
        return ok(JSON.stringify({ booted: true, sessionId, deviceId }))
      } catch (e) {
        return err(`boot_device failed: ${(e as Error).message}`)
      }
    },
  )

  register(
    'shutdown_device',
    {
      description:
        'Shut the session\'s booted simulator/emulator down — powers the device off to free resources or force a ' +
        'cold boot next time. Unlike disconnect_device (which only leaves the session, leaving the device running), ' +
        'this actually stops the device. Requires connect_device first. Waits up to 30 seconds.',
      inputSchema: {
        sessionId: z.string(),
        deviceId: z.string().describe('Device ID from list_devices'),
      },
    },
    async ({ sessionId, deviceId }) => {
      try {
        await client.shutdownDevice(sessionId, deviceId)
        return ok(JSON.stringify({ shutdown: true, sessionId, deviceId }))
      } catch (e) {
        return err(`shutdown_device failed: ${(e as Error).message}`)
      }
    },
  )

  register(
    'query_ui_tree',
    {
      description:
        'Query the accessibility tree of the current screen: interactive, text-bearing or identified elements as ' +
        '{ role, label, identifier, placeholder, frame, enabled, rawRole, secure, focused, checked, selected, rowLabel }. placeholder is a text field\'s hint, if any; ' +
        'a bare-text selector falls back to it after label. rowLabel: an unnamed switch\'s row title, for ' +
        'turnOn / turnOff and assertVisible checked. Frames are normalized 0-1 in screenshot space. ' +
        'Prefer this over a screenshot; tap an element through tap\'s element.',
      inputSchema: {
        sessionId: z.string(),
      },
    },
    async ({ sessionId }) => {
      try {
        const read = await client.queryUITreeWithTurn(sessionId)
        // Keep unturned app-space elements for capture recording: it maps pixel taps back via fromFramePoint.
        recording(sessionId)?.tree(read.elements, { interfaceTurn: read.interfaceTurn, ...(read.aspect !== undefined ? { aspect: read.aspect } : {}) })
        const elements = read.interfaceTurn
          ? read.elements.map((el) => ({ ...el, frame: toFrameRect(read.interfaceTurn, el.frame) }))
          : read.elements
        return ok(JSON.stringify({ count: elements.length, elements }, null, 2))
      } catch (e) {
        return err(`query_ui_tree failed: ${(e as Error).message}`)
      }
    },
  )

  /** What a flow run to end online did to `stranded`, `run_flow`'s and a Verify's alike. */
  const noteNetwork = (sessionId: string, result: FlowResult): void => {
    if (result.networkNotRestored !== undefined) stranded.add(sessionId)
    else if (result.networkRestored) stranded.delete(sessionId)
  }

  function flowResponse(result: FlowResult, appCheckSkipped?: string): Record<string, unknown> {
    let screenshotPath: string | undefined
    if (result.failureScreenshot) {
      screenshotPath = path.join(os.tmpdir(), `tapflow-flow-failure-${Date.now()}.png`)
      fs.writeFileSync(screenshotPath, result.failureScreenshot)
    }
    return {
      name: result.name,
      status: result.status,
      durationMs: result.durationMs,
      steps: result.steps,
      ...(result.failureMessage ? { failureMessage: result.failureMessage } : {}),
      ...(result.failureKind ? { failureKind: result.failureKind } : {}),
      ...(screenshotPath ? { failureScreenshotPath: screenshotPath } : {}),
      ...(result.networkNotRestored !== undefined ? { networkNotRestored: result.networkNotRestored } : {}),
      // The flow ran without its appId being compared with the build's, and why.
      ...(appCheckSkipped ? { appCheckSkipped } : {}),
    }
  }

  register(
    'run_flow',
    {
      description:
        'Replay a tapflow flow (YAML) deterministically — no LLM in the loop: one captured with capture_flow, or one you ' +
        'repaired, instead of tapping step by step. Pass the YAML inline via "flow", or a ' +
        'file path via "path" (resolved from the MCP server process cwd). Steps: get_testing_guide topic flows. launchApp launches the ' +
        'buildId argument. When buildId is set, the build is installed before replaying (like `tapflow flow run --build`) ' +
        'so clearState/launchApp have the app present — pass install:false to skip. A flow whose appId differs from ' +
        "the build's bundle id is not run and returns an error naming both. Returns per-step results; on failure " +
        'a screenshot is saved to a temp file.',
      inputSchema: {
        sessionId: z.string().describe('Session ID from list_devices (connect_device first)'),
        flow: z.string().optional().describe('Flow YAML content (inline)'),
        path: z.string().optional().describe('Path to a flow YAML file (alternative to "flow")'),
        buildId: z.number().int().optional().describe('Build under test — installed before replay and launched by the launchApp step (from list_builds)'),
        install: z.boolean().optional().describe('Install buildId before replaying (default: true when buildId is set)'),
      },
    },
    async ({ sessionId, flow, path: flowPath, buildId, install }, extra) => {
      try {
        if ((flow === undefined) === (flowPath === undefined)) {
          return err('run_flow needs exactly one of "flow" (inline YAML) or "path"')
        }
        let yamlText: string
        if (flow !== undefined) {
          yamlText = flow
        } else {
          // Constrain file reads to the server cwd subtree — this tool loads
          // flow YAML, not arbitrary files. Anything else goes through "flow".
          const resolved = path.resolve(flowPath!)
          if (!resolved.startsWith(process.cwd() + path.sep)) {
            return err(`run_flow "path" must stay inside the MCP server working directory (${process.cwd()}) — pass the YAML inline via "flow" instead`)
          }
          yamlText = fs.readFileSync(resolved, 'utf-8')
        }
        const parsed = parseFlow(yamlText, flowPath ?? 'inline-flow.yaml')
        const platform = await platformOf(client, sessionId)
        // A button the platform has none of, refused before anything is installed — the same verdict `flow run`
        // reaches before it picks a device, and reported as the same result a run would give.
        if (platform !== undefined) {
          const missing = unavailableButton(parsed, platform)
          if (missing !== null && missing !== 'needs-chrome') {
            return ok(JSON.stringify(flowResponse(refusedFlow(parsed, missing.index, unavailableButtonMessage(missing, platform), { beforeRun: true })), null, 2))
          }
        }
        // run_flow is given no secrets (a server's environment holds its relay token), so a flow that types one is
        // refused here, before the install, as the engine would refuse it after.
        const secret = missingSecret(parsed, undefined)
        if (secret) return ok(JSON.stringify(flowResponse(refusedFlow(parsed, secret.index, missingSecretMessage(secret.name), { beforeRun: true })), null, 2))
        // A capture cannot tell whether text a flow types is a secret (it reads the field before type_text does), and a
        // flow it saves would write it as it is.
        const rec = recording(sessionId)
        // Refused while the capture verifies too: it is still open (CodeRabbit, #1248).
        const typing = captured(sessionId) ? parsed.steps.findIndex((s) => s.type === 'inputText') : -1
        if (typing >= 0) return ok(JSON.stringify(flowResponse(refusedFlow(parsed, typing, 'while a capture is open, type with type_text, so the capture can tell a password from plain text', { beforeRun: true })), null, 2))
        const keying = captured(sessionId) ? parsed.steps.findIndex((s) => s.type === 'pressKey' && !CAPTURE_KEYS.has(s.code)) : -1
        if (keying >= 0) return ok(JSON.stringify(flowResponse(refusedFlow(parsed, keying, CAPTURE_KEY_REFUSAL, { beforeRun: true })), null, 2))
        // The same check as `flow run --build`, before the device is touched. With one flow, "skipped" leaves nothing
        // run, which `flow run` also treats as an error rather than a pass.
        let appCheckSkipped: string | undefined
        if (buildId !== undefined) {
          const build = await client.lookupBuild(buildId)
          if (build.kind === 'not-found') return err(`run_flow: build ${buildId} not found (see list_builds)`)
          if (build.kind === 'found') {
            const verdict = isEligible(parsed, { build: { id: buildId, bundleId: build.bundleId } })
            if (!verdict.ok) return err(`run_flow did not run the flow: ${verdict.message} — set the flow's appId to the build's, remove it, or pick another build`)
          } else if (parsed.appId !== undefined) {
            appCheckSkipped = build.reason
          }
        }
        // Install the build before replaying (mirrors `flow run --build`) so clearState/launchApp find the app present; skip with install:false.
        if (buildId !== undefined && install !== false) {
          await client.installApp(sessionId, buildId)
        }
        const base = makeFlowDriver(client, sessionId, buildId)
        const driver = rec ? recordingDriver(base, rec) : base
        // The block's time is its start: a tree it reads is after it, not the screen after the step before it.
        const blockAt = Date.now()
        const leaves = client.leaveCount(sessionId)
        // Online again since, by a flow's own step or a leave: the next offline is somebody's choice.
        if (client.isOffline(sessionId) === false) stranded.delete(sessionId)
        const networkAfter = client.isOffline(sessionId) && !stranded.has(sessionId) ? 'offline' : 'online'
        const result = await runFlow(parsed, driver, {
          onStep: stepsToWatchers(sessionId, progressOf(extra)),
          ...(platform !== undefined ? { platform } : {}),
          networkAfter,
          ...carried(sessionId),
        })
        if (result.lastAction) client.noteRun(sessionId, result.lastAction, leaves)
        if (networkAfter === 'online') noteNetwork(sessionId, result)
        if (rec) {
          rec.take()
          const passed = result.steps.findIndex((s) => s.status !== 'passed')
          // The build is the capture's only once this block launched it: a tap-only block naming another changes nothing
          // the device runs (CodeRabbit, #1248).
          const launched = parsed.steps.slice(0, passed < 0 ? undefined : passed).some((st) => st.type === 'launchApp')
          if (buildId !== undefined && launched) rec.buildId = buildId
          rec.addBlock({
            kind: 'flow', at: blockAt, steps: parsed.steps, passed: passed < 0 ? parsed.steps.length : passed,
            ...(result.networkRestored ? { restored: result.networkRestored } : {}),
            source: { ...(flowPath !== undefined ? { path: flowPath } : {}), hash: createHash('sha256').update(yamlText).digest('hex').slice(0, 12) },
          })
        }
        return ok(JSON.stringify(flowResponse(result, appCheckSkipped), null, 2))
      } catch (e) {
        return err(`run_flow failed: ${(e as Error).message}`)
      }
    },
  )

  /** A step as `list_captured_steps` shows it: what is known, and what may be chosen, never a typed secret's value. */
  function listed(s: AgentStep, n: number): Record<string, unknown> {
    return {
      n,
      // A step with no step of its own is typed text kept as a secret, or one left out for holding one (`withheld`).
      step: (s.step && s.turn) ?? s.step ?? (s.withheld ? null : { type: 'inputSecret', name: '(named in capture_flow secrets)' }),
      origin: s.origin,
      ...(s.fragile ? { fragile: s.fragile } : {}),
      ...(s.mismatch ? { touchHit: s.mismatch } : {}),
      ...(s.noResponse ? { noResponse: true } : {}),
      ...(s.raw.whileOffline ? { offline: true } : {}),
      ...(s.unasked ? { unasked: true } : {}),
      ...(s.landed && s.landed.on !== 'app' ? { landed: s.landed } : {}),
      ...(s.withheld ? { withheld: true } : {}),
      ...(s.block !== undefined ? { block: s.block } : {}),
      ...(s.failed ? { failed: true } : {}),
      ...expectations(s),
    }
  }

  /**
   * What a step may expect, by the candidate numbers capture_flow takes. One the screen already showed before the step
   * is left out and counted: it proves nothing about the touch, capture_flow does not count it, and a real agent found a
   * dozen of them per step (tab bar, titles) around the one that mattered (L6a E2E, 2026-11-27).
   */
  function expectations(s: AgentStep): Record<string, unknown> {
    const all = (s.expectable ?? []).map((c, i) => ({ candidate: i, selector: c.selector, warnings: c.warnings }))
    const fresh = all.filter((c) => !c.warnings.includes('before'))
    // A step whose only change is a title repeating a label already on screen (a tab named as its page) brought nothing
    // new: then all are offered, warned, rather than none (pre-PR review).
    const offered = fresh.length ? fresh : all
    const shown = all.length - offered.length
    return {
      ...(offered.length ? { expect: offered.map(({ warnings, ...c }) => ({ ...c, ...(warnings.length ? { warnings } : {}) })) } : {}),
      ...(shown ? { alreadyShown: shown } : {}),
    }
  }

  register(
    'list_captured_steps',
    {
      description:
        'The open capture\'s numbered steps, how each is named, and what each may expect. Choose from them in capture_flow.',
    },
    async () => {
      const c = currentCapture()
      if (!c) return err('list_captured_steps: no capture is open — connect_device with capture: true, then use the device')
      const steps = agentSteps(c)
      const notes: string[] = []
      if (!c.observing) notes.push('Touches were not observed on this device: taps by coordinates are named by the tree before them, or kept as points.')
      if (!steps.some((s) => s.step?.type === 'launchApp')) notes.push('No build was launched while capturing: every flow begins by launching the app, so capture_flow refuses until you launch it with launch_app (or run_flow with buildId).')
      if (c.launchOptions) notes.push('The app was launched with arguments, which a flow\'s launchApp does not carry.')
      if (c.unconfirmed) notes.push(`${c.unconfirmed} input${c.unconfirmed === 1 ? ' was' : 's were'} not confirmed and may not have landed; they are listed, and Verify shows whether they belong.`)
      if (c.failedBefore.size) notes.push(`Failed in an earlier Verify: ${[...c.failedBefore].sort((a, b) => a - b).map((k) => `#${k}`).join(', ')}`)
      return ok(JSON.stringify({ sessionId: c.sessionId, verifyAttempts: c.attempts, steps: steps.map((s, i) => listed(s, i + 1)), ...(notes.length ? { notes } : {}) }))
    },
  )

  /** Watched, what going offline is there to cut off would be over before the switch. */
  const cutShortOf = (flow: AgentFlow) => new Set(flow.cutShort.map((i) => flow.steps[i]!))

  register(
    'capture_flow',
    {
      description:
        'Make a flow of the captured steps by your choices, reset the device as CI does, and replay it. Returns the YAML only if it passes. ' +
        'Read get_testing_guide topic flows first.',
      inputSchema: {
        sessionId: z.string().describe('Session to verify on'),
        name: z.string(),
        from: z.number().int().optional(),
        to: z.number().int().optional(),
        drop: z.array(z.number().int()).optional(),
        expect: z.array(z.object({ step: z.number().int(), candidate: z.number().int() })).optional(),
        secrets: z.array(z.object({ step: z.number().int(), name: z.string() })).optional().describe('e.g. APP_PASSWORD'),
      },
    },
    async ({ sessionId, name, from, to, drop, expect, secrets }, extra) => {
      const c = currentCapture()
      if (!c) return err('capture_flow: no capture is open — connect_device with capture: true, then use the device')
      // The recorder's own flag is enough: `connect_device` refuses to replace it while `verifyingOn` is set.
      if (c.verifying) return err('capture_flow: a Verify of this capture is already running')
      if (resettingOn !== undefined) return err(`capture_flow: ${resettingOn} is being reset for a new capture — wait for that connect_device to answer`)
      // Taken before the first await, and given back on every way out: a second call in between would reset and replay
      // beside this one (CodeRabbit, #1248). Nothing the agent does meanwhile is recorded, nor anything the Verify sends.
      c.verifying = true
      verifyingOn = sessionId
      // Watchers are told where the Verify is once it is past every refusal (#1400): on the session it replays on, and
      // on the capture's when that is another, since that is the page the person was given. Every start gets an end,
      // here or in `finally`; one lost with the socket is closed by the page itself.
      let tell: ((phase: CapturePhase) => void) | undefined
      let ended = false
      const end = (outcome: Omit<Extract<CapturePhase, { kind: 'verify-end' }>, 'kind' | 'attempt' | 'on'>, attempt: number) => {
        ended = true
        tell?.({ kind: 'verify-end', attempt, ...outcome })
      }
      let attempt = c.attempts + 1
      try {
        const platform = await platformOf(client, sessionId)
        if (c.platform !== undefined && platform !== undefined && platform !== c.platform) {
          return err(`capture_flow: the capture was made on ${c.platform}, and session ${sessionId} is ${platform}`)
        }
        let appId: string | undefined
        if (c.buildId !== undefined) {
          const build = await client.lookupBuild(c.buildId)
          // Without the app's id the reset would leave its data, and a flow could pass on a sign-in left over.
          if (build.kind !== 'found' || !build.bundleId) {
            return err(`capture_flow: cannot reset the app of build ${c.buildId} (${build.kind === 'unknown' ? build.reason : build.kind === 'not-found' ? 'build not found' : 'no bundle id'}), so it was not verified`)
          }
          appId = build.bundleId
        }
        // The capture's own screen; read here only if it was not known when the capture opened, and only on its device.
        const viewport = c.viewport ?? (sessionId === c.sessionId ? viewportOf(await client.chrome(sessionId, 2_000).catch(() => null)) : undefined)
        const made = agentFlow(agentSteps(c), {
          name, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}),
          ...(drop ? { drop } : {}), ...(expect ? { expect } : {}), ...(secrets ? { secrets } : {}),
          failedBefore: [...c.failedBefore], attempt: c.attempts + 1,
        }, { ...(appId ? { appId } : {}), ...(viewport ? { viewport } : {}) })
        if (!made.ok) return err(JSON.stringify({ verified: false, refused: made.refusals }))
        if (c.buildId === undefined && made.flow.steps.some((st) => st.type === 'launchApp')) {
          return err('capture_flow: the flow launches the app, and no build was launched while capturing — launch it with launch_app first, so Verify knows which')
        }
        // Numbered as the result will be. A reset that fails is not a try in the result's count, so the next start shows
        // the same number again: what the agent is told and what its watchers see stay the same.
        attempt = c.attempts + 1
        const on = sessionId === c.sessionId ? undefined : await deviceNameOf(client, sessionId)
        const captureSession = c.sessionId
        tell = (phase) => {
          client.capturePhase(sessionId, phase)
          if (on !== undefined) client.capturePhase(captureSession, { ...phase, on })
        }
        tell({ kind: 'verify-start', attempt, name })
        // Named before it starts, so its watchers see the reset's clear-state under the Verify rather than under whatever
        // the agent did last. An older relay drops the phases, and this label is then the Verify's only mark.
        client.activity(sessionId, VERIFY_RESET_LABEL)
        // A boot connect_device sent to start this device's screen would abandon a reset sent under it.
        await startingScreen.get(sessionId)?.catch(() => undefined)
        if (sessionId === c.sessionId) c.noteReset()
        const reset = await client.runReset(sessionId, appId ? [appId] : [])
        // A reset that left something (Android's `pm clear` timing out reports `app-data` failed) may leave a sign-in a
        // replay passes on: not a start a CI run gets (CodeRabbit, #1248).
        if (reset?.failed.length) {
          end({ result: 'failed', stage: 'reset', reason: `the device's reset failed for ${reset.failed.join(', ')}` }, attempt)
          return err(`capture_flow: the device's reset failed for ${reset.failed.join(', ')}, so the flow was not verified — try again, or reboot the device`)
        }
        if (reset === undefined && appId) await client.clearState(sessionId, appId)
        c.attempts++
        const result = await runFlow(
          { name, ...(appId ? { appId } : {}), ...(made.flow.viewport ? { viewport: made.flow.viewport } : {}), steps: made.flow.steps },
          makeFlowDriver(client, sessionId, c.buildId),
          // Each tap named as Manual's capture names it, on the reset device's screen (`namedByVerify`), and what each
          // touch did watched, as Manual's Verify watches it (`effectsByVerify`).
          { secrets: made.flow.secrets, onStep: stepsToWatchers(sessionId, progressOf(extra), 'Verify replay 1, '), nameTouches: true, observeEffects: true, notObserved: cutShortOf(made.flow), ...verifyClock, ...(platform !== undefined ? { platform } : {}) },
        )
        noteNetwork(sessionId, result)
        let networkNotRestored = result.networkNotRestored
        const resetNote = reset ? {} : { resetNote: appId ? 'The device\'s agent cannot reset it as a run does: only the app\'s data was cleared.' : 'The device\'s agent cannot reset it as a run does, and nothing was reset.' }
        if (result.status === 'passed') {
          // The names are kept only once they have been replayed from a reset too: a name chosen on one screen cannot
          // vouch for the screens a `scroll { until }` or a label's partial match stops at first (design review). The
          // same replay is the second look at each touch, which every Verify takes: Manual writes only what two looks
          // from a reset agree a touch did (Match and Verify), and a capture made here carries the same checks
          // (`effectsByVerify`). Within this try, so watchers hear one end; a replay that fails is not a failed step the
          // agent can fix, so it goes in no `failedBefore`, the flow keeps the selectors the agent tapped with, and the
          // touches it did not watch keep the first look.
          let kept = made.flow
          const replayNotes: string[] = []
          let secondSteps: FlowResult['steps'] = []
          const named = namedByVerify(c, made.flow, result.steps, { name, ...(appId ? { appId } : {}) })
          const renamed = named.renamed > 0
          // Fixed text, since a thrown error's own can name a selector or a value. Both notes when names changed: the
          // selectors kept, and where the checks rest on one look.
          const failedReplay = (names: string, effects: string) => {
            if (renamed) replayNotes.push(`Kept the selectors you tapped with: ${names}`)
            replayNotes.push(effects)
          }
          const allFirst = (why: string) => `Each touch's checks are from the first replay alone: ${why}`
          // A reset that throws (`device:run-reset-error`) or a replay that does is not the flow failing: it passed.
          try {
            client.activity(sessionId, renamed ? VERIFY_NAMES_LABEL : VERIFY_EFFECTS_LABEL)
            const again = await client.runReset(sessionId, appId ? [appId] : [])
            if (again?.failed.length) {
              failedReplay(`the device's reset failed for ${again.failed.join(', ')} before the flow named as a person's capture names it could be replayed`,
                allFirst(`the device's reset failed for ${again.failed.join(', ')} before the second`))
            } else {
              if (again === undefined && appId) await client.clearState(sessionId, appId)
              const replayed = renamed ? named.flow : made.flow
              const second = await runFlow(
                { name, ...(appId ? { appId } : {}), ...(replayed.viewport ? { viewport: replayed.viewport } : {}), steps: replayed.steps },
                makeFlowDriver(client, sessionId, c.buildId),
                { secrets: replayed.secrets, onStep: stepsToWatchers(sessionId, progressOf(extra), 'Verify replay 2, '), observeEffects: true, notObserved: cutShortOf(replayed), ...verifyClock, ...(platform !== undefined ? { platform } : {}) },
              )
              noteNetwork(sessionId, second)
              // An agent too old for the reset left the first replay's network as it was: only a restore clears that.
              if (again !== undefined || second.networkRestored) networkNotRestored = second.networkNotRestored
              else networkNotRestored = second.networkNotRestored ?? networkNotRestored
              secondSteps = second.steps
              if (second.status === 'passed') kept = replayed
              else {
                // The touches before the failed step were watched twice and agreed on; from it on, the first look stands.
                const at = second.steps.find((st) => st.status === 'failed')
                failedReplay(`the flow named as a person's capture names it (label first) did not pass a replay${at ? ` at step ${at.index + 1}` : ''}`,
                  at
                    ? `From step ${at.index + 1} on, each touch's checks are from the first replay alone: the second replay from a reset failed there`
                    : allFirst('the second replay from a reset stopped before its first step'))
              }
            }
          } catch {
            kept = made.flow
            failedReplay('the device could not be reset and the flow replayed with the names a person\'s capture would give',
              allFirst('the device could not be reset and the flow replayed a second time'))
          }
          // Both replays ran the same steps by position (names change a selector, never the count). The capture's screen
          // stays the flow's `viewport`, as it was before effects were watched.
          kept = effectsByVerify(c, kept, result.steps, secondSteps, { name, ...(appId ? { appId } : {}) })
          const yaml = kept.yaml
          end({ result: 'passed', ...(yaml.length <= CAPTURE_YAML_MAX ? { yaml } : { yamlOmitted: 'too-large' as const }) }, attempt)
          return ok(JSON.stringify({
            verified: true, attempt: c.attempts, ...resetNote, ...(networkNotRestored !== undefined ? { networkNotRestored } : {}), notes: [...kept.notes, ...replayNotes], yaml,
          }))
        }
        const failed = result.steps.find((s) => s.status === 'failed')
        const failedStep = failed ? made.flow.steps[failed.index] : undefined
        // The step as watchers already saw it named, never `failed.name` or the message, which can carry what was typed.
        end(failed && failedStep
          ? { result: 'failed', stage: 'step', step: failed.index + 1, reason: activityLabel(failedStep) + (result.failureKind === 'environment' ? ' (the device or session, not the app)' : '') }
          : { result: 'failed', stage: 'error', reason: 'the replay stopped before a step failed' }, attempt)
        const k = failed ? made.flow.origins[failed.index] : null
        if (k) c.failedBefore.add(k)
        return ok(JSON.stringify({
          verified: false, attempt: c.attempts, ...resetNote, ...(networkNotRestored !== undefined ? { networkNotRestored } : {}),
          ...(k ? { failedStep: k } : {}), ...(failed ? { flowStep: failed.index + 1, name: failed.name } : {}),
          ...(result.failureMessage ? { message: result.failureMessage } : {}),
          ...(result.failureKind ? { failureKind: result.failureKind } : {}),
          ...(failed?.suggestions ? { suggestions: failed.suggestions } : {}),
          ...(failed?.load ? { load: failed.load } : {}),
        }))
      } catch (e) {
        return err(`capture_flow failed: ${(e as Error).message}`)
      } finally {
        // The error's own text stays out: it can name a selector or a value a watcher is not shown.
        if (!ended) end({ result: 'failed', stage: 'error', reason: 'Verify stopped with an error' }, attempt)
        c.take()
        c.verifying = false
        verifyingOn = undefined
      }
    },
  )

  register(
    'screenshot',
    {
      description: 'Capture the current screen of a device. Returns the image so you can analyze it.',
      inputSchema: {
        sessionId: z.string(),
        format: z.enum(['png', 'jpeg']).optional().describe(
          'Preferred image format (default: png). An older Android agent returns PNG; the response says so when it ' +
          'differs.',
        ),
      },
    },
    async ({ sessionId, format }) => {
      try {
        const requested = format ?? 'png'
        const buf = await client.screenshot(sessionId, requested)
        // The bytes decide, not what was asked for and not what the reply claims. Falling back to the
        // request when nothing matches keeps the old behaviour for a producer neither signature
        // covers, and says so rather than presenting a guess as a reading.
        const sniffed = sniffImageFormat(buf)
        const actual = sniffed ?? requested
        const mimeType = actual === 'jpeg' ? 'image/jpeg' : 'image/png'
        const ext = actual === 'jpeg' ? 'jpg' : 'png'
        const filename = `tapflow-${sessionId.slice(0, 8)}-${Date.now()}.${ext}`
        const filePath = path.join(os.tmpdir(), filename)
        fs.writeFileSync(filePath, buf)
        const dims = getImageDimensions(buf, actual)
        const dimText = dims ? ` (${dims.width}×${dims.height}px)` : ''
        // Named only when it differs, so the ordinary case stays quiet — and named at all because the
        // caller asked for something it did not get, and `tap` takes these dimensions as divisors.
        const formatNote = sniffed === null
          ? ` — the image is in an unrecognised format, read as ${requested}`
          : sniffed !== requested
            ? ` — ${requested} was requested but the device produced ${sniffed}`
            : ''
        return {
          content: [
            { type: 'image' as const, data: buf.toString('base64'), mimeType },
            { type: 'text' as const, text: `Screenshot saved: ${filePath}${dimText}${formatNote}` },
          ],
        }
      } catch (e) {
        return err(`screenshot failed: ${(e as Error).message}`)
      }
    },
  )

  register(
    'start_recording',
    {
      description: 'Start recording the screen as video; stop_recording uploads an MP4 and returns its link. ' +
        'One at a time. On iOS, boot with acceptH264: true first, or it streams JPEG, which cannot be recorded.',
      inputSchema: {
        sessionId: z.string(),
      },
    },
    async ({ sessionId }) => {
      listenForLoss()
      // A stream-on from an earlier recording that was discarded or interrupted is still in
      // flight: wait for it to settle and its cleanup to confirm, rather than attach this
      // recording's listener while that stream state is uncertain. A start still running as
      // the current recording is not waited on; the check below refuses it as already running.
      while (pendingStart && pendingStart.state !== videoRecording) {
        await pendingStart.promise.catch(() => undefined)
      }
      noteSessionLostIfSo()
      // Stream ownership left over from an earlier recording is confirmed off before any new
      // listener attaches: frames carry no session id, so a stream still sending would be
      // recorded as this session's.
      if (videoRecording?.kind === 'orphan') {
        const orphan = videoRecording
        if (orphan.clearing) {
          return err('start_recording: confirming the previous stream is off is still in flight; call again once it answers')
        }
        const clearing = streamOffConfirmed(orphan.sessionId)
        orphan.clearing = clearing
        let confirmed: boolean
        try {
          confirmed = await clearing
        } finally {
          if (orphan.clearing === clearing) orphan.clearing = undefined
        }
        if (videoRecording !== orphan) {
          return err('start_recording: the previous stream cleanup was superseded while it ran; recording_status shows what is current')
        }
        if (!confirmed) {
          return err(`start_recording: the stream on ${orphan.sessionId} may still be on, and turning it off was not confirmed, so no new recording can attach yet. Call stop_recording on ${orphan.sessionId} to retry turning it off, or disconnect_device to discard it.`)
        }
        videoRecording = null
      }
      if (videoRecording) {
        return err(videoRecording.kind === 'finished'
          ? `start_recording: a finished recording on ${videoRecording.sessionId} is awaiting upload; stop_recording retries it before another can start`
          : videoRecording.sessionId === sessionId
            ? 'start_recording: a recording is already running on this session; recording_status shows it, stop_recording ends it'
            : `start_recording: a recording is already running on ${videoRecording.sessionId}; stop it before recording another session`)
      }
      const recorder = new Mp4Recorder()
      const detach = client.onFrame((frame) => recorder.frame(frame))
      const state: RecordingState = {
        kind: 'recording', sessionId, recorder, detach, starting: true,
      }
      videoRecording = state
      const run = async (): Promise<ToolResult> => {
        let enableError: unknown
        try {
          if ((await client.setSessionStream(sessionId, true)) !== true) {
            throw new Error('the relay did not turn the stream on')
          }
        } catch (e) {
          enableError = e
        }
        state.starting = false
        if (enableError === undefined && videoRecording === state) {
          return ok(JSON.stringify({
            recording: true, sessionId,
            note: 'Recording. It keeps frames from the first decodable keyframe; recording_status shows whether one has arrived.',
          }))
        }
        // The enable failed, timed out, or landed after this recording was discarded or
        // interrupted: the stream may be on with nobody recording it. Confirm it off before
        // releasing the slot, and touch only state that is still this recording's. A newer
        // recording on the same session owns the stream setting now, so it is left alone; a
        // discarded recording's leave already ended its ownership at the relay.
        detach()
        const current = videoRecording
        const newerSameSession = current !== state && current?.kind === 'recording' && current.sessionId === sessionId
        if (!newerSameSession && !discardedRecordings.has(state)) {
          const confirmed = await streamOffConfirmed(sessionId)
          const after = videoRecording
          if (confirmed) {
            if (after === state) videoRecording = null
            else if (after?.kind === 'orphan' && after.sessionId === sessionId) videoRecording = null
            else if (after?.kind === 'finished' && after.sessionId === sessionId) after.streamLeftOn = false
          } else if (after === state || after === null) {
            videoRecording = { kind: 'orphan', sessionId }
          } else if (after.kind === 'finished' && after.sessionId === sessionId) {
            after.streamLeftOn = true
          }
          // A slot held by another session cannot also hold this orphan; that path needs a
          // discard or interrupt to have freed the slot, and both end or retain ownership above.
        }
        return enableError !== undefined
          ? err(`start_recording failed: ${(enableError as Error).message}`)
          : err('start_recording: the recording was discarded or interrupted while its stream was turning on, so it is not running')
      }
      const promise = run().finally(() => {
        if (pendingStart?.promise === promise) pendingStart = null
      })
      state.startPromise = promise
      pendingStart = { state, promise }
      return promise
    },
  )

  register(
    'stop_recording',
    {
      description: 'Stop recording, upload the MP4 and return its link for the person. ' +
        'If the upload fails, calling again retries it.',
      inputSchema: {
        sessionId: z.string(),
      },
    },
    async ({ sessionId }) => {
      // An overlapping stop of the same recording shares the one in flight, in either state,
      // rather than uploading it twice. A stop still in flight for a different recording, one
      // discarded and replaced since, shares nothing: this call stops the recording that is
      // current now, or errors about it, and never returns the other recording's result.
      if (pendingStop?.promise && pendingStop.state === videoRecording) {
        return pendingStop.sessionId === sessionId
          ? pendingStop.promise
          : err(`stop_recording: a stop is already in flight on ${pendingStop.sessionId}, not ${sessionId}`)
      }
      noteSessionLostIfSo()
      if (!videoRecording) return err('stop_recording: no recording is running; start_recording begins one')
      if (videoRecording.sessionId !== sessionId) {
        return err(`stop_recording: the recording is on ${videoRecording.sessionId}, not ${sessionId}`)
      }
      const initial = videoRecording
      const pending: { sessionId: string; state: VideoRecording; promise?: Promise<ToolResult> } = {
        sessionId, state: initial,
      }
      const run = async (): Promise<ToolResult> => {
        let state: VideoRecording = initial
        if (state.kind === 'orphan') {
          if (state.clearing) await state.clearing.catch(() => false)
          if (videoRecording !== state) {
            return err('stop_recording: the stream cleanup was superseded while it ran; recording_status shows what is current')
          }
          if (!(await streamOffConfirmed(sessionId))) {
            return err(`stop_recording: the stream on ${sessionId} may still be on and turning it off was not confirmed; call stop_recording again to retry, or disconnect_device to discard it`)
          }
          if (videoRecording === state) videoRecording = null
          return ok(JSON.stringify({ recording: false, sessionId, streamTurnedOff: true }))
        }
        if (state.kind === 'recording' && state.startPromise) {
          // A stop during the stream-on wait waits for the start to settle, so the enable
          // cannot land after this stop has released the slot.
          await state.startPromise
          if (videoRecording !== state) {
            // The finished state this recording became when its session was lost mid-start,
            // by identity: a finished recording of another recording on this session is not it.
            if (videoRecording?.kind === 'finished' && pending.state === videoRecording) {
              state = videoRecording
            } else {
              return err('stop_recording: the recording did not start, so there is nothing to stop; recording_status shows what is current')
            }
          }
        }
        let finishedState: Extract<VideoRecording, { kind: 'finished' }>
        if (state.kind === 'recording') {
          state.finalizing = true
          state.detach()
          // Freeze the recording before awaiting stream cleanup: discovery and stream-off
          // waits must not stretch the MP4 past the moment the listener detached. Cleanup
          // still runs when finish refuses, so a JPEG stream is not left sending.
          let finished: FinishedRecording | undefined
          let finishError: unknown
          try {
            finished = state.recorder.finish()
          } catch (e) {
            finishError = e
          }
          const streamLeftOn = !(await streamOffConfirmed(sessionId))
          if (finishError !== undefined || finished === undefined) {
            if (videoRecording === state) {
              videoRecording = streamLeftOn ? { kind: 'orphan', sessionId } : null
            } else if (streamLeftOn && videoRecording === null && !discardedRecordings.has(state)) {
              videoRecording = { kind: 'orphan', sessionId }
            }
            const hint = finishError instanceof RecordingNotReadyError && finishError.reason === 'jpeg'
              ? ' Boot the device again with boot_device acceptH264: true, then record.'
              : ' The screen may not be streaming, or its encoder offers no keyframe a decoder can start from mid-stream.'
            return err(`stop_recording: ${(finishError as Error).message}.${hint}`)
          }
          finishedState = {
            kind: 'finished', sessionId, finished,
            ...(state.interrupted ? { interrupted: true } : {}),
            ...(streamLeftOn ? { streamLeftOn: true } : {}),
          }
          if (videoRecording !== state) {
            // Discarded while the stream was turning off: do not republish or upload it.
            return err('stop_recording: the recording was discarded while it was stopping, so it was not uploaded')
          }
          pending.state = finishedState
          videoRecording = finishedState
        } else {
          finishedState = state
          if (finishedState.streamLeftOn) {
            // Confirm the stream off before this slot can be released by a successful upload.
            const streamLeftOn = !(await streamOffConfirmed(sessionId))
            if (videoRecording !== finishedState) {
              return err('stop_recording: the recording was discarded while it was stopping, so it was not uploaded')
            }
            finishedState.streamLeftOn = streamLeftOn
          }
        }
        if (videoRecording !== finishedState) {
          return err('stop_recording: the recording was discarded while it was stopping, so it was not uploaded')
        }
        const { finished } = finishedState
        let url: string
        try {
          url = await client.uploadRecording(sessionId, finished.mp4)
        } catch (e) {
          return videoRecording === finishedState
            ? err(`stop_recording failed: ${(e as Error).message}. The recording is kept; call stop_recording again to retry the upload.`)
            : err(`stop_recording failed: ${(e as Error).message}. The recording was discarded while uploading, so it is not kept.`)
        }
        // Only this recording's own slot is released, and only once the stream is confirmed
        // off; otherwise ownership stays as an orphan a later start must clear first. A newer
        // recording published meanwhile is never cleared by this older stop.
        if (videoRecording === finishedState) {
          videoRecording = finishedState.streamLeftOn ? { kind: 'orphan', sessionId } : null
        }
        return ok(JSON.stringify({
          recording: false, sessionId, url,
          frames: finished.frames, durationMs: finished.durationMs, bytes: finished.mp4.length,
          ...(finished.truncated ? { truncated: finished.truncated } : {}),
          ...(finishedState.interrupted ? { interrupted: true } : {}),
          ...(finishedState.streamLeftOn ? { streamLeftOn: true } : {}),
        }))
      }
      const promise = run().finally(() => {
        if (pendingStop?.promise === promise) pendingStop = null
      })
      pending.promise = promise
      pendingStop = pending
      return promise
    },
  )

  register(
    'recording_status',
    {
      description: 'Whether a recording is running and frames are being kept. codec jpeg cannot be recorded; ' +
        'boot with acceptH264: true.',
      inputSchema: {
        sessionId: z.string().optional(),
      },
    },
    async ({ sessionId }) => {
      noteSessionLostIfSo()
      if (!videoRecording) return ok(JSON.stringify({ recording: false }))
      if (sessionId !== undefined && videoRecording.sessionId !== sessionId) {
        return ok(JSON.stringify({ recording: false, sessionId, recordingOn: videoRecording.sessionId }))
      }
      if (videoRecording.kind === 'orphan') {
        return ok(JSON.stringify({
          recording: false, streamLeftOn: true, sessionId: videoRecording.sessionId,
          note: 'No recording is running, but this session stream may still be on; stop_recording retries turning it off.',
        }))
      }
      if (videoRecording.kind === 'finished') {
        const { finished } = videoRecording
        return ok(JSON.stringify({
          recording: false, awaitingUpload: true, sessionId: videoRecording.sessionId,
          frames: finished.frames, durationMs: finished.durationMs, bytes: finished.mp4.length,
          ...(finished.truncated ? { truncated: finished.truncated } : {}),
          ...(videoRecording.interrupted ? { interrupted: true } : {}),
          ...(videoRecording.streamLeftOn ? { streamLeftOn: true } : {}),
        }))
      }
      return ok(JSON.stringify({
        recording: true, sessionId: videoRecording.sessionId, ...videoRecording.recorder.status,
        ...(videoRecording.starting ? { starting: true } : {}),
      }))
    },
  )

  register(
    'tap',
    {
      description:
        'Tap an element query_ui_tree lists, where the device reaches it (fails naming what covers it), or, where the ' +
        'tree names nothing, a screenshot pixel with the screenshot size.',
      inputSchema: {
        sessionId: z.string(),
        element: z.object({
          text: z.string().optional(),
          id: z.string().optional(),
          label: z.string().optional(),
          role: z.string().optional(),
          index: z.number().int().optional(),
        }).optional().describe('text first (alone, as a flow writes it), else id or label; role or index picks one'),
        x: z.number().optional().describe('Pixel x in the screenshot'),
        y: z.number().optional().describe('Pixel y, 0 = top'),
        screenshotWidth: z.number().int().optional().describe('From the screenshot tool'),
        screenshotHeight: z.number().int().optional().describe('From the screenshot tool'),
        holdMs: z.number().optional().describe('Hold before releasing, ms: a long press (1000 typical)'),
      },
    },
    // A long press is a held tap rather than a tool of its own, and so is a tap on an element: every tool's schema
    // rides in every session (the budget in guide.test.ts), and a pinch is reachable through run_flow's `pinch` step.
    async ({ sessionId, element, x, y, screenshotWidth, screenshotHeight, holdMs }) => {
      const point = [x, y, screenshotWidth, screenshotHeight]
      const hasPoint = point.some((v) => v !== undefined)
      if (element !== undefined && hasPoint) return err('tap takes an element or a point, not both')
      if (element !== undefined) return tapElement(sessionId, element, holdMs)
      if (x === undefined || y === undefined || screenshotWidth === undefined || screenshotHeight === undefined) {
        return err('tap needs an element, or x, y, screenshotWidth and screenshotHeight')
      }
      // While capturing, ask the device whether the element the last tree puts under the point is what the touch will
      // land on, before it lands and the screen changes (#1485): the frames alone named a tap on an iOS picker after the
      // tab button beneath it. An answer that fails or is late is no answer, and the frames decide, as before reach and
      // as the dashboard's capture; the tap goes either way.
      const capturing = recording(sessionId)
      const asked = capturing?.reachQuestion(capturing.appPoint(x / screenshotWidth, y / screenshotHeight))
      const reach = asked
        ? await client.reach(sessionId, [reachTargetOf(asked.element)], AbortSignal.timeout(pointReachMs))
          .then(([result]) => (result ? { tree: asked.tree, result } : undefined), () => undefined)
        : undefined
      // After the reach, so the tree it was asked of is the latest read at or before this tap: the one it is matched against.
      const at = Date.now()
      const touch = (rec: AgentCaptureRecorder) => ({ kind: 'tap' as const, at, point: rec.appPoint(x / screenshotWidth, y / screenshotHeight),
        ...(holdMs !== undefined ? { holdMs } : {}), ...(reach ? { reach } : {}) })
      try {
        const rec = recording(sessionId)
        rec?.take()
        if (holdMs !== undefined) await client.longPress(sessionId, x / screenshotWidth, y / screenshotHeight, holdMs)
        else await client.tap(sessionId, x / screenshotWidth, y / screenshotHeight)
        rec?.add(touch(rec), rec.take())
        return ok(JSON.stringify({ tapped: true, x, y, ...(holdMs !== undefined ? { holdMs } : {}) }))
      } catch (e) {
        // Its touch-end left, so it may have landed: kept, as the device may show it (`could not confirm`).
        const rec = recording(sessionId)
        const ends = rec?.take() ?? []
        if (rec && ends.length) rec.addUnconfirmed(touch(rec), ends)
        return err(`tap failed: ${(e as Error).message}`)
      }
    },
  )

  /**
   * A tap on an element (#1147), as `run_flow`'s `tapOn` makes it, on the same engine and driver: it waits for the
   * element, taps where the device reaches it, fails naming what covers it, and says when the device could not judge.
   * The frame centre the agent would have computed is what a tab bar or a scrim covers.
   */
  async function tapElement(sessionId: string, element: { text?: string; id?: string; label?: string; role?: string; index?: number }, holdMs: number | undefined): Promise<ToolResult> {
    const { text, ...keys } = element
    // `text` is a flow's bare string — what Manual's capture writes first (`selectorFor`), so a capture that tapped by it
    // keeps its name and Verify's second replay runs the flow as it is (#1431). A flow writes it as a bare string or
    // `{ text, timeout }`, which holds nothing else.
    if (text !== undefined && Object.values(keys).some((v) => v !== undefined)) {
      return err('tap: element.text stands alone, as a flow writes it; use id or label with role or index instead')
    }
    const selector = text !== undefined ? text : { ...keys, timeout: ELEMENT_WAIT_S }
    const step = holdMs === undefined ? { tapOn: selector } : { longPressOn: { on: selector, durationMs: holdMs } }
    try {
      // JSON is YAML, and the parser `run_flow` uses is what says an element names nothing.
      const flow = parseFlow(JSON.stringify({ steps: [step] }), 'tap')
      // The tool's wait is put on the parsed selector, as `timeout` would, so the selector recorded below is the bare text.
      const first = flow.steps[0]
      if (text !== undefined && first && (first.type === 'tapOn' || first.type === 'longPressOn')) first.selector.timeoutMs = ELEMENT_WAIT_S * 1000
      const rec = recording(sessionId)
      const touch: Parameters<typeof recordingDriver>[2] = {}
      const leaves = client.leaveCount(sessionId)
      const result = await runFlow(flow, rec ? recordingDriver(makeFlowDriver(client, sessionId), rec, touch) : makeFlowDriver(client, sessionId), carried(sessionId))
      if (result.lastAction) client.noteRun(sessionId, result.lastAction, leaves)
      const done = result.steps[0]
      // The element as the agent named it, without the wait this tool added: the flow's own step waits as any does.
      const said = flow.steps[0]
      if (rec && touch.last && touch.ends?.length && said && (said.type === 'tapOn' || said.type === 'longPressOn')) {
        const { timeoutMs: _wait, ...selector } = said.selector
        // A touch that left but was not confirmed may have landed, as a point tap's (below).
        if (done?.status === 'passed') rec.add({ ...touch.last, selector }, touch.ends)
        else rec.addUnconfirmed({ ...touch.last, selector }, touch.ends)
      }
      if (!done || done.status !== 'passed') {
        // What `run_flow` reports of the same failure: whose it was, and the screen it failed on.
        let screenshotPath: string | undefined
        if (result.failureScreenshot) {
          screenshotPath = path.join(os.tmpdir(), `tapflow-tap-failure-${Date.now()}.png`)
          fs.writeFileSync(screenshotPath, result.failureScreenshot)
        }
        return err(JSON.stringify({
          tapped: false, element: done?.name, message: done?.message ?? 'not tapped',
          ...(result.failureKind ? { failureKind: result.failureKind } : {}),
          ...(done?.suggestions ? { suggestions: done.suggestions } : {}),
          ...(done?.load ? { load: done.load } : {}),
          ...(screenshotPath ? { failureScreenshotPath: screenshotPath } : {}),
        }, null, 2))
      }
      return ok(JSON.stringify({ tapped: true, element: done.name, reach: done.reach, ...(done.reachNote ? { reachNote: done.reachNote } : {}), ...(holdMs !== undefined ? { holdMs } : {}) }))
    } catch (e) {
      return err(`tap failed: ${(e as Error).message}`)
    }
  }

  register(
    'swipe',
    {
      description: 'Swipe from one pixel coordinate to another. Use the width and height from the screenshot tool response.',
      inputSchema: {
        sessionId: z.string(),
        startX: z.number().describe('Start X pixel coordinate (from screenshot)'),
        startY: z.number().describe('Start Y pixel coordinate (from screenshot, 0 = top)'),
        endX: z.number().describe('End X pixel coordinate (from screenshot)'),
        endY: z.number().describe('End Y pixel coordinate (from screenshot)'),
        screenshotWidth: z.number().int().describe('Screenshot width in pixels (from screenshot tool)'),
        screenshotHeight: z.number().int().describe('Screenshot height in pixels (from screenshot tool)'),
        durationMs: z.number().optional().describe('Swipe duration in milliseconds (default: 300)'),
      },
    },
    async ({ sessionId, startX, startY, endX, endY, screenshotWidth, screenshotHeight, durationMs }) => {
      const at = Date.now()
      try {
        const rec = recording(sessionId)
        rec?.take()
        await client.swipe(
          sessionId,
          startX / screenshotWidth,
          startY / screenshotHeight,
          endX / screenshotWidth,
          endY / screenshotHeight,
          durationMs,
        )
        rec?.add({
          kind: 'swipe', at, durationMs: durationMs ?? 300,
          from: rec.appPoint(startX / screenshotWidth, startY / screenshotHeight), to: rec.appPoint(endX / screenshotWidth, endY / screenshotHeight),
        }, rec.take())
        return ok(JSON.stringify({ swiped: true, from: { x: startX, y: startY }, to: { x: endX, y: endY } }))
      } catch (e) {
        const rec = recording(sessionId)
        const ends = rec?.take() ?? []
        if (rec && ends.length) {
          rec.addUnconfirmed({
            kind: 'swipe', at, durationMs: durationMs ?? 300,
            from: rec.appPoint(startX / screenshotWidth, startY / screenshotHeight), to: rec.appPoint(endX / screenshotWidth, endY / screenshotHeight),
          }, ends)
        }
        return err(`swipe failed: ${(e as Error).message}`)
      }
    },
  )

  register(
    'type_text',
    {
      description:
        'Type text into the currently focused input field (tap the field first). ' +
        'Any text; on Android, text other than ASCII needs a focused field.',
      inputSchema: {
        sessionId: z.string(),
        text: z.string().describe('Text to type into the focused field'),
      },
    },
    async ({ sessionId, text }) => {
      try {
        const rec = recording(sessionId)
        if (rec) {
          // The field typed into, read just before: only one read as not secure has its text written into a flow, so a
          // read that fails or finds nothing focused leaves it a secret (R-C). Never `ui:field:request`, whose answer
          // carries the field's value through the relay.
          let field: { secure?: boolean; identifier?: string } | null | undefined
          try {
            const read = await client.queryUITreeWithTurn(sessionId)
            rec.tree(read.elements, { interfaceTurn: read.interfaceTurn, ...(read.aspect !== undefined ? { aspect: read.aspect } : {}) })
            const focused = read.elements.filter((e) => e.focused === true)
            field = focused.length === 1 ? { ...(focused[0]!.secure !== undefined ? { secure: focused[0]!.secure } : {}), ...(focused[0]!.identifier ? { identifier: focused[0]!.identifier } : {}) } : null
          } catch { field = undefined }
          const at = Date.now()
          // Kept when the ack fails too: the text may have reached the field, and a secret not kept is one a later
          // name holding it would write (CodeRabbit, #1248).
          // One the agent could not confirm is counted among the capture's unconfirmed inputs (#1398): it may land late, or not at all.
          const typed = { kind: 'type' as const, at, text, ...(field !== undefined ? { field } : {}) }
          try {
            await client.typeText(sessionId, text)
          } catch (e) {
            if (e instanceof Error && e.message.startsWith(UNCONFIRMED_INPUT_PREFIX)) rec.addUnconfirmed(typed, [])
            else rec.add(typed)
            throw e
          }
          rec.add(typed)
          // Not echoed: what is typed while capturing may be a password, and a result stays in the model's context. The
          // field it went into is, so typing can be checked without the value: its id, `(no id)` for a focused field with
          // none, `null` when the read found no focused field, and nothing when the read failed.
          const into = field === undefined ? {} : { into: field === null ? null : field.identifier ?? '(no id)', ...(field?.secure !== undefined ? { secure: field.secure } : {}) }
          return ok(JSON.stringify({ typed: true, length: [...text].length, ...into }))
        }
        await client.typeText(sessionId, text)
        // A capture in its own Verify records nothing, and still echoes nothing (CodeRabbit, #1248).
        return ok(JSON.stringify(captured(sessionId) ? { typed: true, length: [...text].length } : { typed: true, text }))
      } catch (e) {
        return err(`type_text failed: ${(e as Error).message}`)
      }
    },
  )

  register(
    'press_key',
    {
      description:
        'Press a keyboard key by its KeyboardEvent.code name: "Enter", "Backspace", "Escape", "Tab", ' +
        '"ArrowUp"/"ArrowDown"/"ArrowLeft"/"ArrowRight", letters as "KeyA".."KeyZ", digits as "Digit0".."Digit9". ' +
        '"Return" is accepted as an alias for "Enter". Use type_text for entering text.',
      inputSchema: {
        sessionId: z.string(),
        key: z.string().describe('KeyboardEvent.code name (e.g. "Enter", "Backspace", "Escape")'),
      },
    },
    async ({ sessionId, key }) => {
      if (captured(sessionId) && !CAPTURE_KEYS.has(key)) return err(`press_key refused ${JSON.stringify(key)}: ${CAPTURE_KEY_REFUSAL}`)
      try {
        const at = Date.now()
        await client.pressKey(sessionId, key)
        recording(sessionId)?.add({ kind: 'key', at, code: key === 'Return' ? 'Enter' : key })
        return ok(JSON.stringify({ pressed: true, key }))
      } catch (e) {
        return err(`press_key failed: ${(e as Error).message}`)
      }
    },
  )

  register(
    'press_button',
    {
      description:
        'Press a hardware button by a cross-platform name: "home", "lock", "volume_up", "volume_down" work on both ' +
        'platforms. Android also has "back" and "recent_apps" (no-ops on iOS). Other names map to a device button ' +
        'only if that device exposes one.',
      inputSchema: {
        sessionId: z.string(),
        button: z.string().describe('Button name (e.g. "home", "lock", "back")'),
      },
    },
    async ({ sessionId, button }) => {
      try {
        const at = Date.now()
        await client.pressButton(sessionId, button)
        recording(sessionId)?.add({ kind: 'button', at, name: button })
        return ok(JSON.stringify({ pressed: true, button }))
      } catch (e) {
        return err(`press_button failed: ${(e as Error).message}`)
      }
    },
  )

  register(
    'set_network',
    {
      description: 'Take the device offline (offline: true) or back online. It stays until you change it, a reset or boot, or disconnect_device. ' +
        'To cut a request off midway, use one run_flow.',
      inputSchema: { sessionId: z.string(), offline: z.boolean() },
    },
    async ({ sessionId, offline }) => {
      // Under a Verify or a capture's reset it would change what that replays on.
      if (verifyingOn === sessionId) return err(`set_network: a capture is being verified on ${sessionId} — wait for capture_flow to answer`)
      if (resettingOn === sessionId) return err(`set_network: ${sessionId} is being reset for a capture — wait for that connect_device to answer`)
      const at = Date.now()
      const was = client.isOffline(sessionId)
      try {
        const { done, why } = await switchTo(sessionId, offline ? 'offline' : 'online')
        if (!done) {
          // Half offline is no state to test in: the device cut off while the app is told it is online.
          const back = offline && !was && await switchTo(sessionId, 'online').then((r) => r.done, () => false)
          return err(`set_network failed: ${why}${back ? '. The device is online' : client.isOffline(sessionId) ? '. The device may be offline' : ''}`)
        }
        // This is somebody's choice from here on, whatever a flow left behind.
        stranded.delete(sessionId)
        if (offline) heldOffline.add(sessionId)
        else {
          heldOffline.delete(sessionId)
          client.forgetFoundOffline(sessionId)
        }
        recording(sessionId)?.add({ kind: 'network', at, offline })
        return ok(JSON.stringify({ offline, ...(why ? { note: `The device is offline, but ${why}. Launch the app with launch_app.` } : {}) }))
      } catch (e) {
        return err(`set_network failed: ${(e as Error).message}${client.tookItOffline(sessionId) || client.isOffline(sessionId) ? '. The device may be offline' : ''}`)
      }
    },
  )

  register(
    'install_app',
    {
      description: 'Install an app on the device. Requires connect_device first. Waits up to 2 minutes.',
      inputSchema: {
        sessionId: z.string(),
        buildId: z.number().int().describe('Build ID from the tapflow relay builds API'),
      },
    },
    async ({ sessionId, buildId }) => {
      try {
        await client.installApp(sessionId, buildId)
        return ok(JSON.stringify({ installed: true, buildId }))
      } catch (e) {
        return err(`install_app failed: ${(e as Error).message}`)
      }
    },
  )

  register(
    'launch_app',
    {
      description: 'Launch an installed app on the device. Requires connect_device first. Waits up to 30 seconds for the launch, then up to 20 ' +
        'for the app\'s screen to be read and hold still, and returns either way. That screen can be a splash: before a ' +
        'tap or swipe by coordinates, call query_ui_tree or screenshot until the screen you expect is there.',
      inputSchema: {
        sessionId: z.string(),
        buildId: z.number().int().describe('Build ID from the tapflow relay builds API'),
        arguments: z.record(z.string(), z.union([z.string(), z.number().int(), z.boolean(), z.array(z.string())])).optional()
          .describe('Restarts a running app with these. iOS: -key value. Android: intent extras. env: iOS only'),
        env: z.record(z.string(), z.string()).optional(),
      },
    },
    async ({ sessionId, buildId, arguments: args, env }) => {
      // The same check the relay and the agents apply, answered before anything is sent.
      const problem = launchOptionsProblem({ arguments: args, env })
      if (problem) return err(`launch_app failed: ${problem}`)
      try {
        // `applied` names what reached the app, the relay's per-app defaults included.
        const at = Date.now()
        const applied = await client.launchApp(sessionId, buildId, compactLaunchOptions({ arguments: args, env }))
        const rec = recording(sessionId)
        if (rec) {
          rec.add({ kind: 'launch', at })
          rec.buildId = buildId
          if (args !== undefined || env !== undefined) rec.launchOptions = true
        }
        // The launch answers before the screen can be read (iOS 27: ~8 s later), so a tap right after it failed. Waited
        // here as run_flow's launchApp waits, and never failed on: a screen still unread answers as before, and the
        // description tells the agent to read before touching. Not in `makeFlowDriver`, whose engine waits already.
        if (launchScreenWaitMs > 0) {
          await waitForStableScreen((signal) => client.queryUITree(sessionId, signal).then((elements) => ({ elements })), { timeoutMs: launchScreenWaitMs })
            .catch(() => undefined)
        }
        // An app started offline has to take the switch too, or it is told it is online: asked again, as a flow asks.
        const network = (client.tookItOffline(sessionId) || heldOffline.has(sessionId)) && client.isOffline(sessionId)
          ? await switchTo(sessionId, 'offline').catch((e: unknown) => ({ done: false, why: (e as Error).message })) : undefined
        return ok(JSON.stringify({ launched: true, buildId, ...(applied ? { applied } : {}), ...(network?.why ? { network: { note: `The app may not be offline: ${network.why}` } } : {}) }))
      } catch (e) {
        return err(`launch_app failed: ${(e as Error).message}`)
      }
    },
  )
}
