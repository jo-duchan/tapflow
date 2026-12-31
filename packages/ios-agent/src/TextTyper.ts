import {
  createLogger, PlatformError,
  isClipboardSentinel as isSentinel, CLIPBOARD_RESTORE_DEADLINE_MS, CLIPBOARD_POLL_MS,
} from '@tapflowio/agent-core'
import type { InputErrorReason, InputType, InputTypeDone, InputTypeError } from '@tapflowio/protocol'
import { fieldOf, type AppObserver, type ObserverRead } from './AppObserver.js'
import type { AppUnderTest } from './AppUnderTest.js'
import type { DeviceClipboard } from './DeviceClipboard.js'
import type { KeyboardDevice } from './InputChannel.js'
import { KEY_CODE_MAP, MODIFIER_BITS } from './KeyCodeMap.js'
import { pasteAndConfirm, PASTE_CONFIRM_MS, type PasteResult } from './pasteConfirm.js'
import type { SimctlWrapper } from './SimctlWrapper.js'

// The agent's own scope, not one of this module's: these lines are what a self-hoster already greps for.
const logger = createLogger('ios-agent')

/**
 * How long after the paste chord the pasteboard is put back (#1129). The chord is sent, not read: the app reads the
 * pasteboard when it handles it. Measured on iPhone 17 Pro iOS 26.4 (UIKit sample, 2026-11-08): a restore after 0,
 * 30 and 100 ms landed the typed text 20/20 each, idle and at a load average of 137 — the restore's own `simctl
 * pbcopy` takes ~145 ms, which is what protects it today. This is a margin that does not lean on simctl being slow.
 */
const PASTE_SETTLE_MS = 100
/** Both say "could not confirm", which the MCP server's instructions tell an AI agent to meet by reading before
 *  repeating. Neither carries the text: it can be a secret. */
const PASTE_NOT_LANDED = `could not confirm the text reached the field: it did not show it ${PASTE_CONFIRM_MS / 1000} s after the paste. It may still land, so read the field before typing again`
const PASTE_REFUSED = 'the focused field refuses pasted text, so nothing was typed: type it one key at a time'
const PASTE_UNANSWERED = `could not confirm the text reached the field: the app did not answer while the paste was watched. It may still land, so read the field before typing again`
/** A paste sent and not seen to land: answered with `reason: 'unconfirmed'`, which tells a client not to type it again
 *  another way (a capture replay's recorded keys) while the paste may still arrive. */
class PasteUnconfirmedError extends PlatformError {}
/** A paste into a field that refuses it: not sent, answered with `reason: 'field-refused'` (F8). */
class PasteRefusedError extends PlatformError {}
/** The app's own input rules refused the text (its delegate said no, and the field did not change): `input-rejected`. */
class InputRejectedError extends PlatformError {}

/**
 * How long an insert waits for the app (#1404). An app busy at the read (iOS 27's first focus kept the main thread 1-12
 * s, `pasteConfirm.ts`) is still asked when this agent booted its device, and applies it when free. The clients allow a
 * type 15 s: the read (1.5 s), the focus wait (1 s, one more read) and this must fit. Given up on, the request is taken
 * back, and nothing else is tried in the same type: a ⌘V after it would overrun them.
 */
const INSERT_ANSWER_MS = 8_000
/**
 * The key sent after an insert request is written (F20; `TFO_INSERT_MARKER` in app-observer.m): the observer applies
 * the request when it arrives and does not pass it on. Keys travel the HID channel in order and a file does not, so
 * without it a select-all sent just before was handled after the insert and selected what it typed (measured: `99`,
 * replace `1234`, then `5` gave `5`).
 */
const INSERT_MARKER_USAGE = 0x6f
/** How long a read that finds no focused field is asked again before typing: a tap's focus can trail its ack. */
const FOCUS_WAIT_MS = 1_000
const FOCUS_POLL_MS = 100
const INSERT_NOT_TAKEN = `could not type the text: the app did not take it within ${INSERT_ANSWER_MS / 1000} s, and nothing was typed. Read the field before typing again`
const INSERT_CLAIMED = `could not confirm the text reached the field: the app took it and did not answer within ${INSERT_ANSWER_MS / 1000} s. It may still land, so read the field before typing again`
const INSERT_NO_FOCUS = 'could not type the text: no text field has focus, so nothing was typed. Tap the field first'
const INSERT_UNCHANGED = 'could not confirm the text reached the field: the app took it and the field did not change. Read the field before typing again'
const INPUT_REJECTED = 'the app refused the text (its input rules said no), so nothing was typed'

export interface TextTyperDeps<D extends KeyboardDevice> {
  simctl: Pick<SimctlWrapper, 'getPasteboard' | 'setPasteboard' | 'hideSoftwareKeyboard'>
  /** Typing writes the pasteboard, so it takes its turn with the clipboard requests. */
  clipboard: Pick<DeviceClipboard<D>, 'exclusive'>
  app: Pick<AppUnderTest, 'current' | 'startPaste'>
  appObserver: Pick<AppObserver, 'startedIn' | 'insert'>
  /** The observer's read of the device's app. Not the observer's own: the agent notes an app that answered, and says
   *  `away` while one is being installed. */
  readApp(udid: string): Promise<ObserverRead>
  /** The pid this agent's launch of the app returned, on an armed device (`InAppReader.launchedPid`). Whether that process
   *  carries the observer is `startedIn`'s to say. */
  launchedPid(udid: string, bundleId: string): number | undefined
  send(reply: InputTypeDone | InputTypeError): void
  /** Start the device's input channel when it has none. It may still have none after. */
  ensureInput(device: D): void
}

export interface TextTyperTiming {
  now: () => number
  sleep: (ms: number) => Promise<void>
}

/**
 * Types text into the focused field of a simulator's app: from inside the app when its observer can (#1404), and through
 * the pasteboard and ⌘V when it cannot (#1129, #1398).
 *
 * **It keeps nothing between requests.** What one type learns for the next, that an app does not answer, is
 * `AppUnderTest`'s, and the order of the work on a device is `DeviceClipboard`'s.
 */
export class TextTyper<D extends KeyboardDevice> {
  constructor(private readonly deps: TextTyperDeps<D>, private readonly timing: TextTyperTiming) {}

  type(device: D | undefined, request: InputType): void {
    const { sessionId, requestId } = request
    if (device) this.deps.ensureInput(device)
    const { text, replace } = (request.payload ?? {}) as { text?: string; replace?: boolean }
    if (!device?.touchHelper) {
      this.deps.send({ type: 'input:type-error', sessionId, requestId, message: 'No booted device' })
      return
    }
    // simctl pbcopy → Cmd+V paste. Works for arbitrary Unicode (unlike a
    // per-character HID path, which is limited to keys on the layout) and
    // needs a focused text field, same as real typing. Cmd+V goes through
    // the same HID keyboard path as input:key, so hide the software
    // keyboard first when it's up — otherwise iOS desyncs the hardware
    // keyboard context and the chord is dropped (same guard as input:key).
    const doType = async (): Promise<void> => {
      if (!text) return
      // Typed from inside the app when its observer can (#1404); the pasteboard and ⌘V only when it cannot.
      const inserted = await this.typeByInsert(device, text, replace === true)
      if (inserted === 'typed') return
      // What the pasteboard held goes back once the paste has landed (#1129): the text can be a flow's secret,
      // and left there anyone who opens this simulator next could paste it. Unreadable, it is emptied instead.
      // A sentinel a `clipboard:read` gave up restoring is not something to put back.
      const raw = await this.deps.simctl.getPasteboard(device.deviceId).catch(() => '')
      const before = isSentinel(raw) ? '' : raw
      try {
        // Inside the try: the write can reject after the device took the text (a killed pbcopy), as
        // `clipboard:read` records for its sentinel, and the text must not stay then either.
        await this.deps.simctl.setPasteboard(device.deviceId, text)
        if (device.softKeyboardVisible) {
          device.softKeyboardVisible = false
          await this.deps.simctl.hideSoftwareKeyboard(device.deviceId).catch(() => {})
        }
        // Throwing routes into the input:type-error below. Without it a dropped chord still
        // answers input:type-done: the text sits on the device pasteboard, nothing was pasted
        // into the app, and the caller moves on. Unlike the copy path in clipboard:read there
        // is no pasteboard deadline here to fail loudly in its place.
        // The read the insert path made is the paste's first when the app did not answer: one wait, not two. Any
        // other read predates the pasteboard write, and the app may have come forward since (CodeRabbit).
        const outcome = await this.pasteChecked(device, text, inserted?.kind === 'silent' ? inserted : undefined)
        if (outcome === 'not-landed') throw new PasteUnconfirmedError(PASTE_NOT_LANDED)
        if (outcome === 'unanswered') throw new PasteUnconfirmedError(PASTE_UNANSWERED)
        if (outcome === 'refused') throw new PasteRefusedError(PASTE_REFUSED)
      } finally {
        await this.restorePasteboard(device.deviceId, before)
      }
    }
    // Ack on completion so a following input step (e.g. pressKey Enter) is
    // only sent after the paste has actually landed.
    // Shares the clipboard queue: this writes the pasteboard, so running it alongside a
    // clipboard:read would overwrite that read's sentinel and be returned as "copied".
    this.deps.clipboard.exclusive(device.deviceId, doType)
      .then(() => this.deps.send({ type: 'input:type-done', sessionId, requestId }))
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e)
        // A field that refuses paste is the app's behaviour, routine for a one-time-code field: no stack for it.
        if (e instanceof PasteRefusedError || e instanceof InputRejectedError) logger.info(`input:type: ${message}`)
        else logger.error('input:type (pbcopy+paste) failed:', e)
        this.deps.send({
          type: 'input:type-error', sessionId, requestId, message,
          ...(e instanceof PasteUnconfirmedError ? { reason: 'unconfirmed' satisfies InputErrorReason } : {}),
          ...(e instanceof PasteRefusedError ? { reason: 'field-refused' satisfies InputErrorReason } : {}),
          ...(e instanceof InputRejectedError ? { reason: 'input-rejected' satisfies InputErrorReason } : {}),
        })
      })
  }

  /**
   * Send ⌘V and say whether the text reached the field (#1398). With no app known, the chord is sent and the settle
   * time waited, as before: there is nothing to ask. Otherwise `pasteAndConfirm` waits for a busy app to answer, then
   * watches a readable field for the paste. The restore that follows is safe once the field changed — the app has read
   * the pasteboard. Where nothing could be checked (a secure field, an app not in front or not answering) the chord is
   * sent, not read: the app reads the pasteboard when it handles it, and restoring sooner pastes the old contents
   * instead. Measured against host load, not against an app whose main thread is stalled past the wait plus the
   * restore's own pbcopy: there it would paste `before`.
   */
  private async pasteChecked(device: KeyboardDevice, text: string, firstRead?: ObserverRead): Promise<PasteResult['outcome']> {
    const deviceId = device.deviceId
    const paste = (): void => {
      if (!device.touchHelper?.sendKey(KEY_CODE_MAP['KeyV'], MODIFIER_BITS['MetaLeft'])) {
        throw new PlatformError('Cannot paste the text — no input channel to the device')
      }
    }
    const bundle = this.deps.app.current(deviceId)
    if (!bundle) {
      paste()
      await this.timing.sleep(PASTE_SETTLE_MS)
      return 'unchecked'
    }
    const attempt = this.deps.app.startPaste(deviceId, bundle)
    const result = await pasteAndConfirm(
      {
        read: () => {
          const first = firstRead
          firstRead = undefined
          return first ? Promise.resolve(first) : this.deps.readApp(deviceId)
        },
        paste, ...this.timing,
      },
      { waitForApp: attempt.waitForApp, settleMs: PASTE_SETTLE_MS, text },
    )
    // Only an app that answered nothing, before the chord or after it: one that answered at any point is observed, and
    // not waiting for it next time would answer done unread if it is busy again. That includes an answer to another
    // read (a Capture field read) made while this paste ran, which found no marker yet to clear; a launch or install
    // meanwhile likewise started over, and is not undone by this older paste.
    if (result.outcome === 'unanswered' && result.gaveUpWaiting) attempt.gaveUp()
    return result.outcome
  }

  /**
   * Type through the app observer (#1404): `typed`, or, when the observer cannot (none named, an app not in front or
   * not answering, an observer injected before it could, a field it does not type into), the read for the ⌘V that then
   * types it in the same request to start from, if it can. Throws for an outcome the paste must not follow: an insert the app took or may still
   * take, or one it refused. Read first, so an app not in front costs one read, not the insert's wait.
   */
  private async typeByInsert(device: KeyboardDevice, text: string, replace: boolean): Promise<'typed' | ObserverRead | undefined> {
    const deviceId = device.deviceId
    const bundle = this.deps.app.current(deviceId)
    if (!bundle) return undefined
    let read = await this.deps.readApp(deviceId)
    // A field a tap just focused can take its focus a moment after the tap's ack: the UIKit sample's No menu field was
    // read as no focus at once and as itself 100 ms later (iOS 26.5). Inserted then, it would have gone to ⌘V.
    const until = this.timing.now() + FOCUS_WAIT_MS
    while (read.kind === 'answer' && fieldOf(read).reason === 'no-focus' && this.timing.now() < until) {
      await this.timing.sleep(FOCUS_POLL_MS)
      read = await this.deps.readApp(deviceId)
    }
    // Still no field after the wait: nothing would take the text — the marker key itself is not delivered with no first
    // responder (iOS 27.0, a tap that missed its field), and the insert would wait its whole window first. The paste
    // answered done here, with nothing typed.
    if (read.kind === 'answer' && fieldOf(read).reason === 'no-focus') throw new PasteUnconfirmedError(INSERT_NO_FOCUS)
    // An app that did not answer is asked anyway when this agent launched it and its process started with the observer,
    // so its observer types (#1398's busy first focus); it applies the request when its main thread is free. Otherwise
    // its read goes to the paste, which would only wait for it again. Neither an answer nor `away` does: each was read
    // before the pasteboard was written, and the paste needs one read after (F8's refusal check; an app that came
    // forward meanwhile — CodeRabbit).
    if (read.kind === 'away') return read
    if (read.kind === 'silent') {
      const pid = this.deps.launchedPid(deviceId, bundle)
      const started = pid !== undefined && await this.deps.appObserver.startedIn(deviceId, bundle, pid).catch(() => false)
      if (!started) return read
    }
    if (read.kind === 'answer' && !read.insert) return undefined
    // As the paste does: a key sent while the soft keyboard is up can be dropped, and the marker is a key.
    if (device.softKeyboardVisible) {
      device.softKeyboardVisible = false
      await this.deps.simctl.hideSoftwareKeyboard(deviceId).catch(() => {})
    }
    const outcome = await this.deps.appObserver.insert(deviceId, bundle, text, replace, INSERT_ANSWER_MS,
      () => device.touchHelper?.sendKey(INSERT_MARKER_USAGE, 0) ?? false)
    // Nothing was written, or no marker could follow it: nothing reached the app, and the paste is tried at once.
    if (outcome.kind === 'not-sent') return undefined
    if (outcome.kind === 'not-taken') throw new PasteUnconfirmedError(INSERT_NOT_TAKEN)
    if (outcome.kind === 'claimed') throw new PasteUnconfirmedError(INSERT_CLAIMED)
    // Read again for the paste: the field the insert looked at was read before it.
    if (outcome.result === 'unsupported') return undefined
    if (outcome.result === 'refused') throw new InputRejectedError(INPUT_REJECTED)
    if (outcome.landed === 'unchanged' || outcome.landed === undefined) throw new PasteUnconfirmedError(INSERT_UNCHANGED)
    return 'typed'
  }

  /** Put `before` back on the pasteboard and wait until it reads back, as `clipboard:read`'s restore does: a queue
   *  released early lets the next clipboard operation read what was typed. Best effort — the text already landed — and
   *  logged without either value. Each read can take simctl's 5 s timeout, so a wedged CoreSimulator can hold the
   *  ack past a client's wait; accepted, since giving up the restore before the ack would leave the text behind. */
  private async restorePasteboard(deviceId: string, before: string): Promise<void> {
    try {
      await this.deps.simctl.setPasteboard(deviceId, before)
      const deadline = this.timing.now() + CLIPBOARD_RESTORE_DEADLINE_MS
      // A read that fails confirms nothing: the typed text may still be there, and the next clipboard operation would
      // read it. Unlike `clipboard:read`'s restore, where what is at stake is a sentinel rather than a secret.
      while ((await this.deps.simctl.getPasteboard(deviceId).catch(() => null)) !== before) {
        if (this.timing.now() >= deadline) throw new PlatformError('the restored contents did not read back in time')
        await this.timing.sleep(CLIPBOARD_POLL_MS)
      }
    } catch (e) {
      // Losing what the person had copied is the lesser harm: emptied, so the typed text does not stay behind.
      const emptied = await this.deps.simctl.setPasteboard(deviceId, '').then(() => true, () => false)
      logger.warn(`input:type: could not put the pasteboard back after typing (${e instanceof Error ? e.message : String(e)}); ${emptied ? 'emptied it instead' : 'could not empty it either'}`)
    }
  }
}
