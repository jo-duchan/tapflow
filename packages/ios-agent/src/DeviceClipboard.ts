import { randomUUID } from 'crypto'
import {
  PlatformError,
  MAX_CLIPBOARD_BYTES, clipboardByteLength,
  CLIPBOARD_SENTINEL_PREFIX as SENTINEL_PREFIX, isClipboardSentinel as isSentinel,
  CLIPBOARD_COPY_DEADLINE_MS, CLIPBOARD_WRITE_DEADLINE_MS, CLIPBOARD_RESTORE_DEADLINE_MS, CLIPBOARD_POLL_MS,
  createKeyedSerialQueue,
} from '@tapflowio/agent-core'
import type { ClipboardRead, ClipboardReply, ClipboardReplyBody, ClipboardWrite } from '@tapflowio/protocol'
import type { InputChannel } from './InputChannel.js'
import { KEY_CODE_MAP, MODIFIER_BITS } from './KeyCodeMap.js'
import { ClipboardTooLargeError, type SimctlWrapper } from './SimctlWrapper.js'

/** What a clipboard request reads and changes of the session's device. */
export interface ClipboardDevice {
  readonly deviceId: string
  readonly touchHelper: Pick<InputChannel, 'sendKey'> | null
  softKeyboardVisible: boolean
}

export interface DeviceClipboardDeps<D extends ClipboardDevice> {
  simctl: Pick<SimctlWrapper, 'getPasteboard' | 'setPasteboard' | 'hideSoftwareKeyboard'>
  send(reply: ClipboardReply): void
  /** Start the device's input channel when it has none. It may still have none after. */
  ensureInput(device: D): void
}

export interface DeviceClipboardTiming {
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/**
 * The clipboard requests for a simulator: reading its pasteboard, after pressing copy or cut when asked, and writing it,
 * pressing paste when asked. The chord is pressed by the agent, not by the viewer: the browser cannot know when the key
 * lands (a visible software keyboard is hidden first), and reading too early returns the PREVIOUS clipboard, a stale value
 * the user would never notice.
 *
 * **It holds only the order of the work on each device, and keeps it for as long as the agent runs.** A relay reconnect
 * rebuilds the sessions while an operation already started goes on, so the next one has to queue behind it.
 */
export class DeviceClipboard<D extends ClipboardDevice> {
  /**
   * Runs one operation at a time per device, for typing and a run reset too, which write the pasteboard as well.
   * Clipboard work parks a sentinel on the device while it waits, so two operations on the same
   * device must not interleave — each would read the other's marker instead of the real
   * clipboard. Keyed by device, not session: several sessions (and MCP) can address one device.
   */
  readonly exclusive = createKeyedSerialQueue()
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly deps: DeviceClipboardDeps<D>, timing: DeviceClipboardTiming = {}) {
    this.now = timing.now ?? (() => Date.now())
    this.sleep = timing.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  }

  read(device: D | undefined, request: ClipboardRead): void {
    const { sessionId, requestId } = request
    if (!device) {
      this.deps.send({
        type: 'clipboard:error', sessionId, requestId, message: 'No booted device',
      })
      return
    }
    const { press } = (request.payload ?? {}) as { press?: 'copy' | 'cut' }
    // Answering is separate from cleaning up. The restore below runs in a `finally`, which
    // executes AFTER this — so the viewer hears back as soon as the outcome is known and
    // does not wait out the restore window. The queue is still held until the restore
    // finishes, which is what actually matters: the next operation must not see a sentinel.
    const respond = (body: ClipboardReplyBody) =>
      this.deps.send({ sessionId, requestId, ...body })
    const read = async (): Promise<void> => {
      if (!press) {
        respond({ type: 'clipboard:data', payload: { text: await this.deps.simctl.getPasteboard(device.deviceId) } })
        return
      }

      this.deps.ensureInput(device)
      if (!device.touchHelper) throw new PlatformError('Cannot press copy — no input channel to the device')
      if (device.softKeyboardVisible) {
        device.softKeyboardVisible = false
        await this.deps.simctl.hideSoftwareKeyboard(device.deviceId).catch(() => {})
      }
      const pressChord = () =>
        device.touchHelper?.sendKey(KEY_CODE_MAP[press === 'cut' ? 'KeyX' : 'KeyC'], MODIFIER_BITS['MetaLeft'])

      // Overwrite the pasteboard with a value only we could have written, then press the
      // chord and wait for it to change. Without this there is no way to tell "the app
      // copied" from "the app has not copied yet" — a fixed delay guesses, and guessing
      // wrong hands the PREVIOUS clipboard to the user with no error. The sentinel also
      // covers re-copying the identical text, where a plain value-change watch never fires.
      // Read the original first. If we cannot (a hung simctl, or a pasteboard past
      // maxBuffer), do NOT continue: parking a sentinel we are unable to undo would
      // destroy whatever the user had on the device clipboard. Press the plain chord right
      // here — inside the per-device queue, so no concurrent operation can park a sentinel
      // or restore over the copy (#421) — and report the read failure.
      let raw: string
      try {
        raw = await this.deps.simctl.getPasteboard(device.deviceId)
      } catch (e: unknown) {
        pressChord()
        throw e
      }
      // Never restore someone else's marker as if it were the user's text.
      const before = isSentinel(raw) ? '' : raw
      const sentinel = `${SENTINEL_PREFIX}${randomUUID()}`
      let copied: string | null = null
      try {
        // Inside the try: if this rejects *after* the device applied it, the restore below
        // still runs. Outside, a leaked sentinel would sit on the device permanently.
        await this.deps.simctl.setPasteboard(device.deviceId, sentinel)
        // `pbcopy` exiting means the write was accepted, not that the pasteboard shows it
        // yet. Pressing before it does lets the first poll read the PRE-sentinel value,
        // decide it is not a sentinel, and return it as "what the app copied" — the exact
        // staleness this whole mechanism exists to prevent. Mirrors the Android read path.
        const applied = this.now() + CLIPBOARD_WRITE_DEADLINE_MS
        while ((await this.deps.simctl.getPasteboard(device.deviceId)) !== sentinel) {
          if (this.now() >= applied) throw new PlatformError('The device clipboard did not respond')
          await this.sleep(CLIPBOARD_POLL_MS)
        }
        pressChord()
        const deadline = this.now() + CLIPBOARD_COPY_DEADLINE_MS
        do {
          let now: string
          try {
            now = await this.deps.simctl.getPasteboard(device.deviceId)
          } catch (e) {
            // ONLY the size ceiling means the app copied — we just cannot carry it — so the
            // restore below must be skipped or it would overwrite the very text the user
            // copied. Every other failure here (a hung or timed-out pbpaste) says nothing
            // about the device, and skipping the restore for those left the sentinel parked
            // for good: the user's clipboard destroyed, and a zero-width marker pasted into
            // the app under test. Android reaches the same two states, by assigning `copied`
            // before it throws for the over-sized case and not otherwise.
            if (e instanceof ClipboardTooLargeError) copied = ''
            throw e
          }
          // A sentinel is never a copy result — ours means "not yet", any other means a
          // concurrent operation slipped in and its marker must not be handed to the user.
          if (!isSentinel(now)) {
            copied = now
            respond({ type: 'clipboard:data', payload: { text: now } })
            return
          }
          await this.sleep(CLIPBOARD_POLL_MS)
        } while (this.now() < deadline)
        throw new PlatformError('The device did not copy anything — is something selected?')
      } catch (e: unknown) {
        // Reply here rather than letting this propagate: a rejection would surface only
        // after `finally` had finished restoring, putting that window inside the round trip.
        respond({
          type: 'clipboard:error', message: e instanceof Error ? e.message : String(e),
        })
      } finally {
        // Only restore when the copy never happened; otherwise this would overwrite the
        // value we just captured. A leaked sentinel would be worse than the original bug.
        // Wait for the restore to be visible, not merely accepted: releasing the queue early
        // lets the next operation read the sentinel as "the original", which then becomes ''
        // and wipes the user's device clipboard. Mirrors the Android read path.
        if (copied === null) {
          await this.deps.simctl.setPasteboard(device.deviceId, before).catch(() => {})
          const restored = this.now() + CLIPBOARD_RESTORE_DEADLINE_MS
          while ((await this.deps.simctl.getPasteboard(device.deviceId).catch(() => before)) !== before) {
            if (this.now() >= restored) break   // best effort; the error is already going out
            await this.sleep(CLIPBOARD_POLL_MS)
          }
        }
      }
    }
    // `read` answers for itself once the sentinel is in play. This catches only what can
    // throw BEFORE that — the press-less branch, a missing input channel, and the failed
    // read of the original (which already pressed the fallback chord inside the queue).
    this.exclusive(device.deviceId, read).catch((e: unknown) => {
      respond({
        type: 'clipboard:error', message: e instanceof Error ? e.message : String(e),
      })
    })
  }

  write(device: D | undefined, request: ClipboardWrite): void {
    const { sessionId, requestId } = request
    if (!device) {
      this.deps.send({
        type: 'clipboard:error', sessionId, requestId, message: 'No booted device',
      })
      return
    }
    const { text, pasteAfter } = (request.payload ?? {}) as { text?: string; pasteAfter?: boolean }
    if (clipboardByteLength(text ?? '') > MAX_CLIPBOARD_BYTES) {
      this.deps.send({
        type: 'clipboard:error', sessionId, requestId,
        message: `Clipboard is too large (max ${Math.floor(MAX_CLIPBOARD_BYTES / 1024)} KB)`,
      })
      return
    }
    const write = async (): Promise<void> => {
      const wanted = text ?? ''
      await this.deps.simctl.setPasteboard(device.deviceId, wanted)
      if (!pasteAfter) return
      this.deps.ensureInput(device)
      if (!device.touchHelper) throw new PlatformError('Cannot press paste — no input channel to the device')
      // Confirm the pasteboard really holds it before pressing paste; otherwise the device
      // could paste whatever was there before. (On Android the same call is documented as
      // asynchronous, so this is not iOS paranoia — it is the same failure on both sides.)
      const deadline = this.now() + CLIPBOARD_WRITE_DEADLINE_MS
      while ((await this.deps.simctl.getPasteboard(device.deviceId).catch(() => null)) !== wanted) {
        if (this.now() >= deadline) throw new PlatformError('The device clipboard did not accept the text')
        await this.sleep(CLIPBOARD_POLL_MS)
      }
      // Same guard as input:key — skipping it desyncs the hardware keyboard context.
      if (device.softKeyboardVisible) {
        device.softKeyboardVisible = false
        await this.deps.simctl.hideSoftwareKeyboard(device.deviceId).catch(() => {})
      }
      // Same reason as input:type: the deadline above proves the pasteboard took the text,
      // not that the chord reached the device, so a dead channel here would answer
      // clipboard:write-done having pasted nothing.
      if (!device.touchHelper?.sendKey(KEY_CODE_MAP['KeyV'], MODIFIER_BITS['MetaLeft'])) {
        throw new PlatformError('Cannot press paste — no input channel to the device')
      }
    }
    // Ack only once the write (and the paste, when asked for) actually landed.
    this.exclusive(device.deviceId, write)
      .then(() => this.deps.send({ type: 'clipboard:write-done', sessionId, requestId }))
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e)
        this.deps.send({
          type: 'clipboard:error', sessionId, requestId, message,
        })
      })
  }
}
