import type { UIElement } from '@tapflowio/protocol'

/**
 * What a failed flow run hands back beside its failure (#1599): the screen it
 * failed on and the app's own output around the failure, so the agent reading
 * the result does not have to guess, or spend another call reading a screen
 * that may already have moved on.
 *
 * Both halves are bounded hard, because they land in a model's context. The
 * tree is a flat element list, so the caps are a count and a per-field length
 * rather than a depth: at most 150 elements, each text field cut to 160
 * characters. The logs keep the newest 100 lines and at most 16,384
 * characters in all, each line cut to 500. Anything cut says so, with
 * `truncated` and a count of what was left out, so a short answer is never
 * read as the whole screen or the whole log.
 */
export const FAILURE_TREE_MAX_ELEMENTS = 150
export const FAILURE_TREE_MAX_FIELD_CHARS = 160
export const FAILURE_LOG_MAX_LINES = 100
export const FAILURE_LOG_MAX_CHARS = 16_384
export const FAILURE_LOG_MAX_LINE_CHARS = 500
/** How long the failure tree read may take. It starts beside the engine's own failure screenshot, so it normally costs nothing. */
export const FAILURE_TREE_TIMEOUT_MS = 5_000
/** Lines and characters one session's log buffer holds between failures, before the tighter result caps above. */
export const APP_LOG_BUFFER_MAX_LINES = 500
export const APP_LOG_BUFFER_MAX_CHARS = 131_072

const TRUNCATED = ' [truncated]'

function cut(text: string, max: number): string {
  const chars = [...text]
  return chars.length <= max ? text : chars.slice(0, max).join('') + TRUNCATED
}

/**
 * Values the run itself typed or was given as secrets, kept out of the
 * context it hands back: an app can log what it was typed, and a field's
 * label can hold it. Short values are left alone, since replacing every
 * "123" would mangle the lines around it and prove nothing.
 */
function redact(text: string, redactions: readonly string[]): string {
  let out = text
  for (const value of redactions) {
    if (value.length >= 4) out = out.split(value).join('[redacted]')
  }
  return out
}

export interface FailureTree {
  /** Elements on the screen, before the cap. */
  count: number
  shown: number
  truncated: boolean
  elements: UIElement[]
}

export interface FailureLogs {
  lines: string[]
  truncated: boolean
  /** Lines left out by the caps, oldest first. Relay or socket drops before this client saw a line are not counted. */
  droppedLines: number
}

export type FailureContextPart<T> = T | { unavailable: string }

export interface FailureContext {
  uiTree: FailureContextPart<FailureTree>
  appLogs: FailureContextPart<FailureLogs>
}

/** What the client kept of one session's app output, for `boundAppLogs`. */
export interface AppLogSnapshot {
  /** Whether any app log frame has arrived for the session since it was joined. False means no stream reached this client. */
  seen: boolean
  lines: string[]
  /** Lines the buffer itself dropped before this snapshot was taken. */
  droppedLines: number
}

/**
 * One session's app output as it arrives, held only so a failure can quote
 * the part around it. Chunks can end mid-line, so the tail is kept apart and
 * finished by the next chunk, as the dashboard's buffer does. Bounded by
 * lines and by characters: a chatty app must not grow a long-lived MCP
 * process, and the newest lines are the ones a failure needs.
 */
export class AppLogBuffer {
  private entries: Array<{ at: number; line: string }> = []
  private partial = ''
  private partialAt = 0
  private chars = 0
  /** When the newest dropped lines arrived, so a snapshot only charges a run for drops inside its window. */
  private droppedAt: number[] = []
  private droppedOverflow = 0
  private droppedOverflowUntil = 0
  seen = false

  append(text: string, at: number): void {
    this.seen = true
    const hadPartial = this.partial !== ''
    const pieces = (this.partial + text).split('\n')
    this.partial = pieces.pop() ?? ''
    // An unfinished line keeps the moment its first chunk arrived.
    if (!hadPartial && this.partial !== '') this.partialAt = at
    for (const line of pieces) this.push(line.replace(/\r$/, ''), at)
    this.trim()
  }

  /** A run boundary, in order with the text around it: a crash is often only this line and silence. */
  mark(event: 'started' | 'running' | 'exited', pid: number, at: number): void {
    this.seen = true
    if (this.partial !== '') {
      this.push(this.partial.replace(/\r$/, ''), this.partialAt)
      this.partial = ''
    }
    const label = event === 'started' ? `App started (pid ${pid})` : event === 'running' ? `App running (pid ${pid})` : `App exited (pid ${pid})`
    this.push(`[${label}]`, at)
    this.trim()
  }

  private push(line: string, at: number): void {
    this.entries.push({ at, line })
    this.chars += line.length
  }

  private trim(): void {
    while (this.entries.length > 1
      && (this.entries.length > APP_LOG_BUFFER_MAX_LINES || this.chars > APP_LOG_BUFFER_MAX_CHARS)) {
      const [gone] = this.entries.splice(0, 1)
      this.chars -= gone!.line.length
      this.droppedAt.push(gone!.at)
      if (this.droppedAt.length > 1_000) {
        this.droppedOverflowUntil = this.droppedAt.shift()!
        this.droppedOverflow++
      }
    }
  }

  /** The lines from `since` on, plus an unfinished last line begun in that window. */
  snapshot(since: number): AppLogSnapshot {
    const lines = this.entries.filter((e) => e.at >= since).map((e) => e.line)
    if (this.partial !== '' && this.partialAt >= since) lines.push(this.partial.replace(/\r$/, ''))
    const droppedLines = this.droppedAt.filter((at) => at >= since).length
      + (this.droppedOverflowUntil >= since ? this.droppedOverflow : 0)
    return { seen: this.seen, lines, droppedLines }
  }
}

function boundedElement(element: UIElement, redactions: readonly string[]): UIElement {
  // A secure field's label can hold what was typed, and an input whose agent
  // did not say is treated as secure, as everywhere a typed value could be
  // written down. The placeholder is the hint, not the value, and stays.
  const secret = element.secure === true || (element.role === 'input' && element.secure === undefined)
  const field = (text: string) => cut(redact(text, redactions), FAILURE_TREE_MAX_FIELD_CHARS)
  return {
    ...element,
    label: secret && element.label !== '' ? '[secure field]' : field(element.label),
    ...(element.identifier !== undefined ? { identifier: field(element.identifier) } : {}),
    ...(element.placeholder !== undefined ? { placeholder: field(element.placeholder) } : {}),
    ...(element.rawRole !== undefined ? { rawRole: field(element.rawRole) } : {}),
    ...(element.rowLabel !== undefined ? { rowLabel: field(element.rowLabel) } : {}),
  }
}

export function boundUITree(elements: UIElement[], redactions: readonly string[] = []): FailureTree {
  const shown = elements.slice(0, FAILURE_TREE_MAX_ELEMENTS).map((e) => boundedElement(e, redactions))
  const fieldCut = shown.some((e, i) => e.label !== elements[i]!.label && e.label.endsWith(TRUNCATED)
    || (e.identifier ?? '') !== (elements[i]!.identifier ?? '')
    || (e.placeholder ?? '') !== (elements[i]!.placeholder ?? '')
    || (e.rawRole ?? '') !== (elements[i]!.rawRole ?? '')
    || (e.rowLabel ?? '') !== (elements[i]!.rowLabel ?? ''))
  return {
    count: elements.length,
    shown: shown.length,
    truncated: shown.length < elements.length || fieldCut,
    elements: shown,
  }
}

export function boundAppLogs(snapshot: AppLogSnapshot, redactions: readonly string[] = []): FailureContextPart<FailureLogs> {
  if (!snapshot.seen) {
    return { unavailable: 'no app logs reached this MCP server for the session (an older relay or agent, or the app was never launched)' }
  }
  let droppedLines = snapshot.droppedLines
  let lines = snapshot.lines
  if (lines.length > FAILURE_LOG_MAX_LINES) {
    droppedLines += lines.length - FAILURE_LOG_MAX_LINES
    lines = lines.slice(-FAILURE_LOG_MAX_LINES)
  }
  let lineCut = false
  lines = lines.map((line) => {
    const bounded = cut(redact(line, redactions), FAILURE_LOG_MAX_LINE_CHARS)
    if (bounded !== line) lineCut = true
    return bounded
  })
  let chars = lines.reduce((sum, line) => sum + line.length, 0)
  while (lines.length > 1 && chars > FAILURE_LOG_MAX_CHARS) {
    chars -= lines[0]!.length
    lines = lines.slice(1)
    droppedLines++
  }
  return { lines, truncated: droppedLines > 0 || lineCut, droppedLines }
}

/** Where a capture reads from: the client's tree read and its log buffer. */
export interface FailureContextSource {
  queryUITreeWithTurn(sessionId: string, signal?: AbortSignal): Promise<{ elements: UIElement[] }>
  appLogsSince?(sessionId: string, since: number): AppLogSnapshot
}

/**
 * One failure's context, gathered in two halves at two moments. `begin` is
 * called the moment a step fails, while the engine is still taking its
 * failure screenshot and before anything is put back or torn down, and starts
 * the tree read then. The logs are read in `result`, after the run has
 * answered, so lines the app wrote while failing, a crash line among them,
 * are in. Neither half can fail the result it rides on: a read that throws
 * becomes `unavailable` with its reason, and the original failure stands.
 */
export class FailureContextCapture {
  private tree: Promise<FailureContextPart<FailureTree>> | undefined

  constructor(
    private readonly source: FailureContextSource,
    private readonly sessionId: string,
    /** Only app output from this moment on is quoted: the run's start, so an earlier run's lines stay out. */
    private readonly since: number,
    /** Values this run typed or holds as secrets, redacted from both halves. */
    private readonly redactions: readonly string[] = [],
  ) {}

  get begun(): boolean {
    return this.tree !== undefined
  }

  begin(): void {
    if (this.tree) return
    this.tree = (async (): Promise<FailureContextPart<FailureTree>> => {
      try {
        const read = await this.source.queryUITreeWithTurn(this.sessionId, AbortSignal.timeout(FAILURE_TREE_TIMEOUT_MS))
        return boundUITree(read.elements, this.redactions)
      } catch (e) {
        return { unavailable: cut(e instanceof Error ? e.message : String(e), 300) }
      }
    })()
  }

  async result(): Promise<FailureContext> {
    this.begin()
    const uiTree = await this.tree!
    let appLogs: FailureContextPart<FailureLogs>
    try {
      const snapshot = this.source.appLogsSince?.(this.sessionId, this.since)
      appLogs = snapshot ? boundAppLogs(snapshot, this.redactions) : { unavailable: 'this MCP server keeps no app logs for the session' }
    } catch (e) {
      appLogs = { unavailable: cut(e instanceof Error ? e.message : String(e), 300) }
    }
    return { uiTree, appLogs }
  }
}
