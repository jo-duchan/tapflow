import type { UIElement, UIElementRole } from '@tapflowio/agent-core'
import { PlatformError } from '@tapflowio/agent-core'

// Ordered: first match wins. Composite names (ToggleButton, RadioButton,
// AutoCompleteTextView, ImageButton) must hit their specific role before the
// generic Button/TextView/Image substrings.
const ROLE_RULES: Array<[RegExp, UIElementRole]> = [
  [/EditText|AutoCompleteTextView|SearchView/, 'input'],
  [/CheckBox|CheckedTextView|RadioButton/, 'checkbox'],
  [/Switch|Toggle/, 'switch'],
  [/SeekBar|RatingBar/, 'slider'],
  [/TabWidget|TabLayout|TabView/, 'tab'],
  [/Button/, 'button'],
  [/Image/, 'image'],
  [/RecyclerView|ListView|GridView|ScrollView|ViewPager/, 'list'],
  [/TextView/, 'text'],
]

export function toRole(className: string): UIElementRole {
  for (const [re, role] of ROLE_RULES) {
    if (re.test(className)) return role
  }
  return 'other'
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

export interface RawNode {
  attrs: Record<string, string>
  bounds: { x1: number; y1: number; x2: number; y2: number } | null
  /** Index of the node this one is in, -1 at the top. */
  parent: number
  /** Index after the last node inside this one: nodes come in document order, so what it holds is `i + 1` to `end`. */
  end: number
}

function parseBounds(v: string | undefined): RawNode['bounds'] {
  const m = v?.match(/^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/)
  if (!m) return null
  return { x1: Number(m[1]), y1: Number(m[2]), x2: Number(m[3]), y2: Number(m[4]) }
}

const round4 = (n: number): number => Math.round(n * 10000) / 10000

// The window's own decor. Android gives almost every view an id, the framework's included, so "an id keeps a
// node" would otherwise put these full-width layers in every tree — noise for an agent reading it, and nothing a
// flow selects. Only these: `android:id/` as a whole also covers real targets such as `android:id/progress`.
export const DECOR_IDS = new Set(['android:id/content', 'android:id/statusBarBackground', 'android:id/navigationBarBackground'])
/** Down, for a far edge: `x + width` must not reach past 1 by a rounding step. Same rule as the iOS parser. */
const floor4 = (n: number): number => Math.max(0, Math.floor(n * 10000 + 1e-9) / 10000)

const CLICKS = (a: Record<string, string>): boolean => a['clickable'] === 'true' || a['long-clickable'] === 'true'

/**
 * The node whose text titles the row that the unnamed switch or checkbox at `i` belongs to, or undefined. Its row is
 * itself when it takes the touch or holds the text (a Compose `toggleable`, and a `selectable` that is selected, which
 * takes none any more), else the nearest node that takes one (a settings row, whose switch does not). Only a row that is for this one control: another thing to press, check, scroll or type into inside it and
 * the text may be about that (an alarm's card opens the alarm, and has its own switch).
 */
export function rowTitle(nodes: readonly RawNode[], i: number): number | undefined {
  let row = i
  const texts = (n: RawNode) => !!n.attrs['text']?.trim()
  if (!CLICKS(nodes[i]!.attrs) && !nodes.slice(i + 1, nodes[i]!.end).some(texts)) {
    do row = nodes[row]!.parent
    while (row >= 0 && !CLICKS(nodes[row]!.attrs))
    if (row < 0 || nodes[row]!.attrs['checkable'] === 'true') return undefined
  }
  // What scrolls is a screen or a list, not a row, and its first text a heading.
  if (nodes[row]!.attrs['scrollable'] === 'true') return undefined
  let title: number | undefined
  for (let k = row + 1; k < nodes[row]!.end; k++) {
    if (k === i) continue
    const a = nodes[k]!.attrs
    if (CLICKS(a) || a['checkable'] === 'true' || a['scrollable'] === 'true' || a['password'] === 'true' || toRole(a['class'] ?? '') === 'input') return undefined
    if (title === undefined && texts(nodes[k]!)) title = k
  }
  // A dump leaves out what is off the screen, and a settings row without its title would go by its summary. Only the
  // framework's id says which text is one: elsewhere this is the first text of the row that shows.
  return title !== undefined && nodes[title]!.attrs['resource-id'] !== 'android:id/summary' ? title : undefined
}

/**
 * Whether the dump's root is a window floating over the screen rather than the screen: a dialog in front (measured,
 * Pixel_9_tapflow Android 14: an AlertDialog's dump has the dialog's frame `[28,955][1052,1469]` as its root, on a
 * 1080×2424 screen). Normalised by that root, the dialog's OK read 0.916 high where it was drawn at 0.556, so a flow's
 * `tapOn "OK"` pressed below the dialog. The caller then passes the screen's size.
 */
export function dumpRootFloats(xml: string): boolean {
  const first = /<node\b[^>]*?\bbounds="([^"]*)"/.exec(xml)
  const b = parseBounds(first?.[1])
  return b !== null && (b.x1 > 0 || b.y1 > 0)
}

export function parseUiAutomatorDump(xml: string, screen?: { width: number; height: number } | null): UIElement[] {
  return parseUiAutomatorTree(xml, screen).elements
}

/** The dump's elements, and the height ÷ width of the size their frames are fractions of (`UiTreeResponse.aspect`). */
export function parseUiAutomatorTree(xml: string, screen?: { width: number; height: number } | null): { elements: UIElement[]; aspect?: number } {
  if (!xml.includes('<hierarchy')) {
    throw new PlatformError(`uiautomator dump did not return a UI hierarchy: ${xml.slice(0, 200).trim() || '(empty output)'}`)
  }

  const nodes: RawNode[] = []
  const open: number[] = []
  let nested = true
  for (const tag of xml.matchAll(/<node\b([^>]*?)(\/?)>|<\/node>/g)) {
    if (tag[1] === undefined) {
      const closed = open.pop()
      if (closed === undefined) nested = false
      else nodes[closed]!.end = nodes.length
      continue
    }
    const attrs: Record<string, string> = {}
    for (const a of tag[1].matchAll(/([\w-]+)="([^"]*)"/g)) {
      attrs[a[1]] = decodeEntities(a[2])
    }
    if (!tag[2]) open.push(nodes.length)
    nodes.push({ attrs, bounds: parseBounds(attrs['bounds']), parent: open.at(tag[2] ? -1 : -2) ?? -1, end: nodes.length + 1 })
  }
  // Tags that do not pair up (a dump cut short) say nothing sure about what is inside what.
  if (open.length > 0) nested = false
  if (nodes.length === 0) return { elements: [] }

  // The root node spans the current display, so dumps normalize correctly in
  // any orientation without a separate `wm size` round-trip — unless a window floats over it (`dumpRootFloats`), when
  // the caller's screen size is used. Fall back to the max extents when the root reports a degenerate frame.
  // Only a size the root fits in: one read across a turn would clip the dump (pre-PR review).
  const root = nodes[0].bounds
  const floats = screen && root && (root.x1 > 0 || root.y1 > 0) && root.x2 <= screen.width && root.y2 <= screen.height
  let width = floats ? screen.width : nodes[0].bounds?.x2 ?? 0
  let height = floats ? screen.height : nodes[0].bounds?.y2 ?? 0
  if (width <= 0 || height <= 0) {
    for (const n of nodes) {
      if (!n.bounds) continue
      width = Math.max(width, n.bounds.x2)
      height = Math.max(height, n.bounds.y2)
    }
  }
  if (width <= 0 || height <= 0) {
    throw new PlatformError('uiautomator dump contains no usable bounds')
  }

  const elements: UIElement[] = []
  const kept = new Map<number, UIElement>()
  for (const [i, { attrs, bounds }] of nodes.entries()) {
    if (!bounds) continue
    // Clip to the display so partially scrolled-out nodes (negative or
    // beyond-screen bounds) never break the 0-1 normalized contract;
    // fully off-screen nodes are dropped.
    const x1 = Math.max(0, bounds.x1)
    const y1 = Math.max(0, bounds.y1)
    const x2 = Math.min(width, bounds.x2)
    const y2 = Math.min(height, bounds.y2)
    if (x2 <= x1 || y2 <= y1) continue

    const label = attrs['text'] || attrs['content-desc'] || ''
    // `Reach.java`'s `kept` is this rule on the device: change both, or a node only this one keeps cannot be pressed.
    const interactive =
      attrs['clickable'] === 'true' ||
      attrs['long-clickable'] === 'true' ||
      attrs['checkable'] === 'true' ||
      attrs['scrollable'] === 'true'
    // An id keeps a node, as it does on iOS: whoever named it can select it, and a selector by `id` must find
    // it. Without this a node that is neither clickable nor labelled was dropped even when the app named it —
    // measured on a Compose `SeekBar` and on a selected navigation item, which stops being clickable.
    const id = attrs['resource-id'] ?? ''
    // A password field is kept whatever else it lacks: whether typed text may be written down depends on finding it,
    // and a Compose field with no click semantics, no text and no test tag would otherwise drop out like the SeekBar.
    const password = attrs['password'] === 'true'
    if (!interactive && !password && label === '' && (id === '' || DECOR_IDS.has(id))) continue

    const className = attrs['class'] ?? ''
    const element: UIElement = {
      role: toRole(className),
      label,
      // The far edge is rounded down from the rounded near one, so x + width never passes 1: every consumer refuses
      // the whole tree for one element outside 0–1, and a node flush with the bottom edge (the navigation bar's
      // background, 2337/2400) rounded to 1.0001.
      frame: {
        x: round4(x1 / width),
        y: round4(y1 / height),
        width: floor4(x2 / width - round4(x1 / width)),
        height: floor4(y2 / height - round4(y1 / height)),
      },
      enabled: attrs['enabled'] !== 'false',
    }
    if (id) element.identifier = id
    if (className) element.rawRole = className
    // Stated on every input so a missing value means "unknown" (see `UIElement.secure`), and on any node that says it
    // is a password whatever its class.
    if (element.role === 'input' || password) element.secure = password
    if (element.role === 'input' || password) {
      // Only an input, or a node that says it is a password field: a WebView or Compose host view reports `focused` alongside the field inside it, and a button
      // takes focus once a key event leaves touch mode. Neither is where typing goes.
      if (attrs['focused'] === 'true') element.focused = true
    }
    // What a tap on a switch, a checkbox or a tab changed, where nothing else in the tree does (#1125). Off is said only of
    // a node that can be checked: `checked="false"` is on every node, a label's too. A checkbox in between (mixed) reads
    // as off, since the dump has no third value.
    if (attrs['checked'] === 'true') element.checked = true
    else if (attrs['checkable'] === 'true') element.checked = false
    if (attrs['selected'] === 'true') element.selected = true
    elements.push(element)
    kept.set(i, element)
  }
  for (const [i, element] of kept) {
    if (!nested || element.checked === undefined || element.label !== '') continue
    // Chosen among all the row's nodes, then dropped if it is off the screen: the next text would be the row's summary.
    const title = rowTitle(nodes, i)
    if (title !== undefined && kept.has(title)) element.rowLabel = nodes[title]!.attrs['text']
  }
  return { elements, aspect: height / width }
}
