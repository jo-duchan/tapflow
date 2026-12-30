import { randomBytes } from 'crypto'
import { performance } from 'perf_hooks'
import type { ChildProcessWithoutNullStreams } from 'child_process'
import { createLogger } from '@tapflowio/agent-core'

const logger = createLogger('android-agent:focused-server')

/** A request to the jar's `Focused`: read the field, set its text, or press its IME action; where touches land
 *  (`reach`), what a touch-down hit (`hit`); keep one UiAutomation connection for every request or let it go
 *  (`hold`, `release`); nothing but keeping the server up (`ping`); or the tree (`dump`), leaving the connection up for
 *  the dumps after it (`dump-keep`). */
export type FocusedOp = 'read' | 'set' | 'ime' | 'reach' | 'hit' | 'hold' | 'release' | 'ping' | 'dump' | 'dump-keep'

/**
 * What became of a request. `not-sent`: nothing reached the device, so the one-shot `Focused` may do it instead.
 * `sent`: it was written; `out` is the answer, or `null` when none came — the device may have done it, so a set or an
 * IME action must not be done again (a set inserts at the caret: twice is the text twice).
 */
export type FocusedOutcome = { sent: false } | { sent: true; out: string | null; writtenAt: number }

export interface FocusedServerOptions {
  /** Start the server: the adb arguments go to a child whose stdin and stdout are the server's. */
  spawn: (...args: string[]) => ChildProcessWithoutNullStreams
  /** Kill the server on the device by its nonce, for one the child's death did not take with it. */
  kill: (serial: string, pattern: string) => Promise<void>
  answerTimeoutMs?: number
  readyTimeoutMs?: number
  /** After a start that failed, how long requests go to the one-shot run before the server is tried again. */
  retryAfterMs?: number
  idleStopMs?: number
  now?: () => number
}

interface Server {
  child: ChildProcessWithoutNullStreams
  nonce: string
  ready: Promise<boolean>
  pending: Map<string, (out: string | null) => void>
  exited: Promise<void>
  /** Ended on purpose (`stop`): a request waiting for it is not a start that failed. */
  stopping: boolean
  /** It holds a UiAutomation connection (`hold`): nothing else on the device can connect until it is released. */
  held: boolean
  /** A tree dump left its connection up (`dump-keep`). Like `held` for anything else that would connect, but the server
   *  lets go of it by itself for every request that is not a dump (`Focused.handle`). */
  kept: boolean
  /** It answered a hold with an error (its cache cannot be cleared): not asked again until it restarts. */
  holdRefused: boolean
  idle: ReturnType<typeof setTimeout> | undefined
}

/** Answers come within ~50 ms (measured p95 45 ms); a set waits 150 ms for the field to take the text. */
const ANSWER_TIMEOUT_MS = 2_000
/** app_process starts in ~1 s (measured), the first connect after it a little more. */
const READY_TIMEOUT_MS = 5_000
const RETRY_AFTER_MS = 30_000
/** Before the server's own minute idle exit: ended from here, a request is never written to one choosing to exit. */
const IDLE_STOP_MS = 50_000

/**
 * The jar's `FocusedServer`, one per device, started on the first request and kept (#1135): a field read through it
 * costs its own ~30 ms rather than starting app_process (~1 s), which made a read asked 600 ms after the last key land
 * after the person's next input, and the value was lost. Over the adb shell's pipes, not a socket: nothing else on the
 * device or the Mac can reach it, and it ends when this agent's pipe closes.
 *
 * Callers serialise requests per device (the dump queue): a device takes one UiAutomation connection at a time. The
 * server's is per request, so a one-shot dump between two requests can connect, unless one is `held` or `kept`: then it
 * is released first.
 */
export class FocusedServers {
  private readonly servers = new Map<string, Server>()
  private readonly failedUntil = new Map<string, number>()
  private nextId = 0
  private readonly answerTimeoutMs: number
  private readonly readyTimeoutMs: number
  private readonly retryAfterMs: number
  private readonly idleStopMs: number
  private readonly now: () => number

  constructor(private readonly opts: FocusedServerOptions) {
    this.answerTimeoutMs = opts.answerTimeoutMs ?? ANSWER_TIMEOUT_MS
    this.readyTimeoutMs = opts.readyTimeoutMs ?? READY_TIMEOUT_MS
    this.retryAfterMs = opts.retryAfterMs ?? RETRY_AFTER_MS
    this.idleStopMs = opts.idleStopMs ?? IDLE_STOP_MS
    this.now = opts.now ?? Date.now
  }

  /**
   * `startFailed` says the server could not be started on this device: the jar on it may be gone (a wiped emulator on
   * the same serial), so the caller pushes it again.
   */
  async request(serial: string, jar: string, op: FocusedOp, text?: string, timeoutMs = this.answerTimeoutMs): Promise<FocusedOutcome & { startFailed?: true }> {
    if ((this.failedUntil.get(serial) ?? 0) > this.now()) return { sent: false }
    const server = this.servers.get(serial) ?? this.start(serial, jar)
    if (server.idle) clearTimeout(server.idle)
    if (!(await server.ready)) {
      if (server.stopping) return { sent: false }
      this.failedUntil.set(serial, this.now() + this.retryAfterMs)
      await this.stop(serial)
      return { sent: false, startFailed: true }
    }
    const id = String(++this.nextId)
    const answer = new Promise<string | null>((resolve) => server.pending.set(id, resolve))
    const body = text === undefined ? '' : ` ${Buffer.from(text, 'utf8').toString('base64')}`
    if (!server.child.stdin.write(`${id} ${op}${body}\n`) && server.child.stdin.destroyed) {
      server.pending.delete(id)
      return { sent: false }
    }
    // On a monotonic clock: what a touch's hit sets the device's clock against (`TouchWatch`).
    const writtenAt = performance.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    // A tree dump has its own bound (its quiet wait, then a window to read), longer than every other request's.
    const out = await Promise.race([answer, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs) })])
    clearTimeout(timer)
    server.pending.delete(id)
    // No answer: the server may be stuck inside a connection, which would refuse the next dump's. It goes before the
    // queue moves on, and the next request starts another.
    if (out === null) {
      // The op, never the text: which request hung is what tells a stuck hold from a slow dump (one Match stalled for
      // 3 min on restarts ~31 s apart, the keep-alive's period, with nothing in the log to say which).
      logger.warn(`${serial}: no answer from the field server to '${op}' in ${timeoutMs} ms; restarting it`)
      await this.stop(serial)
    } else if (this.servers.get(serial) === server) {
      server.idle = setTimeout(() => { void this.stop(serial) }, this.idleStopMs)
      server.idle.unref?.()
    }
    if (op === 'hold' && out !== null) {
      if (out.includes('"held":true')) server.held = true
      else if (out.includes('"error"')) server.holdRefused = true
    }
    // A release with no answer leaves the server restarted above, which lets go of the connection with the process.
    if (op === 'release') server.held = false
    // The server's own rule (`Focused.handle`), followed here: a dump leaves a kept connection as it is and a ping
    // never reaches it; everything else lets go. JSON puts the flag first, so the XML after it is not searched.
    if (op === 'dump-keep') server.kept = out !== null && out.startsWith('{"kept":true')
    else if (op !== 'dump' && op !== 'ping') server.kept = false
    return { sent: true, out, writtenAt }
  }

  /** Whether a hold would be worth asking for: the server has not refused one (a restarted server is asked again). */
  mayHold(serial: string): boolean {
    return this.servers.get(serial)?.holdRefused !== true
  }

  /** Whether the device's server holds its UiAutomation connection now. A server that died or was restarted does not. */
  isHeld(serial: string): boolean {
    return this.servers.get(serial)?.held === true
  }

  /** Whether a tree dump's connection is still up on the device (`dump-keep`), and nothing else can connect. */
  isKept(serial: string): boolean {
    return this.servers.get(serial)?.kept === true
  }

  /** End the device's server and wait for it, bounded: a device gone, an agent going away, a server that hung. */
  async stop(serial: string): Promise<void> {
    const server = this.servers.get(serial)
    if (!server) return
    this.servers.delete(serial)
    server.stopping = true
    if (server.idle) clearTimeout(server.idle)
    server.child.stdin.end()
    server.child.kill()
    await Promise.race([
      Promise.all([server.exited, this.opts.kill(serial, `FocusedServer ${server.nonce}`).catch(() => {})]),
      new Promise((resolve) => setTimeout(resolve, 2_000)),
    ])
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.servers.keys()].map((serial) => this.stop(serial)))
  }

  private start(serial: string, jar: string): Server {
    const nonce = randomBytes(6).toString('hex')
    const child = this.opts.spawn(
      '-s', serial, 'shell', `CLASSPATH=${jar}:/system/framework/uiautomator.jar`,
      'app_process', '/system/bin', 'dev.tapflow.uidump.FocusedServer', nonce,
    )
    const pending = new Map<string, (out: string | null) => void>()
    let markReady: (ready: boolean) => void = () => {}
    const ready = new Promise<boolean>((resolve) => { markReady = resolve })
    const readyTimer = setTimeout(() => markReady(false), this.readyTimeoutMs)
    const exited = new Promise<void>((resolve) => {
      let gone = false
      // `error` without `exit` is a child that never started (no adb); either way it is gone once.
      const onGone = () => {
        if (gone) return
        gone = true
        clearTimeout(readyTimer)
        markReady(false)
        for (const resolveOne of pending.values()) resolveOne(null)
        pending.clear()
        if (this.servers.get(serial)?.child === child) this.servers.delete(serial)
        resolve()
      }
      child.once('exit', onGone)
      child.once('error', onGone)
    })
    child.stdin.on('error', () => {})
    // Drained though unused: adb carries stdout and stderr on one stream, and an unread stderr that filled would stall
    // the answers behind it.
    child.stderr.resume()
    let buffer = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk
      for (let nl = buffer.indexOf('\n'); nl >= 0; nl = buffer.indexOf('\n')) {
        const line = buffer.slice(0, nl).trim()
        buffer = buffer.slice(nl + 1)
        if (line === 'READY') { clearTimeout(readyTimer); markReady(true); continue }
        const space = line.indexOf(' ')
        const resolveOne = space > 0 ? pending.get(line.slice(0, space)) : undefined
        // Never logged: an answer can hold what a person typed.
        resolveOne?.(line.slice(space + 1))
      }
    })
    const server: Server = { child, nonce, ready, pending, exited, stopping: false, held: false, kept: false, holdRefused: false, idle: undefined }
    this.servers.set(serial, server)
    return server
  }
}
