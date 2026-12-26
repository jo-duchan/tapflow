import type { UIElement } from '@tapflowio/agent-core'
import { elementsFromRaw, type RawNode } from './xcuiTree.js'

/**
 * The app observer's UI tree (#1505) as the runner's `UIElement`s. app-observer.m answers XCUITest's own snapshot
 * (`_accessibilityUserTestingSnapshotWithOptions:`, asked as XCTest's client), one node per element in the order the
 * runner's debugDescription lists them; this turns each into the runner's `RawNode` and both go through
 * `elementsFromRaw`. The rules below are what made the two identical, element for element, on 19 screens of 11 apps
 * (iOS 26.5, 2,474 elements; the plan for #1505 has the method) — each was checked against the runner, not reasoned.
 */

/** `XCUIElementType`, by its raw value: attribute 5058 carries UIKit's automation type in this numbering. */
const ELEMENT_TYPES = (
  'Any Other Application Group Window Sheet Drawer Alert Dialog Button RadioButton RadioGroup CheckBox ' +
  'DisclosureTriangle PopUpButton ComboBox MenuButton ToolbarButton Popover Keyboard Key NavigationBar TabBar TabGroup ' +
  'Toolbar StatusBar Table TableRow TableColumn Outline OutlineRow Browser CollectionView Slider PageIndicator ' +
  'ProgressIndicator ActivityIndicator SegmentedControl Picker PickerWheel Switch Toggle Link Image Icon SearchField ' +
  'ScrollView ScrollBar StaticText TextField SecureTextField DatePicker TextView Menu MenuItem MenuBar MenuBarItem Map ' +
  'WebView IncrementArrow DecrementArrow Timeline RatingIndicator ValueIndicator SplitGroup Splitter RelevanceIndicator ' +
  'ColorWell HelpTag Matte DockItem Ruler RulerMarker Grid LevelIndicator Cell LayoutArea LayoutItem Handle Stepper Tab ' +
  'TouchBar StatusItem'
).split(' ')

const TRAIT_BUTTON = 1 << 0
const TRAIT_SELECTED = 1 << 3
/** The trait the runner prints as `Keyboard Focused` (bit 21; measured on the fields it flagged, and on none else). */
const TRAIT_KEYBOARD_FOCUSED = 1 << 21
/** Types XCTest reports as a button when the element carries the button trait (measured: a tappable label, a key). */
const BUTTON_WHEN_TRAITED = new Set(['StaticText', 'Key', 'PopUpButton'])
const TOGGLES = new Set(['Switch', 'Toggle', 'CheckBox'])

export interface ObserverTreeNode {
  /** Depth (0 is the application). Not read: the runner's elements are listed in this order, flat. */
  d?: number
  /** Attribute 5058. */
  y?: number
  /** Traits, low 32 bits. */
  t?: number
  /** Frame in screen points. */
  f?: number[]
  l?: string
  i?: string
  p?: string
  /** A switch's value, `'0'` or `'1'`. */
  v?: string
  /** 1 on a node standing for content another process draws (a web view's page): the snapshot does not hold it. */
  r?: number
}

/** The element type the runner would print for a node. */
export function elementType(node: ObserverTreeNode): string {
  const n = node.y
  let name = typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < ELEMENT_TYPES.length ? ELEMENT_TYPES[n]! : 'Other'
  // UIKit numbers its two top levels on their own: 1 is the application and 2 a window (2,008 of 2,008 nodes measured
  // against the runner; every other value is `XCUIElementType`'s).
  if (n === 1) name = 'Application'
  if (n === 2) name = 'Window'
  if (name === 'Any') name = 'Other'
  if (((node.t ?? 0) & TRAIT_BUTTON) !== 0 && BUTTON_WHEN_TRAITED.has(name)) name = 'Button'
  return name
}

/** The runner's parse turns every CRLF of its body into LF (`splitSystemAlert`), labels included: Ice Cubes' server
 *  descriptions carry CRLF in the snapshot and LF in the runner's tree. */
const lines = (v: string): string => v.replace(/\r\n/g, '\n')

/**
 * debugDescription prints a frame to a tenth of a point, and the runner's frames are read from that print. `toFixed`
 * rounds as printf does except on an exact tie, which printf rounds to even (`%.1f` of 27.25 is 27.2, `toFixed` 27.3).
 * In binary only a quarter point can be an exact tie at a tenth: x.25 and x.75.
 */
export function tenth(v: number): number {
  const a = Math.abs(v)
  if (Number.isInteger(a * 4) && !Number.isInteger(a * 2)) {
    const below = Math.floor(a * 10)
    const even = below % 2 === 0 ? below : below + 1
    return Math.sign(v) * even / 10
  }
  return Number(v.toFixed(1))
}

function rawOf(node: ObserverTreeNode): RawNode {
  const type = elementType(node)
  const raw: RawNode = { type }
  const f = node.f
  // The runner prints the application with no frame (Xcode 26.6 and 27.1), so the element it would make is never listed.
  if (type !== 'Application' && Array.isArray(f) && f.length === 4 && f.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    raw.frame = { x: tenth(f[0]!), y: tenth(f[1]!), width: tenth(f[2]!), height: tenth(f[3]!) }
  }
  if (typeof node.i === 'string' && node.i !== '') raw.identifier = lines(node.i)
  if (typeof node.l === 'string') raw.label = lines(node.l)
  if (typeof node.p === 'string' && node.p !== '') raw.placeholder = lines(node.p)
  const traits = typeof node.t === 'number' ? node.t : 0
  if ((traits & TRAIT_KEYBOARD_FOCUSED) !== 0) raw.focused = true
  if ((traits & TRAIT_SELECTED) !== 0) raw.selected = true
  if (TOGGLES.has(type) && (node.v === '1' || node.v === '0')) raw.on = node.v === '1'
  return raw
}

/** `UiTreeResponse.interfaceTurn` from the scene's `UIInterfaceOrientation`, as the runner's header gives it. */
export function turnOfOrientation(orientation: unknown): 0 | 90 | 180 | 270 | undefined {
  if (typeof orientation !== 'number') return undefined
  return ({ 1: 0, 2: 180, 3: 270, 4: 90 } as const)[orientation as 1 | 2 | 3 | 4]
}

/**
 * The elements, or undefined when the nodes are not a tree to answer with: not a list, or no window to divide by (the
 * runner's read would be refused as "not readable yet" there too, and reading it decides).
 */
export function observerTreeElements(nodes: unknown): { elements: UIElement[]; aspect: number } | undefined {
  if (!Array.isArray(nodes)) return undefined
  const list = nodes.filter((n): n is ObserverTreeNode => typeof n === 'object' && n !== null)
  const raw = list.map(rawOf)
  const window = raw.find((n) => n.type === 'Window' && n.frame && n.frame.width > 0 && n.frame.height > 0)?.frame
  if (!window) return undefined
  // Content another process draws, in view: the runner lists it and this cannot. One out of view (a web view in a tab
  // not shown) the runner does not list either (measured on both samples' tabs after the web tab was opened).
  // One with no frame to place is taken as in view.
  if (list.some((n, i) => n.r === 1 && (!raw[i]!.frame || overlaps(raw[i]!.frame, window)))) return undefined
  const { elements, aspect, hasPositiveWindow } = elementsFromRaw(raw)
  if (!hasPositiveWindow || aspect === undefined) return undefined
  return { elements, aspect }
}

function overlaps(a: RawNode['frame'], b: NonNullable<RawNode['frame']>): boolean {
  if (!a) return false
  return Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y)
}

/**
 * The iOS versions the mapping was checked against the runner on (`scripts/ios-tree-parity.mjs`): 17 (17.4), 18 (18.5)
 * and 26 (26.5) with Xcode 26.6, and 27 (27.0) with Xcode 27.1. A type number, a trait bit or the requesting client can
 * move with a runtime, and nothing on the device would say so, so a version not checked (a future one) is read by the
 * runner until the parity run passes on it and it is added here.
 */
const TREE_IN_APP_MAJORS = new Set([17, 18, 26, 27])

export function treeInAppSupported(osVersion: string | undefined): boolean {
  const m = osVersion?.match(/^iOS (\d+)\./)
  return m !== null && m !== undefined && TREE_IN_APP_MAJORS.has(Number(m[1]))
}
