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

interface RawNode {
  type: string
  frame?: { x: number; y: number; width: number; height: number }
  identifier?: string
  label?: string
  placeholder?: string
  /** Text-input focus: the line's trailing flags carry `Keyboard Focused`. A bare `Focused` is not it — a focused
   *  button prints that too (`Selected, Focused` on a tab), and typing does not go there. */
  focused?: boolean
  /** A switch's `value: 1` (its `0`/`1` is the only value read: a field's echoes its placeholder, and text is not state). */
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
const IDENTIFIER_RE = new RegExp(String.raw`, identifier: '(.*?)'(?=, label: |, placeholderValue: |, value: |${TRAILING_FLAGS})`)
const LABEL_RE = new RegExp(String.raw`, label: '(.*?)'(?=, placeholderValue: |, value: |${TRAILING_FLAGS})`)
// Kept after typing: measured, a field holding "abc" still prints `placeholderValue: 'Email', value: abc`. An
// empty field echoes the placeholder into `value` too, which is one reason `value` is not read here.
const PLACEHOLDER_RE = new RegExp(String.raw`, placeholderValue: '(.*?)'(?=, value: |${TRAILING_FLAGS})`)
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
  if (TOGGLES.has(node.type) && TOGGLE_VALUE_RE.exec(line)?.[1] === '1') node.on = true
  return node
}

const ORIENTATION_HEADER = /^TAPFLOW_INTERFACE_ORIENTATION (\d+)\r?\n/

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

function nextNonEmptyIndex(lines: string[], from: number): number {
  for (let i = from; i < lines.length; i++) {
    if (lines[i]!.trim()) return i
  }
  return -1
}

function classifyQueryOutput(lines: string[], outputIdx: number): 'live' | 'not-running' | 'malformed' {
  const outputLine = lines[outputIdx]!.trim()
  const inlineOutput = /^Output:\s*\{(.*)\}$/.exec(outputLine)
  if (inlineOutput) {
    if (nextNonEmptyIndex(lines, outputIdx + 1) >= 0) return 'malformed'
    const inner = inlineOutput[1]!.trim()
    if (!inner) return 'not-running'
    const outPid = OUTPUT_APP_PID_RE.exec(inner)
    if (!outPid) return 'malformed'
    return Number(outPid[1]) <= 0 ? 'not-running' : 'live'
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
    if (closeIdx < 0 || nextNonEmptyIndex(lines, closeIdx + 1) >= 0) return 'malformed'
    if (outLines.length === 0) return 'not-running'
    const pids: number[] = []
    for (const l of outLines) {
      const outPid = OUTPUT_APP_PID_RE.exec(l)
      if (!outPid) return 'malformed'
      pids.push(Number(outPid[1]))
    }
    return pids.some((p) => p <= 0) ? 'not-running' : 'live'
  }
  return 'malformed'
}

/**
 * Verifies that an `XCUIApplication.debugDescription` body (with any `TAPFLOW_INTERFACE_ORIENTATION` header already
 * split off) describes a running instance of `bundleId`, not garbage, a stopped/not-found app (a bare `Query chain:`
 * with no element subtree, a `pid: 0` stub, or an empty `Output: {}`), a truncated response, or a different app's
 * tree (#432).
 *
 * Returns `null` when the header, root `Application` pid, and `Query chain:` (including a complete `Output:` with a
 * recognized live `Application`) all check out, or the reason it failed. Callers also check `hasPositiveWindow` from
 * `parseTreeTextWithAspect` so a genuinely empty screen (a visible `Window` with no accessible controls) returns `[]`,
 * while a starting or backgrounded process with no window is still rejected even if another node carries a frame.
 */
export function validateTreeBody(body: string, bundleId: string): TreeBodyRejection | null {
  const lines = body.split(/\r?\n/)
  const subtreeIdx = lines.findIndex((l) => l.trim() === 'Element subtree:')
  if (subtreeIdx < 0) {
    // Real XCTest output when an app is not installed, not running, backgrounded, or not yet found right after
    // launch is a bare `Query chain:` with no `Element subtree:` and no `Output:` (captured on Xcode 26.6 / 27.1).
    const firstIdx = nextNonEmptyIndex(lines, 0)
    if (firstIdx < 0 || lines[firstIdx]!.trim() !== 'Query chain:') return { kind: 'malformed' }
    const findIdx = nextNonEmptyIndex(lines, firstIdx + 1)
    const queryMatch = findIdx >= 0 ? QUERY_APP_RE.exec(lines[findIdx]!) : null
    if (!queryMatch) return { kind: 'malformed' }
    const nextIdx = nextNonEmptyIndex(lines, findIdx + 1)
    if (nextIdx >= 0 && classifyQueryOutput(lines, nextIdx) !== 'not-running') return { kind: 'malformed' }
    const actualBundleId = queryMatch[1]!
    if (actualBundleId !== bundleId) return { kind: 'wrong-app', actualBundleId }
    return { kind: 'not-running' }
  }

  // Walk the subtree using the exact same element-line boundary as `parseTreeTextWithAspect`.
  let rootLine: string | undefined
  let afterSubtreeIdx = lines.length
  for (let i = subtreeIdx + 1; i < lines.length; i++) {
    const line = lines[i]!
    if (!line.trim()) continue
    if (!/, 0x[0-9a-fA-F]+/.test(line)) {
      afterSubtreeIdx = i
      break
    }
    if (rootLine === undefined) rootLine = line
  }
  if (!rootLine || !ROOT_APP_RE.test(rootLine)) return { kind: 'malformed' }

  // Read the last `Query chain:` after the subtree ends so an element label inside the UI cannot shadow it.
  let queryChainIdx = -1
  for (let i = lines.length - 1; i >= afterSubtreeIdx; i--) {
    if (lines[i]!.trim() === 'Query chain:') {
      queryChainIdx = i
      break
    }
  }
  if (queryChainIdx < 0) return { kind: 'malformed' }

  const findIdx = nextNonEmptyIndex(lines, queryChainIdx + 1)
  const queryMatch = findIdx >= 0 ? QUERY_APP_RE.exec(lines[findIdx]!) : null
  if (!queryMatch) return { kind: 'malformed' }
  const actualBundleId = queryMatch[1]!
  if (actualBundleId !== bundleId) return { kind: 'wrong-app', actualBundleId }

  // Require a complete `Output: { ... }` following `Find:` with a recognized live `Application` (`pid > 0`),
  // rejecting truncated responses, malformed inline `Output:`, non-Application outputs, and `pid: 0` / empty sets.
  const outputIdx = nextNonEmptyIndex(lines, findIdx + 1)
  if (outputIdx < 0) return { kind: 'malformed' }

  const outputStatus = classifyQueryOutput(lines, outputIdx)
  if (outputStatus === 'malformed') return { kind: 'malformed' }
  if (outputStatus === 'not-running') return { kind: 'not-running' }

  // Root Application must belong to a live process (`pid > 0`); XCTest reports `pid: 0` when the app is not running.
  const pidMatch = APP_PID_RE.exec(rootLine)
  if (!pidMatch || Number(pidMatch[1]) <= 0) return { kind: 'not-running' }

  return null
}

export function parseTreeText(text: string): UIElement[] {
  return parseTreeTextWithAspect(text).elements
}

/** The tree's elements, the height ÷ width of the frame they were divided by (`UiTreeResponse.aspect`: the app's
 *  window, in its own upright interface, so no turn applies — or the largest framed node when no positive-size
 *  `Window` exists), and whether a positive-size `Window` was found (`hasPositiveWindow`). */
export function parseTreeTextWithAspect(text: string): { elements: UIElement[]; aspect?: number; hasPositiveWindow: boolean } {
  const lines = text.split(/\r?\n/)
  const startIdx = lines.findIndex((l) => l.trim() === 'Element subtree:')
  const bodyLines = startIdx >= 0 ? lines.slice(startIdx + 1) : lines

  const raw: RawNode[] = []
  for (const line of bodyLines) {
    if (!line.trim()) continue
    // debugDescription ends with sections like "Path to element:" / "Query chain:".
    if (!/, 0x[0-9a-fA-F]+/.test(line)) break
    const node = parseLine(line)
    if (node) raw.push(node)
  }

  // Screen size = the first positive-size Window frame (normalization basis, same coordinate
  // space as the tap path). Fall back to the largest frame if no positive-size Window is found.
  const windowFrame = raw.find((n) => n.type.startsWith('Window') && n.frame && n.frame.width > 0 && n.frame.height > 0)?.frame
  const hasPositiveWindow = windowFrame !== undefined
  const basis = windowFrame ?? raw.reduce<RawNode['frame']>((max, n) => {
    if (!n.frame) return max
    const area = n.frame.width * n.frame.height
    return !max || area > max.width * max.height ? n.frame : max
  }, undefined)
  if (!basis || basis.width <= 0 || basis.height <= 0) return { elements: [], hasPositiveWindow: false }

  const elements: UIElement[] = []
  for (const node of raw) {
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
    if (node.on) element.checked = true
    if (node.selected) element.selected = true
    elements.push(element)
  }
  return { elements, aspect: basis.height / basis.width, hasPositiveWindow }
}
