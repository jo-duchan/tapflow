import { randomUUID } from 'crypto'
import {
  PlatformError,
  MAX_CLIPBOARD_BYTES, clipboardByteLength,
  CLIPBOARD_SENTINEL_PREFIX as SENTINEL_PREFIX, isClipboardSentinel as isSentinel,
  CLIPBOARD_COPY_DEADLINE_MS, CLIPBOARD_WRITE_DEADLINE_MS, CLIPBOARD_RESTORE_DEADLINE_MS, CLIPBOARD_POLL_MS,
  createKeyedSerialQueue,
} from '@tapflowio/agent-core'
import type { ClipboardErrorPayload, ClipboardRead, ClipboardReply, ClipboardReplyBody, ClipboardWrite } from '@tapflowio/protocol'
import type { AdbWrapper } from './AdbWrapper.js'
import { bounded } from './bounded.js'
import type { EmulatorGrpcClient } from './emulator/EmulatorGrpcClient.js'

/** A key press inside the per-device queue, where one stuck call would hold every later copy and paste. */
const ADB_KEYEVENT_TIMEOUT_MS = 5_000

const UNSUPPORTED = 'Clipboard needs the emulator gRPC backend — this device pastes on-device only'

/** The emulator's clipboard. Each request keeps the one it started with, to the end of its restore. */
type ClipboardChannel = Pick<EmulatorGrpcClient, 'getClipboard' | 'setClipboard'>

/** A session, for its device's clipboard. */
export interface ClipboardSession {
  deviceId: string
  backend: { readonly grpcClient: ClipboardChannel | null }
}

export interface DeviceClipboardDeps {
  adb: Pick<AdbWrapper, 'getSerial' | 'sendKeyEvent'>
  send(reply: ClipboardReply): void
}

export interface DeviceClipboardTiming {
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/**
 * The clipboard requests for an emulator: reading its clipboard, after pressing copy or cut when asked, writing it,
 * pressing paste when asked, and emptying it for a run. Emulator-only: it rides the gRPC EmulatorController, since the
 * AVD images have no `adb shell cmd clipboard`. The chord is pressed by the agent, not by the viewer: the browser cannot
 * know when the key lands, and reading too early returns the PREVIOUS clipboard, a stale value the user would never
 * notice.
 *
 * **It holds only the order of the work on each device, and keeps it for as long as the agent runs.** A relay reconnect
 * rebuilds the sessions while an operation already started goes on, so the next one has to queue behind it.
 */
export class DeviceClipboard {
  /**
   * Clipboard work parks a sentinel on the device while it waits, so two operations on the same
   * device must not interleave — each would read the other's marker instead of the real
   * clipboard. Keyed by device, not session: several sessions (and MCP) can address one device.
   */
  private readonly exclusive = createKeyedSerialQueue()
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly deps: DeviceClipboardDeps, timing: DeviceClipboardTiming = {}) {
    this.now = timing.now ?? (() => Date.now())
    this.sleep = timing.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  }

  read(session: ClipboardSession | undefined, request: ClipboardRead): void {
    const serial = session && this.deps.adb.getSerial(session.deviceId)
    if (!serial) { this.fail(request, 'No booted device'); return }
    const { press } = (request.payload ?? {}) as { press?: 'copy' | 'cut' }
    const pressKey = (kind: 'copy' | 'cut') =>
      bounded(
        this.deps.adb.sendKeyEvent(serial, kind === 'cut' ? 'KEYCODE_CUT' : 'KEYCODE_COPY'),
        ADB_KEYEVENT_TIMEOUT_MS, 'copy keyevent',
      )
    const client = session.backend.grpcClient
    if (!client) {
      // `unsupported` means this backend has no clipboard channel at all. For a read that
      // asked to press copy/cut, press it right here inside the per-device queue so the
      // shortcut still works on-device without the viewer sending an unqueued `input:key`
      // (#421).
      if (press) {
        void this.exclusive(session.deviceId, async () => {
          await pressKey(press).catch(() => {})
          this.fail(request, UNSUPPORTED, true)
        })
        return
      }
      this.fail(request, UNSUPPORTED, true)
      return
    }
    // The ceiling applies to whatever leaves the device, not just the sentinel path —
    // iOS gets this from getPasteboard's maxBuffer, so Android is the only side that
    // could put a multi-MB guest clipboard on the socket the video shares.
    const capped = (text: string): string => {
      if (clipboardByteLength(text) > MAX_CLIPBOARD_BYTES) {
        throw new PlatformError(`The device clipboard is too large to send (max ${Math.floor(MAX_CLIPBOARD_BYTES / 1024)} KB)`)
      }
      return text
    }
    // Answering is separate from cleaning up: the restore is a `finally`, which runs after
    // the `catch` that replies, so the viewer hears back as soon as the outcome is known.
    // The queue is still held until the restore lands — that is what stops the next
    // operation seeing a sentinel. Mirrors the iOS read path.
    const read = async (): Promise<void> => {
      if (!press) {
        this.reply(request, { type: 'clipboard:data', payload: { text: capped(await client.getClipboard()) } })
        return
      }
      // Overwrite with a value only we could have written, press the chord, then wait for
      // it to change. A fixed delay can only guess whether the app has copied yet, and
      // guessing wrong hands back the PREVIOUS clipboard with no error. The sentinel also
      // covers re-copying identical text, where a plain value-change watch never fires.
      // Read the original first. If we cannot, do NOT continue: parking a sentinel we are
      // unable to undo would destroy whatever the user had on the device clipboard. Press
      // the plain chord right here — inside the per-device queue, so no concurrent
      // operation can park a sentinel or restore over the copy (#421) — and report the
      // read failure.
      let raw: string
      try {
        raw = await client.getClipboard()
      } catch (e) {
        await pressKey(press).catch(() => {})
        throw e
      }
      const before = isSentinel(raw) ? '' : raw
      const sentinel = `${SENTINEL_PREFIX}${randomUUID()}`
      let copied: string | null = null
      try {
        // Inside the try: setClipboard only schedules the change, so a rejection can
        // still leave it applied — the restore below has to run either way.
        await client.setClipboard(sentinel)
        // ...and a resolved setClipboard means *scheduled*, not applied (see the proto).
        // Pressing before it lands would let the first poll read the pre-sentinel value
        // and return it as "what the app copied" — the exact staleness this guards.
        const applied = this.now() + CLIPBOARD_WRITE_DEADLINE_MS
        while ((await client.getClipboard()) !== sentinel) {
          if (this.now() >= applied) throw new PlatformError('The device clipboard did not respond')
          await this.sleep(CLIPBOARD_POLL_MS)
        }
        await pressKey(press)
        const deadline = this.now() + CLIPBOARD_COPY_DEADLINE_MS
        do {
          const now = await client.getClipboard()
          // A sentinel is never a copy result: ours means "not yet", another one means a
          // concurrent operation slipped in and must not be handed to the user.
          if (!isSentinel(now)) {
            copied = now
            this.reply(request, { type: 'clipboard:data', payload: { text: capped(now) } })
            return
          }
          await this.sleep(CLIPBOARD_POLL_MS)
        } while (this.now() < deadline)
        throw new PlatformError('The device did not copy anything — is something selected?')
      } catch (e) {
        // Reply here rather than letting this propagate: a rejection would surface only
        // after `finally` had restored, putting that window inside the round trip.
        this.fail(request, messageOf(e))
      } finally {
        // Restore only if nothing was copied; otherwise this would clobber the capture.
        // And wait for it to APPLY, not just schedule: releasing the queue early lets the
        // next operation read the sentinel as the original — which then becomes '' and
        // wipes the user's device clipboard.
        if (copied === null) {
          await client.setClipboard(before).catch(() => {})
          const restored = this.now() + CLIPBOARD_RESTORE_DEADLINE_MS
          while ((await client.getClipboard().catch(() => before)) !== before) {
            if (this.now() >= restored) break   // best effort; the error is already going out
            await this.sleep(CLIPBOARD_POLL_MS)
          }
        }
      }
    }
    // `read` answers for itself once the sentinel is in play; this catches what can throw
    // before that (press-less read, or the failed read of the original after its fallback press).
    this.exclusive(session.deviceId, read).catch((e: unknown) => this.fail(request, messageOf(e)))
  }

  write(session: ClipboardSession | undefined, request: ClipboardWrite): void {
    const serial = session && this.deps.adb.getSerial(session.deviceId)
    if (!serial) { this.fail(request, 'No booted device'); return }
    const client = session.backend.grpcClient
    // Nothing is pressed here, unlike a read: the viewer pastes on the device itself when it hears `unsupported`, so
    // headless callers (e.g. flow-runner) never paste stale device clipboard contents on error.
    if (!client) { this.fail(request, UNSUPPORTED, true); return }
    const { text, pasteAfter } = (request.payload ?? {}) as { text?: string; pasteAfter?: boolean }
    if (clipboardByteLength(text ?? '') > MAX_CLIPBOARD_BYTES) {
      this.fail(request, `Clipboard is too large (max ${Math.floor(MAX_CLIPBOARD_BYTES / 1024)} KB)`)
      return
    }
    const write = async (): Promise<void> => {
      const wanted = text ?? ''
      await client.setClipboard(wanted)
      if (!pasteAfter) return
      // setClipboard is explicitly asynchronous in the proto ("executed on the emulator's
      // main looper ... returns OK upon successful asynchronous scheduling"), so a resolved
      // promise means scheduled, not applied. Pasting now would paste the old clipboard.
      const deadline = this.now() + CLIPBOARD_WRITE_DEADLINE_MS
      while ((await client.getClipboard().catch(() => null)) !== wanted) {
        if (this.now() >= deadline) throw new PlatformError('The device clipboard did not accept the text')
        await this.sleep(CLIPBOARD_POLL_MS)
      }
      await bounded(this.deps.adb.sendKeyEvent(serial, 'KEYCODE_PASTE'),
        ADB_KEYEVENT_TIMEOUT_MS, 'paste keyevent')
    }
    // Ack only once the write (and the paste, when asked for) actually landed.
    this.exclusive(session.deviceId, write)
      .then(() => this.reply(request, { type: 'clipboard:write-done' }))
      .catch((e: unknown) => this.fail(request, messageOf(e)))
  }

  /**
   * Empty it for a run reset. Queued: a read in flight parks a sentinel on this clipboard. `ms` covers the wait for the
   * queue too, and a clear that reaches the front after that, or once `stopped`, does nothing: by then the run may have
   * put something of its own on the clipboard.
   */
  clearForRun(deviceId: string, client: ClipboardChannel, ms: number, stopped: () => boolean): Promise<void> {
    let abandoned = false
    const queued = this.exclusive(deviceId, async () => {
      if (abandoned || stopped()) throw new PlatformError('the clipboard was busy for the whole reset')
      await this.clear(client)
    })
    return bounded(queued, ms, 'clipboard clear').catch((e: unknown) => { abandoned = true; throw e })
  }

  /** Read back, because `setClipboard` resolves when the change is scheduled, not when it is applied, as in `write`. */
  private async clear(client: ClipboardChannel): Promise<void> {
    await client.setClipboard('')
    const applied = this.now() + CLIPBOARD_WRITE_DEADLINE_MS
    while ((await client.getClipboard().catch(() => null)) !== '') {
      if (this.now() >= applied) throw new PlatformError('the device clipboard did not take the clear')
      await this.sleep(CLIPBOARD_POLL_MS)
    }
  }

  private reply({ sessionId, requestId }: ClipboardRead | ClipboardWrite, body: ClipboardReplyBody): void {
    this.deps.send({ sessionId, requestId, ...body })
  }

  private fail(request: ClipboardRead | ClipboardWrite, message: string, unsupported = false): void {
    this.reply(request, { type: 'clipboard:error', message, payload: { unsupported } satisfies ClipboardErrorPayload })
  }
}

const messageOf = (e: unknown): string => e instanceof Error ? e.message : String(e)
