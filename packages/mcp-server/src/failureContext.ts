import type { UIElement, UIElementFrame } from '@tapflowio/protocol'
import { toFramePoint, type InterfaceTurn } from '@tapflowio/protocol/screen'
import { secretPieces } from '@tapflowio/flow-runner/browser'

/**
 * What a failed flow run hands back beside its failure (#1599): the screen it
 * failed on and the app's own output around the failure, so the agent reading
 * the result does not have to guess, or spend another call reading a screen
 * that may already have moved on.
 *
 * Both halves are bounded hard, because they land in a model's context. The
 * tree is a flat element list, so the caps are a count and a per-field length
 * rather than a depth: at most 150 elements, each text field cut to 160
 * characters, and its frames turned into the failure screenshot's space, as
 * `query_ui_tree` turns them, so the two halves line up on a turned app. The logs keep the newest 100 lines and at most 16,384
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

/** `text` cut to `max` characters, saying whether anything was cut: redaction alone is not truncation. */
function bounded(text: string, max: number): { text: string; cut: boolean } {
  const chars = [...text]
  return chars.length <= max
    ? { text, cut: false }
    : { text: chars.slice(0, max).join('') + TRUNCATED, cut: true }
}

function cut(text: string, max: number): string {
  return bounded(text, max).text
}

/**
 * Values the run itself typed or was given as secrets, kept out of the
 * context it hands back: an app can log what it was typed, and a field's
 * label can hold it. Each value is looked for whole and in the pieces a Tab
 * or Return splits it into (`secretPieces`), since the app may log one field
 * of a typing that filled two, and a line split may already have cut a
 * multiline value apart. Each piece is also looked for in the JSON-escaped
 * form `JSON.stringify` produces, since an app logging JSON holds a quote,
 * backslash, newline or tab in a value escaped, where the literal form
 * never appears. No other encoding is decoded. A value of four or more
 * characters is masked wherever it stands. A shorter one is still a
 * declared secret or a typed value, so it is masked too, but only as a
 * whole token: a PIN of "123" goes where it stands alone and stays inside
 * "1234", so the lines around it are not mangled for nothing.
 */
function prepareRedactions(redactions: readonly string[]): string[] {
  const values = new Set<string>()
  for (const value of secretPieces(redactions)) {
    values.add(value)
    // The value as a JSON string holds it, without the quotes around it.
    values.add(JSON.stringify(value).slice(1, -1))
  }
  return [...values]
}

const WORD_CHAR = /[\p{L}\p{N}_]/u

/** Whether a short value at `at` stands as its own token, judged on the sides where it has a word character to run into a neighbour. */
function wholeToken(text: string, at: number, value: string): boolean {
  const beforeOk = !WORD_CHAR.test(value[0]!) || at === 0 || !WORD_CHAR.test(text[at - 1]!)
  const end = at + value.length
  const afterOk = !WORD_CHAR.test(value[value.length - 1]!) || end >= text.length || !WORD_CHAR.test(text[end]!)
  return beforeOk && afterOk
}

/**
 * Mask every value in `text`. Each value is matched against the original
 * text and the spans are merged, so masking a shorter value first cannot
 * hide a longer one it overlaps ("pass" inside "password123" left
 * "word123" showing). `tail` is a log line whose rest is missing, unfinished
 * or cut at a cap: it may end partway through a value the missing rest would
 * complete, so a trailing prefix of four or more characters is masked as the
 * value itself would be.
 */
/**
 * How much of `value`'s start `text` ends with, short of the whole value:
 * the part of a value an unfinished or cut line may already hold. KMP over
 * the value, fed only the text's last `value.length - 1` characters, since a
 * longer suffix cannot be a proper prefix of the value. Trying every length
 * against the suffix instead is quadratic in the value, and a typed value
 * can be long.
 */
function trailingPrefix(text: string, value: string): number {
  if (value.length <= 4) return 0
  const fallback = new Array<number>(value.length).fill(0)
  for (let i = 1, len = 0; i < value.length; i++) {
    while (len > 0 && value[i] !== value[len]) len = fallback[len - 1]!
    if (value[i] === value[len]) len++
    fallback[i] = len
  }
  let matched = 0
  for (let i = Math.max(0, text.length - (value.length - 1)); i < text.length; i++) {
    while (matched > 0 && text[i] !== value[matched]) matched = fallback[matched - 1]!
    if (text[i] === value[matched]) matched++
  }
  return matched
}

/**
 * `cut` drops that many characters from the front, after masking: a line
 * that began before the window asked for is redacted whole, so a value
 * split across the boundary is masked whole, and only then is its
 * pre-window part removed. A masked span reaching past the cut keeps its
 * placeholder; one wholly before it leaves nothing behind.
 */
function redact(text: string, values: readonly string[], tail = false, cut = 0): string {
  const spans: Array<[number, number]> = []
  for (const value of values) {
    for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + 1)) {
      if (value.length >= 4 || wholeToken(text, at, value)) spans.push([at, at + value.length])
    }
    if (tail) {
      const len = trailingPrefix(text, value)
      if (len >= 4) spans.push([text.length - len, text.length])
    }
  }
  if (spans.length === 0) return text.slice(cut)
  spans.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged: Array<[number, number]> = []
  for (const span of spans) {
    const last = merged[merged.length - 1]
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1])
    else merged.push([...span])
  }
  let out = ''
  let covered = 0
  for (const [start, end] of merged) {
    if (end <= cut) continue
    out += text.slice(Math.max(covered, cut), start) + '[redacted]'
    covered = end
  }
  return out + text.slice(Math.max(covered, cut))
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
  /**
   * `droppedLines` is a lower bound, not the exact count: the buffer's
   * record of dropped lines overflowed and the run's window starts inside
   * the overflowed span, so how much of that span belongs to the run is no
   * longer known. Absent when the count is exact.
   */
  droppedLinesEstimated?: boolean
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
  /** The retained text of each line, with no truncation marker: the marker is added after redaction, in `boundAppLogs`. */
  lines: string[]
  /** Lines the buffer itself dropped from the window asked for, before this snapshot was taken. */
  droppedLines: number
  /** `droppedLines` is a lower bound: see `FailureLogs.droppedLinesEstimated`. */
  droppedLinesEstimated?: boolean
  /**
   * Per line, whether it was cut to the buffer's character cap, so its rest
   * is missing. Parallel to `lines`, and absent when no line was cut. The
   * metadata travels beside the text rather than as a marker inside it, so
   * redaction sees the retained prefix exactly as the app wrote it: a marker
   * appended first would hide a value the cut split, and could itself be
   * masked or complete a value the app never wrote.
   */
  cutLines?: boolean[]
  /**
   * Per line, whether a lifecycle mark flushed it before its newline
   * arrived, so it may end partway through a value. Parallel to `lines`,
   * and absent when no line was flushed that way. Kept apart from
   * `cutLines`: a flushed line was not cut for size, so it carries no
   * truncation marker, but its tail is still redacted as an unfinished
   * line's is.
   */
  unfinishedLines?: boolean[]
  /**
   * Per line, how many leading characters arrived before the window asked
   * for. Parallel to `lines`, and absent when no line began before it. The
   * line itself is kept whole so redaction sees it whole; `boundAppLogs`
   * removes the prefix after masking, so text from before the window is
   * never quoted and a value split across its boundary stays masked.
   */
  prefixChars?: number[]
  /** A line in `lines` was cut to the buffer's character cap. */
  truncated?: boolean
  /** The last line is unfinished: no newline has ended it yet, so it may end partway through a value. */
  partial?: boolean
}

/** One chunk's retained text within a line: when it arrived, and how much of the line it is. */
type AppLogSegment = { at: number; len: number }

type AppLogEntry = {
  /** When the line's first chunk arrived. A line is dated by its start, never by the chunk that finished it. */
  at: number
  line: string
  cut?: boolean
  unfinished?: boolean
  segments: AppLogSegment[]
}

/** The part of `segments` covering characters `[start, end)` of the text they describe. */
function sliceSegments(segments: readonly AppLogSegment[], start: number, end: number): AppLogSegment[] {
  const out: AppLogSegment[] = []
  let at = 0
  for (const segment of segments) {
    const segStart = at
    at += segment.len
    const from = Math.max(segStart, start)
    const to = Math.min(at, end)
    if (to > from) out.push({ at: segment.at, len: to - from })
  }
  return out
}

/** How many leading characters arrived before `since`, from the segments describing a line. */
function prefixBefore(segments: readonly AppLogSegment[], since: number): number {
  let prefix = 0
  for (const segment of segments) {
    if (segment.at >= since) break
    prefix += segment.len
  }
  return prefix
}

/**
 * One session's app output as it arrives, held only so a failure can quote
 * the part around it. Chunks can end mid-line, so the tail is kept apart and
 * finished by the next chunk, as the dashboard's buffer does. Bounded by
 * lines and by characters: a chatty app must not grow a long-lived MCP
 * process, and the newest lines are the ones a failure needs.
 */
export class AppLogBuffer {
  private entries: AppLogEntry[] = []
  private partial = ''
  private partialAt = 0
  private partialSegments: AppLogSegment[] = []
  /** The unfinished line already filled the character cap: the rest of it is discarded as it arrives, until its newline. */
  private partialCut = false
  /**
   * The unfinished line an exited mark flushed, awaiting the rest of it:
   * output arriving after that mark can still be that line continuing, so
   * it joins back onto the flushed head rather than starting a line of its
   * own. A started or running mark ends it: the next stream's text is its
   * own, never this line's rest.
   * A typed value split across the mark then stays one line for redaction,
   * instead of a head and a tail neither of which matches it whole, and the
   * head keeps its unfinished tail protection until the line ends.
   * `discard` once the cap has dropped the head: the rest of that line is
   * discarded until its newline, as a cut line's rest is, and no text is
   * retained for it. Never set while `partial` holds text.
   */
  private continued: AppLogEntry | 'discard' | undefined
  private chars = 0
  /** When the newest dropped lines arrived, so a snapshot only charges a run for drops inside its window. */
  private droppedAt: number[] = []
  /**
   * Drops past that record's cap, as a count and the span their lines
   * arrived in. A window covering the whole span or none of it counts them
   * exactly; a window starting inside it cannot, and its count is a lower
   * bound flagged estimated, rather than the whole historical span being
   * charged to every overlapping run.
   */
  private droppedOverflow = 0
  private droppedOverflowEarliest = 0
  private droppedOverflowLatest = 0
  seen = false

  append(text: string, at: number): void {
    this.seen = true
    let rest = text
    if (this.continued !== undefined) {
      const newline = rest.indexOf('\n')
      const entry = this.continued === 'discard' ? undefined : this.continued
      if (entry && !entry.cut) {
        let end = newline < 0 ? rest.length : newline
        if (newline >= 0 && end > 0 && rest[end - 1] === '\r') end--
        // The joined line is held to the same character cap as every other line:
        // past it the line is cut and the rest discarded, as below.
        const room = APP_LOG_BUFFER_MAX_CHARS - entry.line.length
        const kept = Math.min(end, room)
        // Joined back together when cut, so the kept head does not retain
        // the whole oversized continuation behind it.
        entry.line += kept < end ? [...rest.slice(0, kept)].join('') : rest.slice(0, kept)
        if (kept > 0) entry.segments.push({ at, len: kept })
        this.chars += kept
        if (kept < end) entry.cut = true
      }
      if (newline < 0) {
        this.trim()
        return
      }
      if (entry) delete entry.unfinished
      this.continued = undefined
      rest = rest.slice(newline + 1)
      if (rest === '') {
        this.trim()
        return
      }
    }
    if (this.partialCut) {
      const newline = rest.indexOf('\n')
      if (newline < 0) return
      this.push(this.partial, this.partialAt, true, false, this.partialSegments)
      this.partial = ''
      this.partialSegments = []
      this.partialCut = false
      rest = rest.slice(newline + 1)
      if (rest === '') {
        this.trim()
        return
      }
    }
    // Each finished line keeps the segments it arrived in, so a snapshot
    // can tell which part of it a window covers. The unfinished tail keeps
    // its own, dated by its first chunk.
    const segments = [...this.partialSegments, { at, len: rest.length }]
    const pieces = (this.partial + rest).split('\n')
    this.partial = pieces.pop() ?? ''
    let offset = 0
    for (const piece of pieces) {
      const line = piece.replace(/\r$/, '')
      const lineSegments = sliceSegments(segments, offset, offset + line.length)
      this.push(line, lineSegments[0]?.at ?? at, false, false, lineSegments)
      offset += piece.length + 1
    }
    this.partialSegments = sliceSegments(segments, offset, offset + this.partial.length)
    this.partialAt = this.partialSegments[0]?.at ?? at
    this.trim()
  }

  /** A run boundary, in order with the text around it: a crash is often only this line and silence. */
  mark(event: 'started' | 'running' | 'exited', pid: number, at: number): void {
    this.seen = true
    // A started or running mark opens a new stream: the text after it is
    // that run's own, in order after the mark, so it cannot be the rest of
    // a line the old run left unfinished. Only an exited mark leaves the
    // flushed line open for a late continuation.
    const boundary = event !== 'exited'
    if (this.partial !== '') {
      // Flushed by the lifecycle, not ended by its newline: unfinished, and
      // cut only if the cap had already cut it. Kept as `continued`, so
      // output after the mark that is really this line's rest joins back
      // onto it instead of being read as a new line.
      const flushed = this.push(
        this.partial.replace(/\r$/, ''), this.partialAt, this.partialCut, true,
        sliceSegments(this.partialSegments, 0, this.partial.replace(/\r$/, '').length),
      )
      this.continued = boundary ? undefined : flushed
      this.partial = ''
      this.partialSegments = []
      this.partialCut = false
    } else if (boundary) {
      this.continued = undefined
    }
    const label = event === 'started' ? `App started (pid ${pid})` : event === 'running' ? `App running (pid ${pid})` : `App exited (pid ${pid})`
    this.push(`[${label}]`, at)
    this.trim()
  }

  private push(
    line: string, at: number, cut = false, unfinished = false,
    segments: AppLogSegment[] = [{ at, len: line.length }],
  ): AppLogEntry {
    // One line past the character cap is kept to the cap and marked cut, so
    // it never reads as the whole line and never holds the buffer open.
    const over = line.length > APP_LOG_BUFFER_MAX_CHARS
    // Joined back together so the kept head does not retain the whole
    // oversized line behind it.
    const stored = over ? [...line.slice(0, APP_LOG_BUFFER_MAX_CHARS)].join('') : line
    const entry: AppLogEntry = {
      at, line: stored,
      ...(cut || over ? { cut: true } : {}),
      ...(unfinished ? { unfinished: true } : {}),
      segments: sliceSegments(segments, 0, stored.length),
    }
    this.entries.push(entry)
    this.chars += stored.length
    return entry
  }

  private trim(): void {
    // The unfinished line counts against the character cap too: the oldest
    // finished lines go first, and a tail that alone fills the cap is cut
    // to it, with the rest of that line discarded as it arrives.
    while (this.entries.length > APP_LOG_BUFFER_MAX_LINES
      || (this.entries.length > 0 && this.chars + this.partial.length > APP_LOG_BUFFER_MAX_CHARS)) {
      const [gone] = this.entries.splice(0, 1)
      this.chars -= gone!.line.length
      // The flushed head is gone, so its rest can only be discarded: the
      // marker keeps no text, and the cap still bounds what is held.
      if (gone === this.continued) this.continued = 'discard'
      // Charged to a window the line's last text fell in, even when it
      // began before that window: part of what the window asked for is gone.
      this.droppedAt.push(gone!.segments.at(-1)?.at ?? gone!.at)
      if (this.droppedAt.length > 1_000) {
        const overflowed = this.droppedAt.shift()!
        if (this.droppedOverflow === 0) {
          this.droppedOverflowEarliest = overflowed
          this.droppedOverflowLatest = overflowed
        } else {
          this.droppedOverflowEarliest = Math.min(this.droppedOverflowEarliest, overflowed)
          this.droppedOverflowLatest = Math.max(this.droppedOverflowLatest, overflowed)
        }
        this.droppedOverflow++
      }
    }
    if (this.partial.length > APP_LOG_BUFFER_MAX_CHARS) {
      this.partial = [...this.partial.slice(0, APP_LOG_BUFFER_MAX_CHARS)].join('')
      this.partialSegments = sliceSegments(this.partialSegments, 0, this.partial.length)
      this.partialCut = true
    }
  }

  /**
   * The lines with text from `since` on, plus the unfinished last line
   * when part of it arrived in that window. A line that began before the
   * window is kept whole with its pre-window prefix counted in
   * `prefixChars`, for `boundAppLogs` to remove after redaction.
   */
  snapshot(since: number): AppLogSnapshot {
    const kept = this.entries.filter(
      (e) => e.segments.some((s) => s.at >= since) || (e.segments.length === 0 && e.at >= since),
    )
    const lines = kept.map((e) => e.line)
    const cutLines = kept.map((e) => e.cut === true)
    const unfinishedLines = kept.map((e) => e.unfinished === true)
    const prefixChars = kept.map((e) => prefixBefore(e.segments, since))
    const hasUnfinished = unfinishedLines.some(Boolean)
    let truncated = cutLines.some(Boolean)
    const partial = this.partial !== ''
      && this.partialSegments.some((s) => s.at >= since)
    if (partial) {
      const tail = this.partial.replace(/\r$/, '')
      lines.push(tail)
      cutLines.push(this.partialCut)
      // The unfinished last line is `partial` below, not a flushed line.
      unfinishedLines.push(false)
      prefixChars.push(prefixBefore(
        sliceSegments(this.partialSegments, 0, tail.length), since,
      ))
      truncated = truncated || this.partialCut
    }
    let droppedLines = this.droppedAt.filter((at) => at >= since).length
    let droppedLinesEstimated = false
    if (this.droppedOverflow > 0 && since <= this.droppedOverflowEarliest) {
      droppedLines += this.droppedOverflow
    } else if (this.droppedOverflow > 0 && since <= this.droppedOverflowLatest) {
      // The window starts inside the overflowed span: at least the drop at
      // its latest moment is the window's, and the rest is no longer known.
      droppedLines += 1
      droppedLinesEstimated = true
    }
    return {
      seen: this.seen, lines, droppedLines,
      ...(droppedLinesEstimated ? { droppedLinesEstimated: true } : {}),
      ...(truncated ? { truncated: true, cutLines } : {}),
      ...(hasUnfinished ? { unfinishedLines } : {}),
      ...(prefixChars.some((n) => n > 0) ? { prefixChars } : {}),
      ...(partial ? { partial: true } : {}),
    }
  }
}

/** An app-space frame in the portrait framebuffer's space, as `query_ui_tree` returns it (#1119): the failure screenshot's space. */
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

function boundedElement(
  element: UIElement, values: readonly string[], turn: InterfaceTurn | undefined,
): { element: UIElement; cut: boolean } {
  // A secure field's label can hold what was typed, and an input whose agent
  // did not say is treated as secure, as everywhere a typed value could be
  // written down. The placeholder is the hint, not the value, and stays.
  const secret = element.secure === true || (element.role === 'input' && element.secure === undefined)
  let wasCut = false
  const field = (text: string): string => {
    const result = bounded(redact(text, values), FAILURE_TREE_MAX_FIELD_CHARS)
    wasCut = wasCut || result.cut
    return result.text
  }
  const out = {
    ...element,
    frame: toFrameRect(turn, element.frame),
    label: secret && element.label !== '' ? '[secure field]' : field(element.label),
    ...(element.identifier !== undefined ? { identifier: field(element.identifier) } : {}),
    ...(element.placeholder !== undefined ? { placeholder: field(element.placeholder) } : {}),
    ...(element.rawRole !== undefined ? { rawRole: field(element.rawRole) } : {}),
    ...(element.rowLabel !== undefined ? { rowLabel: field(element.rowLabel) } : {}),
  }
  return { element: out, cut: wasCut }
}

/**
 * The tree as the failure result carries it. `interfaceTurn` is the read's
 * own turn: the elements arrive in the app's space, and their frames are
 * returned in the screenshot's, so a frame center multiplied by the failure
 * screenshot's size lands on the element. Absent or 0 leaves them as read.
 */
export function boundUITree(
  elements: UIElement[], redactions: readonly string[] = [], interfaceTurn?: InterfaceTurn,
): FailureTree {
  const values = prepareRedactions(redactions)
  const results = elements.slice(0, FAILURE_TREE_MAX_ELEMENTS).map((e) => boundedElement(e, values, interfaceTurn))
  return {
    count: elements.length,
    shown: results.length,
    truncated: results.length < elements.length || results.some((r) => r.cut),
    elements: results.map((r) => r.element),
  }
}

export function boundAppLogs(snapshot: AppLogSnapshot, redactions: readonly string[] = []): FailureContextPart<FailureLogs> {
  if (!snapshot.seen) {
    return { unavailable: 'no app logs reached this MCP server for the session (an older relay or agent, or the app was never launched)' }
  }
  let droppedLines = snapshot.droppedLines
  let lines = snapshot.lines
  let cutLines = snapshot.cutLines
  let unfinishedLines = snapshot.unfinishedLines
  let prefixChars = snapshot.prefixChars
  if (lines.length > FAILURE_LOG_MAX_LINES) {
    droppedLines += lines.length - FAILURE_LOG_MAX_LINES
    lines = lines.slice(-FAILURE_LOG_MAX_LINES)
    cutLines = cutLines?.slice(-FAILURE_LOG_MAX_LINES)
    unfinishedLines = unfinishedLines?.slice(-FAILURE_LOG_MAX_LINES)
    prefixChars = prefixChars?.slice(-FAILURE_LOG_MAX_LINES)
  }
  const values = prepareRedactions(redactions)
  let lineCut = snapshot.truncated === true
  lines = lines.map((line, i) => {
    // A line whose rest is missing may end partway through a value: the
    // unfinished last line, which the next chunk would complete, a line a
    // lifecycle mark flushed before its newline, and a line cut at the
    // buffer's cap, whose rest was discarded. Any such tail is masked as
    // the whole value would be. A finished, uncut line ending the same way
    // is the app's own text and stays. Only a size cut earns the marker
    // below; a flushed line is unfinished, not truncated.
    const cutAtBuffer = cutLines?.[i] === true
    const tail = cutAtBuffer || unfinishedLines?.[i] === true
      || (snapshot.partial === true && i === lines.length - 1)
    // Redact the retained prefix first and add the marker after, so the
    // marker can neither hide a split value nor be masked itself. A line
    // also cut here already carries the marker from `bounded`.
    const result = bounded(redact(line, values, tail, prefixChars?.[i] ?? 0), FAILURE_LOG_MAX_LINE_CHARS)
    lineCut = lineCut || cutAtBuffer || result.cut
    return cutAtBuffer && !result.cut ? result.text + TRUNCATED : result.text
  })
  let chars = lines.reduce((sum, line) => sum + line.length, 0)
  while (lines.length > 1 && chars > FAILURE_LOG_MAX_CHARS) {
    chars -= lines[0]!.length
    lines = lines.slice(1)
    droppedLines++
  }
  const droppedLinesEstimated = snapshot.droppedLinesEstimated === true
  return {
    lines,
    truncated: droppedLines > 0 || lineCut || droppedLinesEstimated,
    droppedLines,
    ...(droppedLinesEstimated ? { droppedLinesEstimated: true } : {}),
  }
}

/** Where a capture reads from: the client's tree read and its log buffer. */
export interface FailureContextSource {
  queryUITreeWithTurn(
    sessionId: string, signal?: AbortSignal,
  ): Promise<{ elements: UIElement[]; interfaceTurn?: InterfaceTurn }>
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
  private begunAt = 0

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
    this.begunAt = Date.now()
    this.tree = (async (): Promise<FailureContextPart<FailureTree>> => {
      try {
        const read = await this.source.queryUITreeWithTurn(this.sessionId, AbortSignal.timeout(FAILURE_TREE_TIMEOUT_MS))
        return boundUITree(read.elements, this.redactions, read.interfaceTurn)
      } catch (e) {
        return { unavailable: cut(e instanceof Error ? e.message : String(e), 300) }
      }
    })()
  }

  /**
   * Wait for the tree read begun at the failure, so putting the network back
   * cannot change the screen under it. Nothing begun, nothing waited for: a
   * switch during the run goes as it always has. The wait ends with the
   * read's own timeout, counted from when it began, however often it is
   * asked, so a read that never answers delays the restore by that much
   * and no more.
   */
  async treeSettled(): Promise<void> {
    if (!this.tree) return
    const remaining = this.begunAt + FAILURE_TREE_TIMEOUT_MS - Date.now()
    if (remaining <= 0) return
    let timer: NodeJS.Timeout | undefined
    try {
      await Promise.race([
        this.tree,
        new Promise<void>((resolve) => { timer = setTimeout(resolve, remaining) }),
      ])
    } finally {
      clearTimeout(timer)
    }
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
