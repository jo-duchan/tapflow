import type { UIElement, UIElementRole } from '@tapflowio/agent-core'

// Parses the text emitted by XCUIApplication.debugDescription (served by the
// resident xctest-runner) into the unified UIElement schema. Kept as a pure
// function so it stays unit-testable against a fixed fixture (Open Q9: a format
// change in a future Xcode is caught by the snapshot regression test).
//
// A debugDescription element line looks like:
//   NavigationBar, 0x105808b10, {{0.0, 47.4}, {402.0, 47.4}}, identifier: 'The App'
//   Other, 0x105810800, {{0.0, 131.3}, {402.0, 66.4}}, identifier: 'Echo Box', label: 'Echo Box'
//   Other, 0x105811820, {{366.6, 94.7}, {32.2, 779.3}}, label: 'Vertical scroll bar', value: 0%
//   TextField, 0x105812a00, {{20.0, 120.0}, {362.0, 34.0}}, identifier: 'email', placeholderValue: 'Email'
//   Button, 0x105813b00, {{279.0, 795.0}, {98.0, 54.0}}, identifier: 'tab.web', label: 'Web', Selected
// Fields after the address appear in order: [pid], [frame], [identifier], [label], [placeholderValue],
// [value], then state flags (Selected, Focused, ...).

// XCUITest element type → unified vocabulary. XCUITest labels many custom/composed
// views as "Other" (they still carry identifier/label), so role is best-effort and
// identifier/label carry the selector weight.
function toRole(type: string): UIElementRole {
  switch (type) {
    case 'Button':
    case 'Key':
      return 'button'
    case 'TextField':
    case 'SecureTextField':
    case 'SearchField':
    case 'TextView':
      return 'input'
    case 'StaticText':
      return 'text'
    case 'Image':
    case 'Icon':
      return 'image'
    case 'Switch':
    case 'Toggle':
      return 'switch'
    case 'CheckBox':
      return 'checkbox'
    case 'Slider':
      return 'slider'
    case 'Table':
    case 'CollectionView':
    case 'ScrollView':
      return 'list'
    case 'Cell':
      return 'cell'
    case 'TabBar':
    case 'TabGroup':
      return 'tab'
    default:
      return 'other'
  }
}

const ACTIONABLE = new Set<UIElementRole>(['button', 'input', 'checkbox', 'switch', 'slider', 'tab', 'cell'])
const round4 = (n: number): number => Math.round(n * 10000) / 10000
/** Down, for a far edge: `x + width` must not reach past 1 by a rounding step. */
const floor4 = (n: number): number => Math.max(0, Math.floor(n * 10000 + 1e-9) / 10000)

export interface RawNode {
  type: string
  frame?: { x: number; y: number; width: number; height: number }
  identifier?: string
  label?: string
  placeholder?: string
  /** Text-input focus: the line's trailing flags carry `Keyboard Focused`. A bare `Focused` is not it — a focused
   *  button prints that too (`Selected, Focused` on a tab), and typing does not go there. */
  focused?: boolean
  /** A switch's `value`, `1` or `0`, and nothing for any other (a mixed one). The only value read: a field's echoes its
   *  placeholder, and text is not state. */
  on?: boolean
  /** The trailing `Selected` flag: a tab, a segment, a selected row. */
  selected?: boolean
}

const FRAME_RE = /\{\{(-?[\d.]+), (-?[\d.]+)\}, \{(-?[\d.]+), (-?[\d.]+)\}\}/
// Terminate quoted fields on the next field boundary, so a quote inside the
// value (e.g. label: 'Don't') does not truncate the match. A boundary is one of
// the fields that can follow — `placeholderValue` on a text field, `value`
// even though it isn't captured — or the end of the line, which may carry state
// flags first (`, Selected`, `, Focused`). Missing either let the lazy match run
// on to the line's last quote: a placeholder field's identifier came out as
// `email', placeholderValue: 'Email`, and a selected tab's label as nothing.
// A flag may be two capitalised words: `Keyboard Focused` is printed on a text field being typed into
// (iOS 26.5, measured), which a single-word pattern would have let the lazy match run past.
const TRAILING_FLAGS = String.raw`(?:, [A-Z][A-Za-z]*(?: [A-Z][A-Za-z]*)*)*$`
// `s`: a multi-line value continues onto the lines after its element's (`subtreeEntries`), so `.` must cross them.
const IDENTIFIER_RE = new RegExp(String.raw`, identifier: '(.*?)'(?=, label: |, placeholderValue: |, value: |${TRAILING_FLAGS})`, 's')
const LABEL_RE = new RegExp(String.raw`, label: '(.*?)'(?=, placeholderValue: |, value: |${TRAILING_FLAGS})`, 's')
// Kept after typing: measured, a field holding "abc" still prints `placeholderValue: 'Email', value: abc`. An
// empty field echoes the placeholder into `value` too, which is one reason `value` is not read here.
const PLACEHOLDER_RE = new RegExp(String.raw`, placeholderValue: '(.*?)'(?=, value: |${TRAILING_FLAGS})`, 's')
// Read from the flags at the end of the line only. Searching the whole line would take `label: 'Tap, Keyboard
// Focused'` for a flag; a quoted field ends in `'`, so the tail cannot reach into one.
const FLAG_TAIL_RE = new RegExp(TRAILING_FLAGS)
// Unquoted, so it runs to the flags or the end; only a toggle's 0 or 1 is read from it.
const TOGGLE_VALUE_RE = new RegExp(String.raw`, value: ([01])(?=${TRAILING_FLAGS})`)
const TOGGLES = new Set(['Switch', 'Toggle', 'CheckBox'])

function parseLine(line: string): RawNode | null {
  // Strip indentation + the root arrow, then take the type up to ", 0x<addr>".
  const m = /^\s*→?\s*(.+?), 0x[0-9a-fA-F]+/.exec(line)
  if (!m) return null
  const node: RawNode = { type: m[1] }

  const fm = FRAME_RE.exec(line)
  if (fm) {
    node.frame = { x: parseFloat(fm[1]), y: parseFloat(fm[2]), width: parseFloat(fm[3]), height: parseFloat(fm[4]) }
  }
  const im = IDENTIFIER_RE.exec(line)
  if (im) node.identifier = im[1]
  const lm = LABEL_RE.exec(line)
  if (lm) node.label = lm[1]
  const pm = PLACEHOLDER_RE.exec(line)
  if (pm && pm[1] !== '') node.placeholder = pm[1]
  const tail = FLAG_TAIL_RE.exec(line)?.[0] ?? ''
  const flags = tail.split(', ')
  if (flags.includes('Keyboard Focused')) node.focused = true
  if (flags.includes('Selected')) node.selected = true
  const value = TOGGLES.has(node.type) ? TOGGLE_VALUE_RE.exec(line)?.[1] : undefined
  if (value !== undefined) node.on = value === '1'
  return node
}

// An element's own line: indented, or the root's arrow, then its type and address. A multi-line value's continuation
// lines are printed as they are, from the first column (measured, iOS 26.5 Safari: `label: 'Top` then `Bottom', Focused`),
// so they cannot be read for an element by the address alone — a label can hold `StaticText, 0x1234, …` itself.
const ELEMENT_LINE_RE = /^(?: *→\s*| +)[A-Z][A-Za-z]*(?: \([^)\n]*\))?, 0x[0-9a-fA-F]+/

/**
 * The subtree's elements from `start`, each its own line joined to the lines a multi-line value continued onto, and
 * the index the subtree ends at. It ends at the **last** `Path to element:` (else the last `Query chain:`, else the
 * text's end): those sections follow every element, and a label can hold either line, so the first is not the end.
 * Ending at the first line without an address dropped every element after a multi-line label, the rest of the screen
 * included (Ice Cubes: 329 lines read as 12 elements).
 *
 * Not handled: a section a later Xcode might print between the elements and `Path to element:`. Its lines would join
 * the last element (an indented `Type, 0x…` line among them would read as one). None is printed on Xcode 26.6 or 27.1,
 * and telling a section's header from a label's line needs a format to tell them by.
 */
function subtreeEntries(lines: string[], start: number): { entries: string[]; end: number } {
  let end = lines.length
  const lastAt = (marker: string): number => {
    for (let i = lines.length - 1; i >= start; i--) if (lines[i]!.trimEnd() === marker) return i
    return -1
  }
  const tail = [lastAt('Path to element:'), lastAt('Query chain:')].find((i) => i >= 0)
  if (tail !== undefined) end = tail
  const entries: string[][] = []
  for (let i = start; i < end; i++) {
    const line = lines[i]!
    // The root is taken by its address alone: a body with no `Element subtree:` header may print it unindented.
    if (ELEMENT_LINE_RE.test(line) || (entries.length === 0 && /, 0x[0-9a-fA-F]+/.test(line))) entries.push([line])
    // A blank line inside a label is part of it; before the first element there is nothing to continue.
    else entries.at(-1)?.push(line)
  }
  // An entry ends in a quote, a flag or a value, so trailing whitespace is the gap before the tail, never a value's:
  // left on, it would stop the flags and the label's closing quote from reading as the end.
  return { entries: entries.map((e) => e.join('\n').replace(/\s+$/, '')), end }
}

const ORIENTATION_HEADER = /^TAPFLOW_INTERFACE_ORIENTATION (\d+)\r?\n/
const SYSTEM_ALERT_MARKER = '\nTAPFLOW_SYSTEM_ALERT\n'

/**
 * The SpringBoard alert the runner appends after the app's tree (a permission prompt, a sign-in), split off it. The
 * app's tree never holds one, and every other tool in #1095's benchmark taps it by name. Taken only when the section
 * after the last marker is an `Alert`'s debugDescription, so a label holding the marker's text is never an alert. An app
 * whose own alert text (a usage description) holds the marker and an `Alert` line can still split the real alert in two
 * and fail its own read: only the app under test can do that, to itself.
 */
export function splitSystemAlert(body: string): { body: string; alert?: string } {
  const normalized = body.replace(/\r\n/g, '\n')
  // The last marker an `Alert` line follows: a marker line inside the alert's own text, with no such line after it, would
  // otherwise be taken and leave SpringBoard's query chain in the app's body, which then reads as the wrong app.
  const at = [...normalized.matchAll(/\nTAPFLOW_SYSTEM_ALERT\n(?=Attributes: Alert, 0x[0-9a-fA-F]+)/g)].at(-1)?.index
  if (at === undefined) return { body }
  return { body: normalized.slice(0, at), alert: normalized.slice(at + SYSTEM_ALERT_MARKER.length) }
}

/**
 * The runner's first line (`TAPFLOW_INTERFACE_ORIENTATION <UIInterfaceOrientation>`) split off the tree, as the
 * clockwise turn that stands the app's interface up in the portrait framebuffer: landscape right — the home button on
 * the right, the device turned left — is 270, measured on an iPhone simulator. 0, an unknown value or no line (a
 * runner built before it) is no information. Split here rather than left to `parseTreeText`, whose fallback for a body
 * with no `Element subtree:` stops at the first line it cannot read and would return an empty tree.
 */
export function splitInterfaceTurn(text: string): { body: string; interfaceTurn?: 0 | 90 | 180 | 270 } {
  const m = ORIENTATION_HEADER.exec(text)
  if (!m) return { body: text }
  const body = text.slice(m[0].length)
  const turn = ({ 1: 0, 2: 180, 3: 270, 4: 90 } as const)[Number(m[1]) as 1 | 2 | 3 | 4]
  return turn === undefined ? { body } : { body, interfaceTurn: turn }
}

// Root Application line inside `Element subtree:`:
//   " →Application, 0x10580c2f0, pid: 73331, label: 'TheApp'"
//   " →Application, 0x10580c2f0, pid: 0"
//   " →Application, 0x10580c2f0, {{0.0, 0.0}, {402.0, 874.0}}, pid: 73331, label: 'TheApp'"
// Requiring `pid:` before any quoted field prevents a `label: '..., pid: 42'` from spoofing a live process.
const ROOT_APP_RE = /^\s*→?\s*Application,\s+0x[0-9a-fA-F]+\b/
const APP_PID_RE = /^\s*→?\s*Application,\s+0x[0-9a-fA-F]+(?:,\s*\{\{[^}]+\},\s*\{[^}]+\}\})?,\s*pid:\s*(-?\d+)(?:,|\s*$)/
// In `Query chain:` `Output: { ... }`, some Xcode versions omit the pointer on a `pid: 0` stub.
const OUTPUT_APP_PID_RE = /^Application,(?:\s+0x[0-9a-fA-F]+,)?(?:\s*\{\{[^}]+\},\s*\{[^}]+\}\},)?\s*pid:\s*(-?\d+)(?:,|\s*$)/
// The `Query chain:` root step XCTest prints for `XCUIApplication(bundleIdentifier:)`:
//   " →Find: Application 'io.cloudgrey.the-app'"         (Xcode 26/27 — see __fixtures__/the-app-tree.txt)
//   " →Find: Target Application 'io.cloudgrey.the-app'"  (older Xcode / target application)
const QUERY_APP_RE = /^\s*(?:[→↪]\uFE0E?)?\s*Find:\s+(?:Target\s+)?Application\s+'(.+)'\s*$/

export type TreeBodyRejection =
  | { kind: 'malformed' }
  | { kind: 'not-running' }
  | { kind: 'wrong-app'; actualBundleId: string }

export type TreeBodyValidation =
  | { ok: true; warnings: string[] }
  | { ok: false; rejection: TreeBodyRejection }

function nextNonEmptyIndex(lines: string[], from: number): number {
  for (let i = from; i < lines.length; i++) {
    if (lines[i]!.trim()) return i
  }
  return -1
}

type OutputClassification = 'live' | 'not-running' | 'unrecognized'

function classifyQueryOutput(lines: string[], outputIdx: number): { status: OutputClassification; warning?: string } {
  const outputLine = lines[outputIdx]!.trim()
  const inlineOutput = /^Output:\s*\{(.*)\}$/.exec(outputLine)
  if (inlineOutput) {
    const inner = inlineOutput[1]!.trim()
    if (!inner) return { status: 'not-running' }
    const outPid = OUTPUT_APP_PID_RE.exec(inner)
    if (!outPid) {
      return { status: 'unrecognized', warning: `unrecognized Query chain Output entry "${inner.slice(0, 120)}"` }
    }
    if (Number(outPid[1]) <= 0) return { status: 'not-running' }
    if (nextNonEmptyIndex(lines, outputIdx + 1) >= 0) {
      return { status: 'unrecognized', warning: 'unexpected trailing lines after Query chain Output' }
    }
    return { status: 'live' }
  }
  const unclosedInline = /^Output:\s*\{(.+)$/.exec(outputLine)
  if (unclosedInline) {
    const inner = unclosedInline[1]!.trim()
    const outPid = OUTPUT_APP_PID_RE.exec(inner)
    if (outPid && Number(outPid[1]) <= 0) return { status: 'not-running' }
    return { status: 'unrecognized', warning: `unclosed Query chain Output line "${outputLine.slice(0, 120)}"` }
  }
  if (/^Output:\s*\{$/.test(outputLine)) {
    const outLines: string[] = []
    let closeIdx = -1
    for (let j = outputIdx + 1; j < lines.length; j++) {
      const inner = lines[j]!.trim()
      if (inner === '}') {
        closeIdx = j
        break
      }
      if (inner) outLines.push(inner)
    }
    // Check all entries for positive evidence of pid <= 0 before falling back to unrecognized.
    let unrecognizedLine: string | undefined
    for (const l of outLines) {
      const outPid = OUTPUT_APP_PID_RE.exec(l)
      if (!outPid) {
        unrecognizedLine ??= l
        continue
      }
      if (Number(outPid[1]) <= 0) return { status: 'not-running' }
    }
    if (closeIdx < 0) {
      return { status: 'unrecognized', warning: 'unclosed Query chain Output block' }
    }
    if (outLines.length === 0) return { status: 'not-running' }
    if (unrecognizedLine !== undefined) {
      return { status: 'unrecognized', warning: `unrecognized Query chain Output entry "${unrecognizedLine.slice(0, 120)}"` }
    }
    if (nextNonEmptyIndex(lines, closeIdx + 1) >= 0) {
      return { status: 'unrecognized', warning: 'unexpected trailing lines after Query chain Output' }
    }
    return { status: 'live' }
  }
  return { status: 'unrecognized', warning: `unrecognized Query chain Output line "${outputLine.slice(0, 120)}"` }
}

/**
 * Guards `XCUIApplication.debugDescription` bodies (with any `TAPFLOW_INTERFACE_ORIENTATION` header already split
 * off) against invalid responses (#432) without rejecting future Xcode format changes:
 *
 * - Rejects bodies with no `Element subtree:` (and no bare root `Application` tree), classifying Xcode 26.6 / 27.1's
 *   bare `Query chain:` responses as `not-running` or `wrong-app`.
 * - When a subtree is present, rejects only on positive evidence of an invalid response: a root `Application` with
 *   `pid <= 0`, an empty or `pid <= 0` `Query chain:` `Output:`, or a recognized `Find:` naming a different bundle ID.
 * - When a section simply does not match the expected `debugDescription` format (missing `Query chain:`, unrecognized
 *   root `Application`, `Find:`, or `Output:` line), records a warning and accepts so a future Xcode wording tweak
 *   cannot break every iOS tree read or `launchApp` readiness poll.
 */
export function validateTreeBody(body: string, bundleId: string): TreeBodyValidation {
  const lines = body.split(/\r?\n/)
  const subtreeIdx = lines.findIndex((l) => l.trim() === 'Element subtree:')
  const warnings: string[] = []
  let subtreeStart: number

  if (subtreeIdx >= 0) {
    subtreeStart = subtreeIdx + 1
  } else {
    const firstIdx = nextNonEmptyIndex(lines, 0)
    if (firstIdx >= 0 && ROOT_APP_RE.test(lines[firstIdx]!)) {
      warnings.push('missing Element subtree header')
      subtreeStart = firstIdx
    } else {
      // Real XCTest output when an app is not installed, not running, backgrounded, or not yet found right after
      // launch is a bare `Query chain:` with no `Element subtree:` and no `Output:` (captured on Xcode 26.6 / 27.1).
      if (firstIdx < 0 || lines[firstIdx]!.trim() !== 'Query chain:') return { ok: false, rejection: { kind: 'malformed' } }
      const findIdx = nextNonEmptyIndex(lines, firstIdx + 1)
      const queryMatch = findIdx >= 0 ? QUERY_APP_RE.exec(lines[findIdx]!) : null
      if (!queryMatch) return { ok: false, rejection: { kind: 'malformed' } }
      const actualBundleId = queryMatch[1]!
      if (actualBundleId !== bundleId) return { ok: false, rejection: { kind: 'wrong-app', actualBundleId } }
      const nextIdx = nextNonEmptyIndex(lines, findIdx + 1)
      if (nextIdx >= 0 && classifyQueryOutput(lines, nextIdx).status !== 'not-running') {
        return { ok: false, rejection: { kind: 'malformed' } }
      }
      return { ok: false, rejection: { kind: 'not-running' } }
    }
  }

  // The same boundary as `parseTreeTextWithAspect`.
  const { entries, end: afterSubtreeIdx } = subtreeEntries(lines, subtreeStart)
  const rootLine = entries[0]?.split('\n')[0]

  let rootNotRunning = false
  if (rootLine === undefined) {
    warnings.push('missing root element in Element subtree')
  } else if (!ROOT_APP_RE.test(rootLine)) {
    warnings.push(`unrecognized root element line "${rootLine.trim().slice(0, 120)}"`)
  } else {
    const pidMatch = APP_PID_RE.exec(rootLine)
    if (!pidMatch) {
      warnings.push(`unrecognized root Application pid format "${rootLine.trim().slice(0, 120)}"`)
    } else if (Number(pidMatch[1]) <= 0) {
      rootNotRunning = true
    }
  }

  // Read the last `Query chain:` after the subtree ends so an element label inside the UI cannot shadow it.
  let queryChainIdx = -1
  for (let i = lines.length - 1; i >= afterSubtreeIdx; i--) {
    if (lines[i]!.trim() === 'Query chain:') {
      queryChainIdx = i
      break
    }
  }

  let outputNotRunning = false
  if (queryChainIdx < 0) {
    warnings.push('missing Query chain section')
  } else {
    const findIdx = nextNonEmptyIndex(lines, queryChainIdx + 1)
    if (findIdx < 0) {
      warnings.push('missing Find line in Query chain')
    } else {
      const findLine = lines[findIdx]!.trim()
      let outputIdx: number
      if (/^Output:/.test(findLine)) {
        warnings.push('missing Find line in Query chain')
        outputIdx = findIdx
      } else {
        const queryMatch = QUERY_APP_RE.exec(lines[findIdx]!)
        if (queryMatch) {
          const actualBundleId = queryMatch[1]!
          if (actualBundleId !== bundleId) return { ok: false, rejection: { kind: 'wrong-app', actualBundleId } }
        } else {
          warnings.push(`unrecognized Query chain Find line "${findLine.slice(0, 120)}"`)
        }
        outputIdx = nextNonEmptyIndex(lines, findIdx + 1)
      }

      if (outputIdx < 0) {
        warnings.push('missing Output block in Query chain')
      } else {
        const output = classifyQueryOutput(lines, outputIdx)
        if (output.status === 'not-running') {
          outputNotRunning = true
        } else if (output.warning) {
          warnings.push(output.warning)
        }
      }
    }
  }

  if (rootNotRunning || outputNotRunning) {
    return { ok: false, rejection: { kind: 'not-running' } }
  }

  return { ok: true, warnings }
}

export function parseTreeText(text: string): UIElement[] {
  return parseTreeTextWithAspect(text).elements
}

/** The tree's elements, the height ÷ width of the frame they were divided by (`UiTreeResponse.aspect`: the app's
 *  window, in its own upright interface, so no turn applies — or the largest framed node when no positive-size
 *  `Window` exists), whether any `Window` node was parsed (`hasWindow`), and whether a positive-size `Window` was
 *  found (`hasPositiveWindow`). */
export function parseTreeTextWithAspect(text: string, alert?: string): {
  elements: UIElement[]
  aspect?: number
  hasWindow: boolean
  hasPositiveWindow: boolean
} {
  const lines = text.split(/\r?\n/)
  const startIdx = lines.findIndex((l) => l.trim() === 'Element subtree:')

  const raw: RawNode[] = []
  for (const entry of subtreeEntries(lines, startIdx + 1).entries) {
    const node = parseLine(entry)
    if (node) raw.push(node)
  }

  // A SpringBoard alert is drawn over the same screen, its frames in the same points: divided by the app's window, and
  // listed after the app's elements so an `index` among the app's own stays what it was.
  const alertRaw: RawNode[] = []
  if (alert !== undefined) {
    const alertLines = alert.split(/\r?\n/)
    const alertStart = alertLines.findIndex((l) => l.trim() === 'Element subtree:')
    if (alertStart >= 0) {
      for (const entry of subtreeEntries(alertLines, alertStart + 1).entries) {
        const node = parseLine(entry)
        if (node) alertRaw.push(node)
      }
    }
  }

  return { ...elementsFromRaw(raw, alertRaw), hasWindow: raw.some((n) => n.type.startsWith('Window')) }
}

/**
 * `UIElement`s from the tree's nodes in the runner's order, divided by the app's window: the runner's parse and the app
 * observer's snapshot (`observerTree.ts`) both end here, so the two cannot differ in what they keep or how they place it.
 */
export function elementsFromRaw(raw: RawNode[], alertRaw: RawNode[] = []): {
  elements: UIElement[]
  aspect?: number
  hasPositiveWindow: boolean
} {
  // Screen size = the first positive-size Window frame (normalization basis, same coordinate
  // space as the tap path). Fall back to the largest positive-size frame if no positive-size Window is found.
  const windowFrame = raw.find((n) => n.type.startsWith('Window') && n.frame && n.frame.width > 0 && n.frame.height > 0)?.frame
  const hasPositiveWindow = windowFrame !== undefined
  const basis = windowFrame ?? raw.reduce<RawNode['frame']>((max, n) => {
    if (!n.frame || n.frame.width <= 0 || n.frame.height <= 0) return max
    const area = n.frame.width * n.frame.height
    return !max || area > max.width * max.height ? n.frame : max
  }, undefined)
  if (!basis || basis.width <= 0 || basis.height <= 0) return { elements: [], hasPositiveWindow: false }

  const elements: UIElement[] = []
  // An element the app lists twice is listed once (#1499): React Native puts each text in the tree a second time, as a
  // child with the same frame and label. No selector but `index` told the two apart, and none can tell the runner which
  // one it meant, so `reach` tied them and every tap on the text failed. Only an exact repeat of every field sent is
  // dropped: a web link's Link and StaticText share a label and a frame and differ by role (#1420).
  const seen = new Set<string>()
  for (const node of [...raw, ...alertRaw]) {
    if (!node.frame || node.frame.width <= 0 || node.frame.height <= 0) continue
    const role = toRole(node.type)
    const label = node.label ?? ''
    // Skip pure structural containers with no label and no actionable role.
    if (!ACTIONABLE.has(role) && label === '' && !node.identifier) continue

    // Clipped to the screen, as the Android agent does: a node partly scrolled or animated out would otherwise
    // carry a frame outside 0–1, and every consumer refuses the whole tree for one such element. A node wholly
    // off the screen is dropped — nothing can tap it.
    const x1 = Math.max(0, (node.frame.x - basis.x) / basis.width)
    const y1 = Math.max(0, (node.frame.y - basis.y) / basis.height)
    const x2 = Math.min(1, (node.frame.x + node.frame.width - basis.x) / basis.width)
    const y2 = Math.min(1, (node.frame.y + node.frame.height - basis.y) / basis.height)
    if (x2 <= x1 || y2 <= y1) continue
    const element: UIElement = {
      role,
      label,
      // The far edge is rounded down, so rounding can never carry x + width past 1 — the consumers compare exactly.
      frame: { x: round4(x1), y: round4(y1), width: floor4(x2 - round4(x1)), height: floor4(y2 - round4(y1)) },
      enabled: true, // debugDescription does not expose enabled; default true (Open Q9)
    }
    if (node.identifier) element.identifier = node.identifier
    if (node.placeholder) element.placeholder = node.placeholder
    element.rawRole = node.type
    // Stated on every input so that a missing value means "unknown" (see `UIElement.secure`).
    if (role === 'input') element.secure = node.type === 'SecureTextField'
    if (node.focused && role === 'input') element.focused = true
    if (node.on !== undefined) element.checked = node.on
    if (node.selected) element.selected = true
    const key = JSON.stringify(element)
    if (seen.has(key)) continue
    seen.add(key)
    elements.push(element)
  }
  return { elements, aspect: basis.height / basis.width, hasPositiveWindow }
}
