import { fieldOf, type ObserverRead } from './AppObserver.js'

/**
 * How long a paste waits for the app to answer the observer before sending the chord (#1398). **A best effort, not
 * what makes typing correct**: the confirmation below is. Measured on iOS 27.0 (Mac mini, Xcode 27.1, cold boot and
 * launch): the first focus on a field keeps the app's main thread busy for 1-12 s while its keyboard scene comes up,
 * and a ⌘V sent then is handled so late that the paste's authentication has expired (`pasted` logs
 * `AuthenticationMessageTooOld`) — the app's first paste is refused with `Operation not authorized` while the agent had
 * answered done, 6 of 6 trials. Waiting for the app to answer first landed it 5 of 5; the app answered after 1.0-3.5 s
 * (once 11.8 s, which no wait inside the clients' budget covers). Each window can overrun by one read, and a silent read
 * costs its 1.5 s deadline plus a `launchctl` check (~0.35 s, up to 2 s), so this wait and `PASTE_CONFIRM_MS` take about
 * 9-11 s at worst; with the pasteboard calls around them that stays under the 15 s mcp-server and flow-runner allow a
 * type, though not by much on a loaded host, where a client may time out first and report its own timeout.
 */
export const APP_READY_WAIT_MS = 4_000
/** How long after the chord the field's value is watched for the paste. It landed 0.1-1.8 s after the chord when the app
 *  had answered (iOS 27.0, measured), and 2.6 s once on an app that had not. */
export const PASTE_CONFIRM_MS = 3_000
const READY_POLL_MS = 100
const CONFIRM_POLL_MS = 50

/** What a read of the app says about the field a paste goes into. */
export type PasteTarget =
  /** A field the app answered for, whose value can show the paste. */
  | { kind: 'value'; value: string }
  /** The app answered, with nothing to compare: a secure field (its value never leaves the app), no focus, two fields. */
  | { kind: 'unchecked' }
  /** The app is not in front, or has no process: typing goes elsewhere, which nothing here can read. */
  | { kind: 'away' }
  /** The app is running and did not answer. */
  | { kind: 'silent' }
  /** The focused field refuses paste while the pasteboard holds text: a ⌘V is dropped (F8, measured on iOS 26.5). Its
   *  value rides along when it is readable, so a read after the chord can still show a paste that landed. */
  | { kind: 'refused'; value?: string }

export function pasteTargetOf(read: ObserverRead): PasteTarget {
  if (read.kind !== 'answer') return { kind: read.kind }
  const { field, reason } = fieldOf(read)
  if (reason === 'no-app') return { kind: 'away' }
  const value = field && !field.secure && typeof field.value === 'string' ? field.value : undefined
  if (refusesPaste(read.field)) return value === undefined ? { kind: 'refused' } : { kind: 'refused', value }
  if (value !== undefined) return { kind: 'value', value }
  return { kind: 'unchecked' }
}

/**
 * The observer's `paste: false` with `pasteboardHasText: true`, and nothing else: UIKit answers no to paste with an empty
 * pasteboard too (the agent's text not yet seen by the app), and an observer older than these fields sends neither,
 * which must never read as a refusal.
 */
function refusesPaste(field: unknown): boolean {
  if (typeof field !== 'object' || field === null) return false
  const f = field as Record<string, unknown>
  return f['paste'] === false && f['pasteboardHasText'] === true
}

export interface PasteDeps {
  /** The observer's read of the app under test. */
  read(): Promise<ObserverRead>
  /** Send the chord; throws when it cannot be sent. Called exactly once. */
  paste(): void
  now(): number
  sleep(ms: number): Promise<void>
}

export interface PasteOptions {
  /** Wait for a silent app to answer before pasting. Off for an app the observer has never answered for. */
  waitForApp: boolean
  /** Waited after the chord when the field cannot show the paste. */
  settleMs: number
  /** What is pasted: looked for in the field when its value before the chord is unknown. Never logged. */
  text: string
}

export interface PasteResult {
  /** `landed`: the field shows the paste. `unchecked`: nothing could show it, so it was not checked. `not-landed`: the
   *  field was readable and did not show it, or it refused paste after the chord with nothing readable. `unanswered`: the paste was watched and the app answered nothing after the
   *  chord (and, when `gaveUpWaiting`, nothing before it either). `refused`: the field refuses paste, and the chord was
   *  not sent. */
  outcome: 'landed' | 'unchecked' | 'not-landed' | 'unanswered' | 'refused'
  /** The app never answered before the chord, after waiting for it. */
  gaveUpWaiting: boolean
}

/**
 * Paste into the focused field and say whether it landed. The chord is sent once, never again: a paste handled late
 * still lands (measured: 2.6 s after the chord on an app that had not answered), and a second chord would type the text
 * twice. So a field that does not change is reported, and what to do next is the caller's.
 */
export async function pasteAndConfirm(deps: PasteDeps, opts: PasteOptions): Promise<PasteResult> {
  const started = deps.now()
  let target = pasteTargetOf(await deps.read())
  while (opts.waitForApp && target.kind === 'silent' && deps.now() - started < APP_READY_WAIT_MS) {
    await deps.sleep(READY_POLL_MS)
    target = pasteTargetOf(await deps.read())
  }
  // Not whether the loop ran: a first read queued behind others can itself outlast the wait.
  const gaveUpWaiting = opts.waitForApp && target.kind === 'silent'
  // Before the chord, so nothing is typed: a refusal decided from an answer only, never from silence.
  if (target.kind === 'refused') return { outcome: 'refused', gaveUpWaiting }
  deps.paste()
  // Watched: a field read before the chord, or an app that was waited for and stayed silent. The second is the case the
  // wait exists for, an app busy past it (measured once at 8 s, iOS 27.0), and answering done there unread was #1398
  // again. An app already known not to answer is not watched, or every type into it would spend the whole window.
  if (target.kind !== 'value' && !gaveUpWaiting) {
    await deps.sleep(opts.settleMs)
    return { outcome: 'unchecked', gaveUpWaiting }
  }
  const before = target.kind === 'value' ? target.value : null
  const until = deps.now() + PASTE_CONFIRM_MS
  let readable = false
  let answered = false
  let sawRefusal = false
  for (;;) {
    const now = pasteTargetOf(await deps.read())
    // An app that left the front answered too: nothing can be read, so it is unchecked, as without a wait.
    if (now.kind !== 'silent') answered = true
    // A refusal after the chord is not `refused`: the chord was sent, and a field can refuse paste only once the paste
    // filled it (pre-PR review). It is never left unchecked either, which answered done with nothing typed when an app
    // busy past the wait answered only then: unchanged, it is `not-landed`, read first and never typed again.
    if (now.kind === 'refused') sawRefusal = true
    const value = now.kind === 'value' || now.kind === 'refused' ? now.value : undefined
    if (value !== undefined) {
      readable = true
      // With no value from before the chord, a changed field cannot be told; the text in it can. An app that reformats
      // what is typed (a phone number) shows only as changed, so that is preferred whenever it can be asked.
      if (before !== null ? value !== before : value.includes(opts.text)) return { outcome: 'landed', gaveUpWaiting }
    }
    if (deps.now() >= until) {
      // Silent the whole way is reported, not passed as done: measured twice in twelve trials on iOS 27.0, the app
      // stayed busy past both windows and the field was empty. That holds for an app that answered before the chord
      // too. An app that never answers because nothing observes it (one started before the observer was named) is
      // reported once, then not waited for (`waitForApp`).
      // A field that already held exactly the text shows nothing when a select-all paste replaces it with itself (a
      // capture replay's `replace` step), so unchanged there is not evidence the paste failed.
      const outcome = readable ? (before === opts.text ? 'unchecked' : 'not-landed')
        : sawRefusal ? 'not-landed' : answered ? 'unchecked' : 'unanswered'
      return { outcome, gaveUpWaiting }
    }
    await deps.sleep(CONFIRM_POLL_MS)
  }
}
