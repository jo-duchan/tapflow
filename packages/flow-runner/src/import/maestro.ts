import { readFileSync } from 'fs'
import path from 'path'
import { LineCounter, isMap, isPair, isScalar, isSeq, parseAllDocuments, visit, type Document, type Node, type YAMLMap } from 'yaml'
import { compactLaunchOptions, launchOptionsProblem, type LaunchOptions } from '@tapflowio/protocol/launch'
import type { Flow, Selector, Step } from '../schema.js'
import { stepValue } from '../capture/yaml.js'
import type { GapReason, ImportCallSite, ImportItem, ImportOrigin, ImportReport } from './report.js'

/**
 * Converts a Maestro flow into a tapflow flow and a report of everything it could not carry over (#1094).
 *
 * **A flow that cannot be carried over whole gets no flow file.** A flow with a command dropped can pass without the
 * assertion that command made. So every command without a tapflow step is a `gap` in the report, with its file, line
 * and source text, and an AI agent fills it later over MCP. A command or option a tapflow step covers in its own way is
 * `removed`, with a detail saying how, so the report still says it was there. `waitForAnimationToEnd` is one: tapflow
 * reads the screen again until a selector matches, and a tap waits for its element to stop moving, but an assertion
 * can still match text shown mid-animation that Maestro would have waited past.
 *
 * A converted step aims never to pass where Maestro's command would have failed. Where the two match or wait
 * differently, the conversion is made stricter, so a difference fails on replay, or the command is a gap. The known
 * exceptions, accepted and documented in flows.md, are each selector's own wait, `scrollUntilVisible` stopping at
 * an element cut off at an edge, and `checked` read from the switch a row's title or id leads to (`takeChecked`).
 *
 * Maestro is read, not run: `runFlow` subflows and a `repeat` with a fixed count are inlined, and `${NAME}` is
 * substituted here, once. Typed text is the exception: `inputText: ${NAME}` becomes a secret, so a password never
 * lands in the flow or the report.
 */

export interface MaestroImportOptions {
  /** `${NAME}` values, as Maestro's `-e`. A flow's own `env` wins over them, as it does in Maestro. */
  env?: Record<string, string>
  /** Injected for tests; defaults to reading from disk. */
  readFile?: (file: string) => string
  /**
   * The directory file names in the report are relative to, and that relative names are read against. A subflow
   * named by an absolute path is reported relative to it too, so no one's home directory lands in a report.
   */
  root?: string
}

export interface MaestroImport {
  report: ImportReport
  /** The converted flow, only when the report is complete. */
  flow?: Flow
}

class Gap extends Error {
  constructor(readonly reason: GapReason, message: string) {
    super(message)
  }
}

interface Source {
  file: string
  /** The import's root, so a gap's text names a subflow the way the report does. */
  root: string
  text: string
  lines: LineCounter
  header?: { map: YAMLMap; doc: Document }
  commands?: { node: Node; doc: Document }
}

/**
 * What a `${NAME}` stands for. Its value is substituted into most fields; typed text instead becomes a secret named
 * after where the value comes from, so two values that share a local name are not typed as one.
 */
type Binding =
  /** Given from outside the source (`--env`, Maestro's `-e`), or never set. The secret keeps this name. */
  | { kind: 'external'; name: string }
  /** A value written in the source's `env`. The secret takes the name it was defined under. */
  | { kind: 'literal'; name: string; value: string }
  /** Built from other text, so no one environment variable holds it. */
  | { kind: 'mixed' }

interface Var {
  value?: string
  binding: Binding
  /** Why the value cannot be substituted, raised where the variable is used rather than where it is defined. */
  problem?: Gap
}

type Vars = Record<string, Var>

/** An item before its step is written in the flow file's form. */
type Collected =
  /** `keepsData`: a launch the source says keeps the app's data or process, so no clear is added before it. */
  | { kind: 'step'; step: Step; detail?: string; origin: ImportOrigin; text: string; keepsData?: boolean }
  | Exclude<ImportItem, { kind: 'step' }>

interface Context {
  items: Collected[]
  files: string[]
  readFile: (file: string) => string
  /** Files being inlined, outermost first, resolved, to refuse a `runFlow` cycle. */
  stack: string[]
  appId?: string
  /** The flow's `appId` as written, `${NAME}` and all, for details that name it. */
  appIdText?: string
  sourceAssertions: number
  root: string
  /** Steps written and commands visited so far, and why the flow stopped being written out once it outgrew them. */
  steps: number
  visited: number
  overflow: boolean
  overflowDetail: string
  /** Each secret's name, to what it stands for, so one name never types two different values. */
  secrets: Map<string, string>
  /**
   * The assertions a subflow file runs, by its resolved path and the variables it is counted with (a `repeat` count
   * may be `${NAME}`), counted once and added for every call. Without it,
   * subflows that each call the next one twice are read once per path through them, which doubles with every level.
   * A total depends on the files being counted when it was taken: `cutAt` are those above it whose call back into them
   * stopped the count, and `within` the files it went into. It is reused only where the file is not itself being
   * counted, every file in `cutAt` is, and none in `within` is, which is exactly where counting it again would give the
   * same number.
   */
  assertionTotals: Map<string, { total: number; cutAt: string[]; within: string[] }>
  /** The files a count met again while counting them, most recent last; each count takes its own share back out. */
  cuts: string[]
  /** The files a count went into, most recent last; each count takes its own share back out, as with `cuts`. */
  entered: string[]
}

/** Where the command being converted is, for the items it adds. */
interface At {
  src: Source
  via: ImportCallSite[]
  origin: ImportOrigin
  /** The command as written, for a step that later turns into a gap. */
  text: string
  /** What the command adds, kept apart until it converts, so a command that turns into a gap leaves only the gap. */
  out: Collected[]
}

const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const WHOLE_VARIABLE = /^\$\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}$/
const DEFAULT_PATTERN = /^\$\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\|\|\s*(['"])([^'"]*)\2\s*\}$/
/** The longest wait a JavaScript timer holds; `parseFlow` refuses a longer one. */
const MAX_TIMER_MS = 2_147_483_647
// Maestro's own default is 50; past this the expansion into one key press per character stops being a flow step.
const DEFAULT_ERASE_CHARACTERS = 50
const MAX_ERASE_CHARACTERS = 1000
// A fixed-count repeat is written out once per pass, so a large count would make a flow no one can review.
const MAX_REPEAT_TIMES = 100
// Nested repeats multiply; past this the flow is too long to write out, review or replay.
const MAX_STEPS = 10_000
// Commands a repeat visits whether or not they convert: nested repeats of a command with no step would otherwise
// list a gap for every pass of every level.
const MAX_VISITS = 20_000
// Maestro's own durations, so a converted gesture moves and holds, and a search gives up, as the one it came from.
const DEFAULT_SWIPE_DURATION_MS = 400
const LONG_PRESS_MS = 3000
const SCROLL_UNTIL_VISIBLE_TIMEOUT_MS = 20_000
// How long Maestro looks for an element when a command gives no timeout. Written into every converted selector, so a
// step waits no longer than Maestro could, whatever `flow run --timeout` says. Maestro counts that time from the last
// command that changed the screen, so assertions in a row share it there while each gets its own here; that is a
// difference no static conversion can remove, and the docs say so.
const LOOKUP_TIMEOUT_MS = 17_000
// A `${` that is not escaped as `\${`, which Maestro leaves as the text `${`.
const VARIABLE_START = /(?<!\\)\$\{/

/** Maestro commands that check the screen, counted in `assertions.source`. */
const ASSERTIONS: ReadonlySet<string> = new Set([
  'assertVisible', 'assertNotVisible', 'extendedWaitUntil', 'assertTrue', 'assertWithAI', 'assertNoDefectsWithAI',
  'assertScreenshot', 'assertDarkMode', 'assertLightMode',
])

// The commands `convertCommand` has a step for. Anything else is a gap whatever its arguments say, so it is judged
// before they are substituted: a screenshot whose path names an unset variable still has no step.
const CONVERTIBLE: ReadonlySet<string> = new Set([
  'launchApp', 'clearState', 'tapOn', 'longPressOn', 'assertVisible', 'assertNotVisible', 'extendedWaitUntil',
  'scrollUntilVisible', 'waitForAnimationToEnd', 'eraseText', 'pressKey', 'back', 'openLink', 'scroll', 'swipe',
  'setOrientation', 'setAirplaneMode', 'inputText',
])
const SCRIPTS: ReadonlySet<string> = new Set(['evalScript', 'runScript', 'assertTrue'])

// Maestro's swipe `direction` names the way the finger moves; these are the same gestures tapflow's `scroll` makes.
const SWIPE_DIRECTIONS: Record<string, { from: [number, number]; to: [number, number] }> = {
  UP: { from: [0.5, 0.7], to: [0.5, 0.3] },
  DOWN: { from: [0.5, 0.3], to: [0.5, 0.7] },
  LEFT: { from: [0.8, 0.5], to: [0.2, 0.5] },
  RIGHT: { from: [0.2, 0.5], to: [0.8, 0.5] },
}

// Only keys that mean the same thing on both sides. Maestro's `Home` and `Back` are the device's buttons, while
// tapflow's `Home` is the text caret key, so a same-named mapping would press something else.
const KEYS: Record<string, string> = { enter: 'Enter', backspace: 'Backspace', tab: 'Tab' }

// Selector options that narrow what matches by something tapflow's selector does not read.
const NO_SELECTOR_COUNTERPART: ReadonlySet<string> = new Set([
  'below', 'above', 'leftOf', 'rightOf', 'childOf', 'containsChild', 'containsDescendants',
  'enabled', 'checked', 'selected', 'focused', 'width', 'height', 'tolerance', 'traits', 'css',
])
// Options that only tune how Maestro waits for or retries a tap. Without them a tap that missed fails the next step,
// so the flow fails louder rather than passing.
const WAIT_OPTIONS: ReadonlySet<string> = new Set(['retryTapIfNoChange', 'waitToSettleTimeoutMs', 'waitUntilVisible'])

const TEXT_DETAIL = 'Maestro\'s text also matches hint text and ignores case; tapflow matches the label exactly, so an element found by its hint or in another case fails on replay'
const TEXT_AS_WRITTEN_DETAIL = 'Maestro reads this text as a pattern or as the text itself; tapflow matches it as written, so an element only the pattern finds fails on replay'
// Maestro's does nothing on iOS and passes, and outlives the flow that sets it.
const AIRPLANE_DETAIL = 'on iOS this really takes the device offline, where Maestro\'s does nothing; and the network is put back when the flow ends, so a later file does not start offline'
const LABEL_DETAIL = 'a step description; tapflow names a step by what it acts on'
const LAUNCH_PERMISSIONS_DETAIL = 'Maestro\'s launchApp allows every permission unless told otherwise; tapflow grants none, so a permission prompt the app shows fails the step after it'
const ADDED_CLEAR_DETAIL = 'not in the source: added so the flow starts from cleared app data; remove it if the flow builds on what another flow left'
const SCROLL_UNTIL_DETAIL = 'tapflow stops at an element whose centre it can reach, even when part of it is cut off, where Maestro keeps scrolling until the whole of it is in view'

export function convertMaestroFlow(file: string, options: MaestroImportOptions = {}): MaestroImport {
  const root = options.root ?? process.cwd()
  const ctx: Context = {
    items: [],
    files: [file],
    // Names are relative to the root; an injected reader gets them as they are.
    readFile: options.readFile ?? ((f) => readFromRoot(root, f)),
    stack: [path.resolve(root, file)],
    root,
    sourceAssertions: 0,
    steps: 0,
    visited: 0,
    overflow: false,
    overflowDetail: '',
    secrets: new Map(),
    assertionTotals: new Map(),
    cuts: [],
    entered: [],
  }

  let src: Source
  try {
    src = parseMaestroFile(file, ctx.readFile(file), root)
  } catch (e) {
    const detail = e instanceof Gap ? e.message : `cannot read the file: ${(e as Error).message}`
    ctx.items.push({ kind: 'gap', command: '', reason: 'unreadable', text: '', detail, origin: { file } })
    return finish(ctx, {})
  }

  const external: Vars = Object.fromEntries(Object.entries(options.env ?? {}).map(([k, v]) => [k, { value: v, binding: { kind: 'external', name: k } }]))
  let vars: Vars
  try {
    vars = layerVars(external, headerEnv(src))
  } catch (e) {
    if (!(e instanceof Gap)) throw e
    ctx.items.push({ kind: 'gap', command: 'env', reason: e.reason, text: '', detail: e.message, origin: { file } })
    return finish(ctx, {})
  }

  const header = readHeader(src, [], vars, ctx, false)
  ctx.appId = header.appId
  ctx.appIdText = header.appIdText
  const unrunnable = noAppTarget(src)
  if (unrunnable !== undefined) {
    ctx.items.push({ kind: 'gap', command: '', reason: 'unreadable', text: '', detail: unrunnable, origin: { file } })
  }
  if (src.commands === undefined) {
    ctx.items.push({ kind: 'gap', command: '', reason: 'unreadable', text: '', detail: 'no commands: a Maestro flow lists its commands after the "---" line', origin: { file } })
  } else {
    convertList(src.commands.node, src, [], vars, ctx)
  }
  return finish(ctx, header)
}

/**
 * The report, and the flow when nothing is missing. A secret is typed from the environment at run time, which
 * `run_flow` does not pass, so an agent that replays the steps before a gap could not get past one. In a report with
 * gaps a secret is therefore a gap too, and the agent stops there and types it with `type_text`.
 */
function finish(ctx: Context, header: { appId?: string; name?: string; tags?: string[] }): MaestroImport {
  const file = ctx.files[0]
  let items = ctx.items
  if (!items.some((i) => i.kind === 'gap') && !items.some((i) => i.kind === 'step')) {
    items = [...items, { kind: 'gap', command: '', reason: 'no-step', text: '', detail: 'no command has a tapflow step, so the flow would do nothing', origin: { file } }]
  }
  if (items.some((i) => i.kind === 'gap')) {
    items = items.map((i): Collected => (i.kind === 'step' && i.step.type === 'inputSecret'
      ? {
          kind: 'gap', command: 'inputText', reason: 'unresolved-variable', text: i.text,
          detail: `typed as the secret ${i.step.name} in a complete flow; run_flow cannot pass a secret, so type it with type_text`,
          origin: i.origin,
        }
      : i))
  }
  const complete = !items.some((i) => i.kind === 'gap')
  let clearState: ImportReport['clearState']
  if (complete) ({ items, clearState } = startClean(items, header.appId !== undefined, file))
  const steps = items.flatMap((i) => (i.kind === 'step' ? [i.step] : []))
  const report: ImportReport = {
    version: 1,
    source: { format: 'maestro', files: ctx.files },
    complete,
    ...(clearState !== undefined ? { clearState } : {}),
    assertions: {
      source: ctx.sourceAssertions,
      converted: steps.filter((s) => s.type === 'assertVisible' || s.type === 'assertNotVisible').length,
    },
    items: items.map((i): ImportItem => (i.kind === 'step'
      ? { kind: 'step', step: stepValue(i.step), ...(i.detail !== undefined ? { detail: i.detail } : {}), origin: i.origin }
      : i)),
  }
  if (!complete) return { report }
  return {
    report,
    flow: {
      name: header.name ?? path.basename(file).replace(/\.ya?ml$/i, ''),
      ...(header.appId !== undefined ? { appId: header.appId } : {}),
      ...(header.tags !== undefined ? { tags: header.tags.map((t) => t.trim()) } : {}),
      steps,
    },
  }
}

/** A step that leaves the app under test as it was, so what comes after it is still where the flow starts. */
const beforeStart = (s: Step): boolean =>
  s.type === 'setNetwork' || s.type === 'setOrientation' || (s.type === 'clearState' && s.appId !== undefined)

/**
 * A complete flow, started from cleared app data as every captured flow is (#1125), so it neither passes on what the flow
 * before it left nor depends on the order. Maestro runs flows in no fixed order by default and asks for the same, but
 * does not clear unless told to. Not added where the source keeps the app's data or process on purpose, or where the
 * flow starts on an app something else opened: clearing would stop the app it goes on to touch.
 */
function startClean(items: Collected[], hasAppId: boolean, file: string): { items: Collected[]; clearState: ImportReport['clearState'] } {
  const steps = items.filter((i) => i.kind === 'step')
  const start = steps.find((i) => !beforeStart(i.step))
  // Of the first launch, not the first step: a deep link can come before the launch that says to keep the data. Where the
  // source clears the data ahead of that launch, it keeps nothing an earlier flow left.
  const first = steps.find((i) => i.step.type === 'launchApp' || (i.step.type === 'clearState' && i.step.appId === undefined))
  const keepsData = first?.keepsData
  const clearState = start?.step.type === 'clearState' ? 'source'
    : hasAppId && !keepsData && (start?.step.type === 'launchApp' || start?.step.type === 'openUrl') ? 'added'
      : 'none'
  const out: Collected[] = clearState === 'added'
    ? [{ kind: 'step', step: { type: 'clearState' }, detail: ADDED_CLEAR_DETAIL, origin: { file }, text: '' }, ...items]
    : items
  // A clear-state stops the app, so the launch it leads to has nothing to restart. The added one is the reader's to
  // remove, and the launch after it then still has to restart the app as Maestro's does (CodeRabbit on #1590).
  let after = false
  return {
    clearState,
    items: out.map((i, at) => {
      if (i.kind !== 'step') return i
      const bare = after && i.step.type === 'launchApp' && i.step.options?.restart === true
      if (!beforeStart(i.step)) after = i.step.type === 'clearState' && !(clearState === 'added' && at === 0)
      if (!bare || i.step.type !== 'launchApp') return i
      const options = compactLaunchOptions({ ...i.step.options, restart: undefined })
      return { ...i, step: options ? { type: 'launchApp', options } : { type: 'launchApp' } }
    }),
  }
}

/** The default reader. Node's message names the absolute path, which a report that may be committed must not. */
function readFromRoot(root: string, file: string): string {
  try {
    return readFileSync(path.resolve(root, file), 'utf-8')
  } catch (e) {
    throw new Error(`${(e as NodeJS.ErrnoException).code ?? 'cannot read'}: ${file}`)
  }
}

/** The files Maestro runs for a directory: the flows directly in it, never its config. */
export function isMaestroFlowFile(name: string): boolean {
  return /\.ya?ml$/i.test(name) && !/^config\.ya?ml$/i.test(name)
}

/** Whether `name` can be referenced as `${name}` in a Maestro flow, and so set with `--env`. */
export function isEnvName(name: string): boolean {
  return NAME_PATTERN.test(name)
}

function parseMaestroFile(file: string, text: string, root: string): Source {
  const lines = new LineCounter()
  // A key written twice is read as its last value, as Maestro's parser (Jackson) does.
  const docs = parseAllDocuments(text, { lineCounter: lines, uniqueKeys: false })
  if (!Array.isArray(docs)) return { file, root, text, lines }
  for (const doc of docs) {
    const err = doc.errors[0]
    // The library's message quotes the lines around the error, which may hold a password set in `env`; the code and
    // the position are enough to find it.
    if (err) throw new Gap('unreadable', `invalid YAML (${err.code}) at line ${err.linePos?.[0].line ?? '?'}, column ${err.linePos?.[0].col ?? '?'}`)
    // An alias whose anchor is missing is not an error to the parser, only when the document is read.
    try {
      doc.toJS()
    } catch {
      throw new Gap('unreadable', 'invalid YAML: an alias (*name) whose anchor (&name) is not set before it in the same document')
    }
    // Maestro reads its fields as strings, so `inputText: 01012345678` types the leading zero and `PIN: 0000` is
    // four zeros. YAML would read both as numbers and lose that, so a number whose text says more keeps its text.
    // Launch arguments are the exception: Maestro hands them over as numbers, and an Android app reads them that way.
    // The same goes for `True`, which Maestro types as written; a true/false option reads the text (`flag`).
    visit(doc, {
      Scalar(_, node, ancestors) {
        const v = node.value
        if (node.source === undefined || node.source === '') return
        if (typeof v === 'number' ? node.source === String(v) : typeof v !== 'boolean') return
        if (ancestors.some((a) => isPair(a) && isScalar(a.key) && a.key.value === 'arguments')) return
        node.value = node.source
      },
    })
  }
  const present = docs.filter((d) => d.contents !== null)
  // `appId: x` / `---` / commands is the usual shape. A command list alone still parses, so noAppTarget can report it as
  // the gap it is: Maestro refuses a file with no config section.
  const [a, b] = present
  if (present.length === 1 && isSeq(a.contents)) return { file, root, text, lines, commands: { node: a.contents, doc: a } }
  if (present.length === 1 && isMap(a.contents)) return { file, root, text, lines, header: { map: a.contents, doc: a } }
  if (present.length === 2 && isMap(a.contents) && isSeq(b.contents)) {
    return { file, root, text, lines, header: { map: a.contents, doc: a }, commands: { node: b.contents, doc: b } }
  }
  throw new Gap('unreadable', 'expected a config section, a "---" line and a list of commands')
}

/** A node as plain data, with its document so an alias (`*a`) reads as what it points at. */
function js(node: Node | null | undefined, doc: Document): unknown {
  return node === null || node === undefined ? null : (node.toJS(doc) as unknown)
}

function headerEnv(src: Source): Record<string, string> {
  const header = src.header === undefined ? undefined : (js(src.header.map, src.header.doc) as Record<string, unknown>)
  return stringEnv(header?.env)
}

function lineOf(node: Node | null | undefined, src: Source): number | undefined {
  const start = node?.range?.[0]
  return start === undefined ? undefined : src.lines.linePos(start).line
}

function originOf(node: Node | null | undefined, src: Source, via: ImportCallSite[]): ImportOrigin {
  const line = lineOf(node, src)
  return { file: src.file, ...(line !== undefined ? { line } : {}), ...(via.length > 0 ? { via } : {}) }
}

/**
 * A command as it is written, from its `- ` to its last line, without the indentation it sits at. The values of any
 * `env` it holds are left out (`…`): a value set there may be one `inputText` types as a secret, which a report must
 * not hold, and an agent filling the gap needs the shape, not the value. A subflow named by an absolute path is
 * named relative to the root, as the report's files are, or left out when it has no such name.
 */
function sourceText(node: Node, src: Source): string {
  return sourceSpan(src, node.range?.[0], node.range?.[1], node)
}

function sourceSpan(src: Source, start: number | undefined, end: number | undefined, holder?: Node | null): string {
  if (start === undefined || end === undefined) return ''
  const lineStart = src.text.lastIndexOf('\n', start - 1) + 1
  let text = src.text.slice(lineStart, end)
  const hidden: Array<[number, number, string]> = []
  if (holder) {
    visit(holder, {
      Pair(_, pair) {
        if (!isScalar(pair.key)) return
        if (pair.key.value === 'env' && isMap(pair.value)) {
          for (const item of pair.value.items) {
            const range = (item.value as Node | null)?.range
            if (range) hidden.push([range[0], range[1], '…'])
          }
        } else if ((pair.key.value === 'runFlow' || pair.key.value === 'file') && isScalar(pair.value)) {
          const { value, range } = pair.value
          if (typeof value === 'string' && path.isAbsolute(value) && range) hidden.push([range[0], range[1], rootRelative(src.root, value) ?? '…'])
        }
      },
    })
  }
  for (const [from, to, shown] of hidden.sort((a, b) => b[0] - a[0])) {
    if (from >= lineStart && to <= end) text = `${text.slice(0, from - lineStart)}${shown}${text.slice(to - lineStart)}`
  }
  const lines = text.replace(/\r/g, '').trimEnd().split('\n')
  const indent = Math.min(...lines.filter((l) => l.trim() !== '').map((l) => l.length - l.trimStart().length))
  return lines.map((l) => l.slice(indent)).join('\n')
}

/**
 * The config section, for a flow or a subflow alike. A subflow's section is read with the same rules, because its
 * hooks run with it in Maestro: skipping them would drop the commands they hold, assertions included.
 */
function readHeader(src: Source, via: ImportCallSite[], vars: Vars, ctx: Context, subflow: boolean): { appId?: string; appIdText?: string; name?: string; tags?: string[] } {
  const out: { appId?: string; appIdText?: string; name?: string; tags?: string[] } = {}
  if (src.header === undefined) return out
  const { map, doc } = src.header
  for (const pair of map.items) {
    const key = isScalar(pair.key) ? String(pair.key.value) : String(pair.key)
    const value = js(pair.value as Node | null, doc)
    try {
      switch (key) {
        case 'appId': {
          const appId = requireString(substitute(value, vars), 'appId')
          // A subflow for another app (Settings, say) would have its bare clearState and launchApp act on the app under test.
          if (subflow && ctx.appId !== undefined && appId !== ctx.appId) {
            throw new Gap('unsupported-option', `the subflow is for ${appId}, not ${ctx.appIdText}; tapflow drives only the app under test`)
          }
          out.appId = appId
          out.appIdText = String(value)
          break
        }
        case 'name':
        case 'tags':
          // A subflow's name and tags describe it, not the flow that runs it.
          if (subflow) {
            headerRemoved(ctx, src, via, pair.key as Node, key, `a subflow's ${key} does not apply to the flow that runs it`)
            break
          }
          if (key === 'name') {
            // Maestro reads a name as text, `2024` included.
            out.name = requireString(substitute(typeof value === 'number' ? String(value) : value, vars), 'name')
            break
          }
          // Maestro reads a tag as text, `2024` included.
          if (!Array.isArray(value) || value.some((t) => (typeof t !== 'string' && typeof t !== 'number') || String(t).trim() === '' || String(t).includes(','))) {
            throw new Gap('unsupported-option', '"tags" must be a list of non-empty strings without commas')
          }
          out.tags = value.map(String)
          break
        case 'env': break
        // Settings for Maestro's JavaScript, and free-form metadata; neither changes what the commands do.
        case 'jsEngine': case 'properties':
          headerRemoved(ctx, src, via, pair.key as Node, key, `"${key}" changes nothing a tapflow step does`)
          break
        case 'onFlowStart': case 'onFlowComplete':
          if (Array.isArray(value) && value.length === 0) {
            headerRemoved(ctx, src, via, pair.key as Node, key, `an empty "${key}" runs nothing`)
            break
          }
          ctx.sourceAssertions += assertionsIn(value, src.file, vars, ctx)
          throw new Gap('no-step', `tapflow has no "${key}" hook; its commands would have to move into the flow`)
        // A web flow's start page: tapflow drives apps.
        case 'url': throw new Gap('unsupported-option', 'tapflow drives apps, so a web flow\'s "url" cannot be converted')
        // Maestro keeps any other key without acting on it (`ext`), so it changes nothing a step does.
        default:
          headerRemoved(ctx, src, via, pair.key as Node, key, `Maestro keeps "${key}" without acting on it`)
      }
    } catch (e) {
      if (!(e instanceof Gap)) throw e
      const keyNode = pair.key as Node
      const end = (pair.value as Node | null)?.range?.[1] ?? keyNode.range?.[1]
      ctx.items.push({ kind: 'gap', command: key, reason: e.reason, text: sourceSpan(src, keyNode.range?.[0], end, pair.value as Node | null), detail: scrub(e.message, value, vars), origin: originOf(keyNode, src, via) })
    }
  }
  return out
}

/**
 * Why Maestro would refuse to run this file, when it would. Maestro reads every flow file, a `runFlow` subflow
 * included, through one parser that starts with the config section and fails when it names neither `appId` nor `url`
 * (`MaestroFlowParser.parseConfig`, `YamlConfig`'s `missing_app_target`). A converted flow must not pass where Maestro
 * would not have run at all. A `url` is a gap of its own, so only a config with neither is reported here.
 */
function noAppTarget(src: Source): string | undefined {
  if (src.header === undefined) return 'no config section: Maestro runs a flow only after a config section that names its "appId", then a "---" line'
  const keys = src.header.map.items.map((pair) => (isScalar(pair.key) ? String(pair.key.value) : String(pair.key)))
  if (!keys.includes('appId') && !keys.includes('url')) return 'no "appId": Maestro refuses a flow whose config section names neither "appId" nor "url"'
  return undefined
}

function headerRemoved(ctx: Context, src: Source, via: ImportCallSite[], keyNode: Node, key: string, detail: string): void {
  ctx.items.push({ kind: 'removed', command: key, reason: 'implicit', detail, origin: originOf(keyNode, src, via) })
}

/**
 * A detail with each field of the command that holds a `${NAME}` put back as it was written. A report may be
 * committed, and a value passed at import time, or one set in `env` that `inputText` may type as a secret, is not
 * meant for it. Only fields that held a variable are put back, so a literal argument that happens to equal a
 * variable's value is quoted as it is, and a field is put back whole, so a value with text around it (`X${KEY}Y`)
 * goes too.
 */
function scrub(message: string, raw: unknown, vars: Vars): string {
  const written = new Map<string, string>()
  const collect = (v: unknown): void => {
    if (typeof v === 'string') {
      if (!VARIABLE_START.test(v)) return
      let value: unknown
      try {
        value = substitute(v, vars)
      } catch {
        // A variable that cannot be substituted put nothing in the message; the gap names it.
        return
      }
      if (typeof value === 'string' && value !== '' && value !== v) written.set(value, v)
    } else if (Array.isArray(v)) {
      v.forEach(collect)
    } else if (isRecord(v)) {
      Object.values(v).forEach(collect)
    }
  }
  collect(raw)
  if (written.size === 0) return message
  // In one pass, so text put back is not read again, and longest first, so a field whose value holds a shorter one's
  // is put back whole. Not out of the middle of a word or number, so a short value (`1`) leaves `101` alone.
  const values = [...written.keys()].sort((a, b) => b.length - a.length).map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return message.replace(new RegExp(`(?<![A-Za-z0-9])(?:${values.join('|')})(?![A-Za-z0-9])`, 'g'), (value) => written.get(value) ?? value)
}

function convertList(commands: Node, src: Source, via: ImportCallSite[], vars: Vars, ctx: Context): void {
  if (!isSeq(commands)) {
    ctx.items.push({ kind: 'gap', command: '', reason: 'unreadable', text: sourceText(commands, src), detail: 'commands must be a list', origin: originOf(commands, src, via) })
    return
  }
  const doc = src.commands!.doc
  for (const item of commands.items as Node[]) {
    if (!ctx.overflow && ++ctx.visited > MAX_VISITS) {
      ctx.overflow = true
      ctx.overflowDetail = `repeats visit over ${MAX_VISITS} commands`
    }
    const at: At = { src, via, origin: originOf(item, src, via), text: sourceText(item, src), out: [] }
    const raw = js(item, doc)
    let name: string
    let arg: unknown
    let argNode: Node | null = null
    if (typeof raw === 'string') {
      name = raw
    } else if (isRecord(raw) && Object.keys(raw).length === 1 && isMap(item)) {
      name = Object.keys(raw)[0]
      arg = raw[name]
      argNode = lastValue(item, name)
    } else {
      ctx.items.push({ kind: 'gap', command: '', reason: 'unreadable', text: at.text, detail: 'a command must be a name or a single-key mapping', origin: at.origin })
      continue
    }
    if (ASSERTIONS.has(name)) ctx.sourceAssertions++
    // Past the step limit nothing more is written out, but every command is still listed and its assertions counted.
    if (ctx.overflow) {
      ctx.sourceAssertions += nestedAssertions(name, arg, src.file, vars, ctx)
      ctx.items.push({ kind: 'gap', command: name, reason: 'unsupported-option', text: at.text, detail: `not converted: ${ctx.overflowDetail}`, origin: at.origin })
      continue
    }
    try {
      if (name === 'runFlow') runFlow(arg, argNode, at, vars, ctx)
      else if (name === 'repeat') repeat(arg, argNode, at, vars, ctx)
      else convertCommand(name, arg, at, vars, ctx)
      ctx.items.push(...at.out)
    } catch (e) {
      if (!(e instanceof Gap)) throw e
      // The assertions a gap holds (a conditional runFlow's, say) are lost with it, and counted so the loss shows.
      ctx.sourceAssertions += nestedAssertions(name, arg, src.file, vars, ctx)
      ctx.items.push({ kind: 'gap', command: name, reason: e.reason, text: at.text, detail: scrub(e.message, arg, vars), origin: at.origin })
    }
  }
}

/**
 * The assertion commands in a list of commands that will not be converted, counted as they would run: the commands
 * a `repeat`, `retry` or `runFlow` holds and those of a subflow file it names, a fixed-count repeat once per pass and
 * anything conditional once. Only commands count, never a selector's text. A repeat's count is read with the
 * variables in scope where it runs, as a converted repeat's is. A subflow that cannot be read cannot be counted.
 */
function assertionsIn(commands: unknown, file: string, vars: Vars, ctx: Context, seen = new Set(ctx.stack)): number {
  if (!Array.isArray(commands)) return 0
  let n = 0
  for (const command of commands) {
    if (typeof command === 'string') {
      if (ASSERTIONS.has(command)) n++
    } else if (isRecord(command)) {
      for (const [name, arg] of Object.entries(command)) n += (ASSERTIONS.has(name) ? 1 : 0) + nestedAssertions(name, arg, file, vars, ctx, seen)
    }
  }
  return n
}

/** The assertions a command runs inside it, itself not included. */
function nestedAssertions(name: string, arg: unknown, file: string, vars: Vars, ctx: Context, seen = new Set(ctx.stack)): number {
  if (name !== 'runFlow' && name !== 'repeat' && name !== 'retry') return 0
  // What a runFlow passes is read against the caller's variables, as when it is converted.
  const callVars = name === 'runFlow' && isRecord(arg) ? passedVars(vars, arg.env) : vars
  let n = isRecord(arg) ? assertionsIn(arg.commands, file, callVars, ctx, seen) : 0
  const target = typeof arg === 'string' && name === 'runFlow' ? arg : isRecord(arg) && typeof arg.file === 'string' ? arg.file : undefined
  if (target !== undefined && !target.includes('${')) {
    try {
      const sub = subflowFile(file, target, ctx.root)
      const resolved = path.resolve(ctx.root, sub)
      // A file's total holds for the variables it was counted with; the file's own env is the same on every call.
      const totalKey = `${resolved}\n${varsSignature(callVars)}`
      // `seen` is the chain of files being counted, so a cycle stops; a subflow called twice adds its total twice.
      const known = ctx.assertionTotals.get(totalKey)
      if (seen.has(resolved)) {
        ctx.cuts.push(resolved)
      } else if (known !== undefined && known.cutAt.every((f) => seen.has(f)) && !known.within.some((f) => seen.has(f))) {
        n += known.total
        ctx.cuts.push(...known.cutAt)
        ctx.entered.push(resolved, ...known.within)
      } else {
        seen.add(resolved)
        const cutsBefore = ctx.cuts.length
        const enteredBefore = ctx.entered.length
        let total = 0
        try {
          const parsed = parseMaestroFile(sub, ctx.readFile(sub), ctx.root)
          if (!ctx.files.includes(sub)) ctx.files.push(sub)
          let subVars = callVars
          try {
            subVars = layerVars(callVars, headerEnv(parsed))
          } catch {
            // An env that cannot be read is a gap where the subflow is converted; counted with the caller's variables.
          }
          const header = parsed.header === undefined ? undefined : (js(parsed.header.map, parsed.header.doc) as Record<string, unknown>)
          total += assertionsIn(header?.onFlowStart, sub, subVars, ctx, seen) + assertionsIn(header?.onFlowComplete, sub, subVars, ctx, seen)
          if (parsed.commands !== undefined) total += assertionsIn(js(parsed.commands.node, parsed.commands.doc), sub, subVars, ctx, seen)
        } catch {
          // Unreadable: its assertions cannot be counted, and the gap that skipped it already says so.
        } finally {
          seen.delete(resolved)
        }
        // A call back into this file is not a cut for whoever calls it; a call back into a file above it is.
        const cutAt = [...new Set(ctx.cuts.splice(cutsBefore).filter((f) => f !== resolved))]
        const within = [...new Set(ctx.entered.splice(enteredBefore))]
        ctx.cuts.push(...cutAt)
        ctx.entered.push(resolved, ...within)
        ctx.assertionTotals.set(totalKey, { total, cutAt, within })
        n += total
      }
    } catch {
      // Unreadable: its assertions cannot be counted, and the gap that skipped it already says so.
    }
  }
  if (name === 'repeat' && isRecord(arg) && arg.while === undefined) n *= passes(arg.times, vars)
  return n
}

/** The variables a runFlow call defines over the caller's; the caller's alone when what it passes cannot be read. */
function passedVars(vars: Vars, env: unknown): Vars {
  try {
    return layerVars(vars, stringEnv(env))
  } catch {
    // The call is a gap where it is converted, which says why.
    return vars
  }
}

/** The values a set of variables holds, as text that is the same for the same values. */
function varsSignature(vars: Vars): string {
  return JSON.stringify(Object.keys(vars).sort().map((k) => [k, vars[k].value ?? null]))
}

/** A repeat's `times` as `repeat` reads it, `${NAME}` filled. */
function repeatCount(times: unknown, vars: Vars): string {
  return String(substitute(typeof times === 'number' ? String(times) : times, vars)).trim()
}

/** How many passes a fixed-count repeat makes; once when its count cannot be read, as anything conditional is. */
function passes(times: unknown, vars: Vars): number {
  try {
    const count = repeatCount(times, vars)
    return /^\d+$/.test(count) ? Number(count) : 1
  } catch {
    // An unset or scripted count is a gap where the repeat is converted.
    return 1
  }
}

/** The value of `key` in a mapping, the last one when the key is written twice, as Maestro's parser reads it. */
function lastValue(map: YAMLMap, key: string): Node | null {
  for (let i = map.items.length - 1; i >= 0; i--) {
    const pair = map.items[i]
    if (isScalar(pair.key) && pair.key.value === key) return (pair.value as Node | null) ?? null
  }
  return null
}

function removed(at: At, command: string, detail: string): void {
  at.out.push({ kind: 'removed', command, reason: 'implicit', detail, origin: at.origin })
}

function step(ctx: Context, at: At, s: Step, detail?: string): void {
  if (++ctx.steps > MAX_STEPS) {
    ctx.overflow = true
    ctx.overflowDetail = `the flow is already over ${MAX_STEPS} steps`
    throw new Gap('unsupported-option', `the converted flow would be over ${MAX_STEPS} steps; nested repeats multiply`)
  }
  at.out.push({ kind: 'step', step: s, ...(detail !== undefined ? { detail } : {}), origin: at.origin, text: at.text })
}

/** A runFlow or repeat has checked its own options; what they added goes in before the commands it inlines. */
function flush(ctx: Context, at: At): void {
  ctx.items.push(...at.out)
  at.out.length = 0
}

function runFlow(rawArg: unknown, argNode: Node | null, at: At, vars: Vars, ctx: Context): void {
  let target: string | undefined
  let passed: Record<string, string> = {}
  let inline: Node | undefined
  if (typeof rawArg === 'string') {
    target = subflowPath(rawArg)
  } else if (isRecord(rawArg) && isMap(argNode)) {
    const { file: subfile, env: subEnv, commands, when, label, optional, ...rest } = rawArg
    if (when !== undefined) throw new Gap('conditional', 'tapflow flows have no branches, so a conditional "runFlow" (when) cannot be converted')
    rejectOptional(optional, at, 'runFlow')
    rejectKeys(rest, 'runFlow')
    if (subfile !== undefined && commands !== undefined) throw new Gap('unreadable', '"runFlow" takes "file" or "commands", not both')
    if (subfile !== undefined) target = subflowPath(subfile)
    if (commands !== undefined) inline = lastValue(argNode, 'commands') ?? undefined
    passed = stringEnv(subEnv)
    if (label !== undefined) removed(at, 'runFlow', LABEL_DETAIL)
  } else {
    throw new Gap('unreadable', '"runFlow" takes a file path, { file, env } or { commands }')
  }
  // What runFlow passes is evaluated where it is called, against the caller's variables.
  const callVars = layerVars(vars, passed)

  if (target === undefined) {
    if (inline === undefined) throw new Gap('unreadable', '"runFlow" needs "file" or a "commands" list')
    flush(ctx, at)
    convertList(inline, at.src, at.via, callVars, ctx)
    return
  }

  const subFile = subflowFile(at.src.file, target, ctx.root)
  // An absolute path is named as the report names the file, relative to the root.
  const shown = path.isAbsolute(target) ? subFile : target
  const resolved = path.resolve(ctx.root, subFile)
  if (ctx.stack.includes(resolved)) {
    throw new Gap('unreadable', `"runFlow" ${shown} runs itself through ${ctx.stack.map((f) => path.basename(f)).join(' → ')}`)
  }
  let sub: Source
  try {
    sub = parseMaestroFile(subFile, ctx.readFile(subFile), ctx.root)
  } catch (e) {
    throw new Gap('unreadable', `subflow ${shown}: ${e instanceof Gap ? e.message : `cannot read it (${(e as Error).message})`}`)
  }
  if (!ctx.files.includes(subFile)) ctx.files.push(subFile)
  if (sub.commands === undefined) throw new Gap('unreadable', `subflow ${shown} has no commands`)
  const unrunnable = noAppTarget(sub)
  if (unrunnable !== undefined) throw new Gap('unreadable', `subflow ${shown}: ${unrunnable}`)
  // Maestro defines variables in the order it runs: the caller's, then what runFlow passes, then the subflow's own
  // env, so a subflow's constants win over the parent's of the same name, as its docs say.
  const subVars = layerVars(callVars, headerEnv(sub))
  // A subflow for another app (Settings, say) would have its clearState and launchApp act on the app under test, so
  // none of it is converted.
  const subAppId = sub.header === undefined ? undefined : (js(sub.header.map, sub.header.doc) as Record<string, unknown>).appId
  // Named as written, since the call's own fields do not hold these values for the detail to be put back from.
  if (subAppId != null && ctx.appId !== undefined && substitute(subAppId, subVars) !== ctx.appId) {
    throw new Gap('unsupported-option', `subflow ${shown} is for ${String(subAppId)}, not ${ctx.appIdText}; tapflow drives only the app under test`)
  }
  const via = [...at.via, { file: at.origin.file, ...(at.origin.line !== undefined ? { line: at.origin.line } : {}) }]
  flush(ctx, at)
  readHeader(sub, via, subVars, ctx, true)
  ctx.stack.push(resolved)
  try {
    convertList(sub.commands.node, sub, via, subVars, ctx)
  } finally {
    ctx.stack.pop()
  }
}

/**
 * A subflow's path, relative to the file that runs it, or for an absolute one relative to the root, so a report never
 * names an absolute path. With `/` on every platform, so a report written on Windows reads as one from a Mac.
 */
function subflowFile(from: string, target: string, root: string): string {
  if (!path.isAbsolute(target)) return path.normalize(path.join(path.dirname(from), target)).split(path.sep).join('/')
  const file = rootRelative(root, target)
  if (file === undefined) throw new Gap('unsupported-option', 'the subflow is on another drive than the import, so its path cannot be reported without exposing it')
  return file
}

/** An absolute path relative to the root, with `/`; none when it is on another drive. */
function rootRelative(root: string, file: string): string | undefined {
  const rel = path.relative(root, file)
  return path.isAbsolute(rel) ? undefined : rel.split(path.sep).join('/')
}

/** Maestro resolves a subflow's path as written, before any variable is defined, so `${NAME}` there is never filled. */
function subflowPath(v: unknown): string {
  const file = requireString(v, 'runFlow file')
  if (VARIABLE_START.test(file)) throw new Gap('unresolved-variable', 'Maestro reads a runFlow file path as written, without filling ${…}, so this flow does not run in Maestro either')
  return file
}

/** A repeat with a fixed count is written out that many times; one that repeats while a condition holds is a gap. */
function repeat(rawArg: unknown, argNode: Node | null, at: At, vars: Vars, ctx: Context): void {
  if (!isRecord(rawArg) || !isMap(argNode)) throw new Gap('unreadable', '"repeat" takes { times, commands }')
  const { times, while: condition, commands, label, optional, ...rest } = rawArg
  if (condition !== undefined) throw new Gap('conditional', 'tapflow flows have no loops, so a "repeat" with "while" cannot be converted')
  rejectOptional(optional, at, 'repeat')
  rejectKeys(rest, 'repeat')
  if (times === undefined) throw new Gap('unsupported-option', 'a "repeat" without "times" or "while" has no count to write out')
  const count = repeatCount(times, vars)
  const n = /^\d+$/.test(count) ? Number(count) : NaN
  if (!Number.isInteger(n) || n < 1) throw new Gap('unsupported-option', `"repeat" times must be a positive whole number (got ${String(times)})`)
  // The count as written: one read from `${NAME}` is named by it, not by the number it holds.
  if (n > MAX_REPEAT_TIMES) throw new Gap('unsupported-option', `"repeat" ${String(times)} times is over ${MAX_REPEAT_TIMES}, each pass of which would be written out in the flow`)
  if (!Array.isArray(commands)) throw new Gap('unreadable', '"repeat" needs a "commands" list')
  if (label !== undefined) removed(at, 'repeat', LABEL_DETAIL)
  const body = lastValue(argNode, 'commands') as Node
  flush(ctx, at)
  let pass = 0
  while (pass < n && !ctx.overflow) {
    convertList(body, at.src, at.via, vars, ctx)
    pass++
  }
  if (pass < n) {
    // Passes the step limit cut off are not written out, but they are listed, and their assertions counted.
    ctx.sourceAssertions += (n - pass) * assertionsIn(commands, at.src.file, vars, ctx)
    ctx.items.push({ kind: 'gap', command: 'repeat', reason: 'unsupported-option', text: at.text, detail: `${n - pass} of its ${n} passes not converted: ${ctx.overflowDetail}`, origin: at.origin })
  }
}

function convertCommand(name: string, rawArg: unknown, at: At, vars: Vars, ctx: Context): void {
  if (SCRIPTS.has(name)) throw new Gap('script', `tapflow runs no JavaScript, so "${name}" cannot be converted`)
  // Which way it goes depends on where the device was, which is not in the file.
  if (name === 'toggleAirplaneMode') throw new Gap('no-step', 'tapflow\'s setNetwork names offline or online, and "toggleAirplaneMode" does not say which it leads to')
  if (!CONVERTIBLE.has(name)) throw new Gap('no-step', `tapflow has no step for Maestro's "${name}"`)
  // Typed text is read before substitution, so `${NAME}` becomes a secret rather than the value it holds.
  if (name === 'inputText') return inputText(rawArg, at, vars, ctx)
  const arg = substitute(rawArg, vars)
  switch (name) {
    case 'launchApp': {
      const permissions = isRecord(arg) && arg.permissions !== undefined
      for (const s of launch(arg, at, ctx)) {
        step(ctx, at, s, s.type === 'launchApp' && !permissions ? LAUNCH_PERMISSIONS_DETAIL : undefined)
      }
      const launched = at.out.at(-1)
      if (launched?.kind === 'step' && isRecord(arg)) {
        launched.keepsData = flag(arg.stopApp, 'stopApp') === false || flag(arg.clearState, 'clearState') === false
      }
      return
    }
    case 'clearState': {
      let appId: string | undefined
      if (arg === undefined || arg === null) appId = undefined
      else if (typeof arg === 'string') appId = arg
      else if (isRecord(arg)) {
        const { appId: id, label, optional, ...rest } = arg
        rejectOptional(optional, at, name)
        rejectKeys(rest, 'clearState')
        if (label !== undefined) removed(at, name, LABEL_DETAIL)
        appId = id === undefined ? undefined : requireString(id, 'clearState appId')
      } else throw new Gap('unreadable', '"clearState" takes an app id or nothing')
      if (appId === undefined && ctx.appId === undefined) throw new Gap('unsupported-option', '"clearState" needs an app id; set "appId" in the config section')
      step(ctx, at, appId === undefined || appId === ctx.appId ? { type: 'clearState' } : { type: 'clearState', appId })
      return
    }
    case 'tapOn': {
      const { selector, detail } = convertSelector(arg, name, at, false, true)
      step(ctx, at, { type: 'tapOn', selector: withTimeout(selector, LOOKUP_TIMEOUT_MS) }, detail)
      return
    }
    case 'longPressOn': {
      const { selector, detail } = convertSelector(arg, name, at, false, true)
      step(ctx, at, { type: 'longPressOn', selector: withTimeout(selector, LOOKUP_TIMEOUT_MS), durationMs: LONG_PRESS_MS }, detail)
      return
    }
    case 'assertVisible': {
      const { rest, checked } = takeChecked(arg)
      const { selector, detail } = convertSelector(rest, name, at, false)
      step(ctx, at, { type: 'assertVisible', selector: withTimeout(selector, LOOKUP_TIMEOUT_MS), ...checked }, detail)
      return
    }
    case 'assertNotVisible': {
      const { selector, detail } = convertSelector(arg, name, at, true)
      step(ctx, at, { type: 'assertNotVisible', selector: withTimeout(selector, LOOKUP_TIMEOUT_MS) }, detail)
      return
    }
    case 'extendedWaitUntil': {
      if (!isRecord(arg)) throw new Gap('unreadable', '"extendedWaitUntil" takes { visible | notVisible, timeout }')
      const { visible, notVisible, timeout, label, optional, ...rest } = arg
      rejectOptional(optional, at, name)
      rejectKeys(rest, name)
      if ((visible === undefined) === (notVisible === undefined)) throw new Gap('unreadable', '"extendedWaitUntil" needs exactly one of "visible" or "notVisible"')
      if (label !== undefined) removed(at, name, LABEL_DETAIL)
      if (visible === undefined) {
        const { selector, detail } = convertSelector(notVisible, name, at, true)
        step(ctx, at, { type: 'assertNotVisible', selector: withTimeout(selector, timeout ?? LOOKUP_TIMEOUT_MS) }, detail)
        return
      }
      const { rest: seen, checked } = takeChecked(visible)
      const { selector, detail } = convertSelector(seen, name, at, false)
      step(ctx, at, { type: 'assertVisible', selector: withTimeout(selector, timeout ?? LOOKUP_TIMEOUT_MS), ...checked }, detail)
      return
    }
    case 'scrollUntilVisible': return scrollUntilVisible(arg, at, ctx)
    case 'waitForAnimationToEnd': removed(at, name, 'tapflow reads the screen again until a selector matches, and a tap waits for its element to stop moving'); return
    case 'eraseText': {
      let count: unknown = arg
      if (isRecord(arg)) {
        const { charactersToErase, label, optional, ...rest } = arg
        rejectOptional(optional, at, name)
        rejectKeys(rest, name)
        if (label !== undefined) removed(at, name, LABEL_DETAIL)
        count = charactersToErase
      }
      const n = count === undefined || count === null ? DEFAULT_ERASE_CHARACTERS : Number(count)
      if (!Number.isInteger(n) || n < 1) throw new Gap('unsupported-option', '"eraseText" takes a positive number of characters')
      // The field as given rather than the number read from it, so `scrub` can put a `${NAME}` back.
      if (n > MAX_ERASE_CHARACTERS) throw new Gap('unsupported-option', `"eraseText" ${String(count)} is over ${MAX_ERASE_CHARACTERS} characters, each of which would be its own key press`)
      for (let i = 0; i < n; i++) step(ctx, at, { type: 'pressKey', code: 'Backspace' })
      return
    }
    case 'pressKey': {
      const key = typeof arg === 'string' ? KEYS[arg.trim().toLowerCase()] : undefined
      if (key === undefined) throw new Gap('unsupported-option', `tapflow's pressKey has no "${String(arg)}" (it converts Enter, Backspace and Tab)`)
      step(ctx, at, { type: 'pressKey', code: key })
      return
    }
    case 'back': {
      if (isRecord(arg)) {
        const { label, optional, ...rest } = arg
        rejectOptional(optional, at, name)
        rejectKeys(rest, name)
        if (label !== undefined) removed(at, name, LABEL_DETAIL)
      } else if (arg !== undefined && arg !== null) throw new Gap('unreadable', '"back" takes no value')
      step(ctx, at, { type: 'pressButton', name: 'back' })
      return
    }
    case 'openLink': {
      let link: unknown = arg
      if (isRecord(arg)) {
        const { link: l, autoVerify, browser, label, optional, ...rest } = arg
        if (flag(autoVerify, 'autoVerify')) throw new Gap('unsupported-option', 'tapflow has no "openLink" autoVerify')
        if (flag(browser, 'browser')) throw new Gap('unsupported-option', 'tapflow has no "openLink" browser')
        defaultOff(autoVerify, 'autoVerify', at, name)
        defaultOff(browser, 'browser', at, name)
        rejectOptional(optional, at, name)
        rejectKeys(rest, name)
        if (label !== undefined) removed(at, name, LABEL_DETAIL)
        link = l
      }
      step(ctx, at, { type: 'openUrl', url: requireString(link, 'openLink') })
      return
    }
    case 'scroll': {
      if (isRecord(arg)) {
        const { label, optional, ...rest } = arg
        rejectOptional(optional, at, name)
        rejectKeys(rest, name)
        if (label !== undefined) removed(at, name, LABEL_DETAIL)
      } else if (arg !== undefined && arg !== null) throw new Gap('unreadable', '"scroll" takes no value')
      step(ctx, at, { type: 'scroll', direction: 'down' })
      return
    }
    case 'swipe': step(ctx, at, swipe(arg, at)); return
    case 'setOrientation': {
      let orientation: unknown = arg
      if (isRecord(arg)) {
        const { orientation: o, label, optional, ...rest } = arg
        rejectOptional(optional, at, name)
        rejectKeys(rest, name)
        if (label !== undefined) removed(at, name, LABEL_DETAIL)
        orientation = o
      }
      // tapflow names a target, upright or sideways; Maestro's landscape values also say which way round.
      if (typeof orientation !== 'string' || orientation.toUpperCase() !== 'PORTRAIT') {
        throw new Gap('unsupported-option', `tapflow's setOrientation is portrait or landscape, with no ${String(orientation)}`)
      }
      step(ctx, at, { type: 'setOrientation', orientation: 'portrait' })
      return
    }
    case 'setAirplaneMode': {
      let mode: unknown = arg
      if (isRecord(arg)) {
        const { value, label, optional, ...rest } = arg
        rejectOptional(optional, at, name)
        rejectKeys(rest, name)
        if (label !== undefined) removed(at, name, LABEL_DETAIL)
        mode = value
      }
      if (mode !== 'enabled' && mode !== 'disabled') throw new Gap('unsupported-option', `"setAirplaneMode" must be enabled or disabled, not ${String(mode)}`)
      step(ctx, at, { type: 'setNetwork', network: mode === 'enabled' ? 'offline' : 'online' }, AIRPLANE_DETAIL)
      return
    }
    default:
      throw new Gap('no-step', `tapflow has no step for Maestro's "${name}"`)
  }
}

/**
 * Typed text. A whole `${NAME}` becomes a secret named after where its value comes from: the name it was given
 * under from outside, or the name the source's `env` set it under. Two different values under one name in a flow
 * would be typed as one, so that is a gap.
 */
function inputText(rawArg: unknown, at: At, vars: Vars, ctx: Context): void {
  let text: unknown = rawArg
  if (isRecord(rawArg)) {
    const { text: t, label, optional, ...rest } = rawArg
    rejectOptional(optional, at, 'inputText')
    rejectKeys(rest, 'inputText')
    if (label !== undefined) removed(at, 'inputText', LABEL_DETAIL)
    text = t
  }
  // Maestro types whatever scalar it is given, `true` and the empty string included.
  if (typeof text === 'number' || typeof text === 'boolean') text = String(text)
  if (typeof text !== 'string') throw new Gap('unreadable', '"inputText" takes text')
  const variable = WHOLE_VARIABLE.exec(text)
  if (variable === null) {
    // Only a whole `${NAME}` can be a secret; writing the value in would put it in the flow and the report.
    if (VARIABLE_START.test(text)) {
      substitute(text, vars)
      throw new Gap('unresolved-variable', 'text that mixes a variable with other text cannot be typed as a secret')
    }
    step(ctx, at, { type: 'inputText', text: text.replace(/\\\$\{/g, '${') })
    return
  }
  const v = vars[variable[1]]
  const binding: Binding = v?.binding ?? { kind: 'external', name: variable[1] }
  if (binding.kind === 'mixed') {
    throw new Gap('unresolved-variable', `\${${variable[1]}} is built from other text, so no one environment variable can hold it as a secret`)
  }
  const key = binding.kind === 'external' ? `external:${binding.name}` : `literal:${binding.name}:${binding.value}`
  const known = ctx.secrets.get(binding.name)
  if (known !== undefined && known !== key) {
    throw new Gap('unresolved-variable', `the secret ${binding.name} would stand for two different values in this flow`)
  }
  ctx.secrets.set(binding.name, key)
  step(ctx, at, { type: 'inputSecret', name: binding.name }, binding.kind === 'literal'
    ? `the source sets ${binding.name} in its env; the value is not written here, so pass it with --secret ${binding.name}`
    : undefined)
}

const RESTART: Step = { type: 'launchApp', options: { restart: true } }

function launch(arg: unknown, at: At, ctx: Context): Step[] {
  // Maestro stops a running app before it launches it unless told not to.
  if (arg === undefined || arg === null) return [RESTART]
  if (typeof arg === 'string') {
    if (ctx.appId === undefined) throw new Gap('unsupported-option', `"launchApp" names ${arg}, and with no "appId" in the config section nothing says it is the build under test, which tapflow launches`)
    if (arg !== ctx.appId) throw new Gap('unsupported-option', `"launchApp" ${arg} is another app; tapflow launches the build under test`)
    return [RESTART]
  }
  if (!isRecord(arg)) throw new Gap('unreadable', '"launchApp" takes an app id, options, or nothing')
  const { appId, clearState, clearKeychain, stopApp, permissions, arguments: args, label, optional, ...rest } = arg
  rejectOptional(optional, at, 'launchApp')
  rejectKeys(rest, 'launchApp')
  if (appId !== undefined && ctx.appId === undefined) throw new Gap('unsupported-option', `"launchApp" names ${String(appId)}, and with no "appId" in the config section nothing says it is the build under test, which tapflow launches`)
  if (appId !== undefined && appId !== ctx.appId) throw new Gap('unsupported-option', `"launchApp" ${String(appId)} is another app; tapflow launches the build under test`)
  if (flag(clearKeychain, 'clearKeychain')) throw new Gap('unsupported-option', 'tapflow has no "launchApp" clearKeychain')
  const keepsRunning = flag(stopApp, 'stopApp') === false
  if (keepsRunning && isRecord(args) && Object.keys(args).length > 0) {
    throw new Gap('unsupported-option', 'tapflow restarts the app to pass it "arguments", so "stopApp: false" beside them cannot be converted')
  }
  defaultOff(clearKeychain, 'clearKeychain', at, 'launchApp')
  defaultOff(clearState, 'clearState', at, 'launchApp')
  if (permissions !== undefined) throw new Gap('unsupported-option', 'tapflow has no "launchApp" permissions')
  if (label !== undefined) removed(at, 'launchApp', LABEL_DETAIL)
  const steps: Step[] = []
  if (flag(clearState, 'clearState')) {
    if (ctx.appId === undefined) throw new Gap('unsupported-option', '"launchApp" clearState needs an app id; set "appId" in the config section')
    steps.push({ type: 'clearState' })
  }
  if (args !== undefined) {
    if (!isRecord(args)) throw new Gap('unreadable', '"launchApp" arguments must be a mapping')
    const problem = launchOptionsProblem({ arguments: args })
    if (problem) throw new Gap('unsupported-option', `"launchApp" ${problem}`)
  }
  const options = compactLaunchOptions({ ...(isRecord(args) ? { arguments: args as LaunchOptions['arguments'] } : {}), ...(keepsRunning ? {} : { restart: true }) })
  steps.push(options ? { type: 'launchApp', options } : { type: 'launchApp' })
  return steps
}

function swipe(arg: unknown, at: At): Step {
  if (!isRecord(arg)) throw new Gap('unreadable', '"swipe" takes { direction } or { start, end }')
  const { direction, start, end, duration, from, label, optional, ...rest } = arg
  if (from !== undefined) throw new Gap('unsupported-option', 'tapflow swipes between points, so a swipe from an element cannot be converted')
  rejectOptional(optional, at, 'swipe')
  rejectKeys(rest, 'swipe')
  const durationMs = duration === undefined ? DEFAULT_SWIPE_DURATION_MS : Number(duration)
  if (!(durationMs > 0 && durationMs <= MAX_TIMER_MS)) throw new Gap('unsupported-option', `"swipe" duration must be a positive number of milliseconds, at most ${MAX_TIMER_MS}`)
  if (direction !== undefined && (start !== undefined || end !== undefined)) throw new Gap('unreadable', '"swipe" takes a direction or start and end, not both, as Maestro does')
  if (label !== undefined) removed(at, 'swipe', LABEL_DETAIL)
  if (direction !== undefined) {
    const g = typeof direction === 'string' ? SWIPE_DIRECTIONS[direction.toUpperCase()] : undefined
    if (!g) throw new Gap('unsupported-option', `"swipe" direction must be UP, DOWN, LEFT or RIGHT (got ${String(direction)})`)
    return { type: 'swipe', from: g.from, to: g.to, durationMs }
  }
  return { type: 'swipe', from: percentPoint(start, 'start'), to: percentPoint(end, 'end'), durationMs }
}

function percentPoint(v: unknown, key: string): [number, number] {
  const m = typeof v === 'string' ? /^\s*(\d+(?:\.\d+)?)%\s*,\s*(\d+(?:\.\d+)?)%\s*$/.exec(v) : null
  if (!m) throw new Gap('unsupported-option', `"swipe" ${key} must be percentages like "50%, 80%"; tapflow has no pixel coordinates`)
  const x = Number(m[1]) / 100
  const y = Number(m[2]) / 100
  if (x > 1 || y > 1) throw new Gap('unsupported-option', `"swipe" ${key} must be within 0%–100%`)
  return [x, y]
}

/**
 * `scrollUntilVisible` is tapflow's `scroll` with `until`. Maestro gives up after its `timeout` (20 s by default), and
 * tapflow's search waits as long as the selector's timeout says, so the timeout is carried over: a longer wait could
 * pass where Maestro failed. An option that changes where the search stops is a gap; `speed` and the settle wait only
 * change how it gets there.
 */
function scrollUntilVisible(arg: unknown, at: At, ctx: Context): void {
  if (!isRecord(arg)) throw new Gap('unreadable', '"scrollUntilVisible" takes { element, direction }')
  const { element, direction, timeout, speed, visibilityPercentage, centerElement, waitToSettleTimeoutMs, label, optional, ...rest } = arg
  rejectOptional(optional, at, 'scrollUntilVisible')
  rejectKeys(rest, 'scrollUntilVisible')
  // 100 is Maestro's default, the whole element in view. tapflow's search stops at an element whose centre it can
  // reach, which may be partly cut off; the step's detail says so.
  if (visibilityPercentage !== undefined && Number(visibilityPercentage) !== 100) throw new Gap('unsupported-option', 'tapflow stops where it reaches the element, so "visibilityPercentage" cannot be converted')
  const center = flag(centerElement, 'centerElement')
  if (center === true) throw new Gap('unsupported-option', 'tapflow does not centre the element it scrolls to, so "centerElement" cannot be converted')
  const dir = direction === undefined ? 'down' : typeof direction === 'string' ? direction.toLowerCase() : ''
  if (dir !== 'up' && dir !== 'down' && dir !== 'left' && dir !== 'right') throw new Gap('unsupported-option', `"scrollUntilVisible" direction must be UP, DOWN, LEFT or RIGHT (got ${String(direction)})`)
  if (element === undefined) throw new Gap('unreadable', '"scrollUntilVisible" needs an "element"')
  const { selector, detail } = convertSelector(element, 'scrollUntilVisible', at, false)
  const until = withTimeout(selector, timeout ?? SCROLL_UNTIL_VISIBLE_TIMEOUT_MS)
  for (const [key, value] of [['speed', speed], ['centerElement', center], ['visibilityPercentage', visibilityPercentage], ['waitToSettleTimeoutMs', waitToSettleTimeoutMs]] as const) {
    if (value !== undefined) removed(at, 'scrollUntilVisible', key === 'speed' || key === 'waitToSettleTimeoutMs' ? `"${key}" only changes how the search runs` : `"${key}: ${String(value)}" is Maestro's default`)
  }
  if (label !== undefined) removed(at, 'scrollUntilVisible', LABEL_DETAIL)
  step(ctx, at, { type: 'scroll', direction: dir, until }, detail === undefined ? SCROLL_UNTIL_DETAIL : `${detail}; ${SCROLL_UNTIL_DETAIL}`)
}

/**
 * A Maestro selector as a tapflow one, never one that can pass where Maestro's would fail.
 *
 * - `text` matches the whole label exactly. Maestro's also matches hint text and ignores case, while a bare tapflow
 *   string falls back to a part of a label and tries the identifier first; both of those could pass falsely.
 * - Under a negative assertion a narrower match passes falsely, so `text` and `id` are gaps there. Maestro matches
 *   an id ignoring case, reads `.` as any character, and on Android also matches the part after the last `/`;
 *   tapflow compares the whole id exactly, so an element Maestro would see can be one tapflow does not.
 * - `index` is a gap: Maestro counts matches by screen position, tapflow in tree order, so it could pick another element.
 */
function convertSelector(arg: unknown, command: string, at: At, negative: boolean, tap = false): { selector: Selector; detail?: string } {
  if (typeof arg === 'number') arg = String(arg)
  if (typeof arg === 'string') arg = { text: arg }
  if (!isRecord(arg)) throw new Gap('unreadable', `"${command}" takes text or a selector`)
  const { text, id, index, optional, label, point, repeat: times, delay, ...rest } = arg
  if (flag(optional, 'optional') === true) throw new Gap('unsupported-option', 'a tapflow step either runs or fails the flow, so "optional: true" cannot be converted')
  if (point !== undefined) throw new Gap('unsupported-option', 'tapflow points are fractions of the screen, so a Maestro "point" cannot be converted')
  if (tap && (times !== undefined || delay !== undefined)) throw new Gap('unsupported-option', 'tapflow taps once, so "repeat" and "delay" on a tap cannot be converted')
  if (!tap && (times !== undefined || delay !== undefined)) throw new Gap('unsupported-option', `"${command}" takes no "repeat" or "delay"`)
  const waits: string[] = []
  for (const key of Object.keys(rest)) {
    if (NO_SELECTOR_COUNTERPART.has(key)) throw new Gap('selector', `tapflow selectors have no "${key}"`)
    if (!WAIT_OPTIONS.has(key)) throw new Gap('unsupported-option', `tapflow has no "${command}" option "${key}"`)
    waits.push(key)
  }
  if (index !== undefined) throw new Gap('selector', 'Maestro counts matches by screen position and tapflow in tree order, so "index" could pick another element')
  if (text === undefined && id === undefined) throw new Gap('selector', `"${command}" selector needs "text" or "id"`)
  const selector: Selector = {}
  if (id !== undefined) {
    const literal = literalText(scalar(id, 'id'))
    if (negative) {
      throw new Gap('selector', 'Maestro matches an id ignoring case, and on Android without its package; tapflow compares it exactly, so this negative assertion could pass falsely')
    }
    selector.id = literal
  }
  let asWritten = false
  if (text !== undefined) {
    if (negative) throw new Gap('selector', 'Maestro\'s text also matches hint text and ignores case, so a narrower tapflow label could pass this negative assertion falsely')
    const raw = scalar(text, 'text')
    if (raw === '') throw new Gap('selector', 'selector text must not be empty')
    try {
      selector.label = literalText(raw)
    } catch (e) {
      // Maestro's text also matches the text itself, so UI copy with `?`, `(`, `)` or `+` in it is matched as written:
      // stricter than the pattern, never looser. Anything else that reads as a pattern stays a gap.
      if (!(e instanceof Gap) || raw.includes('\\') || !/^[^^$*[\]{}|]*$/.test(raw)) throw e
      selector.label = raw
      asWritten = true
    }
    selector.exact = true
  }
  for (const key of waits) removed(at, command, `"${key}" only tunes how Maestro waits for or retries a tap; tapflow waits for every selector, and a missed tap fails the next step`)
  defaultOff(optional, 'optional', at, command)
  if (label !== undefined) removed(at, command, LABEL_DETAIL)
  const detail = asWritten ? TEXT_AS_WRITTEN_DETAIL : text !== undefined ? TEXT_DETAIL : undefined
  return { selector, ...(detail !== undefined ? { detail } : {}) }
}

/**
 * `checked` off a selector that is only looked for, where tapflow's `assertVisible` has it. Not on a tap or a scroll,
 * where it picks one of several matches and tapflow's selectors have none. tapflow's fails on an element that says
 * neither on nor off, so it is stricter than Maestro's but for one case: `checked: true` on a row's title or id reads the
 * switch in that row, where Maestro reads the named element's own state and finds it off. Kept: it is what the flow asks.
 */
function takeChecked(arg: unknown): { rest: unknown; checked: { checked?: boolean } } {
  if (!isRecord(arg) || !Object.hasOwn(arg, 'checked')) return { rest: arg, checked: {} }
  const { checked, ...rest } = arg
  const on = flag(checked, 'checked')
  return { rest, checked: on === undefined ? {} : { checked: on } }
}

function withTimeout(sel: Selector, timeout: unknown): Selector {
  if (timeout === undefined) return sel
  const ms = Math.round(Number(timeout))
  if (!(ms >= 1 && ms <= MAX_TIMER_MS)) throw new Gap('unsupported-option', `"timeout" must be 1 to ${MAX_TIMER_MS} milliseconds`)
  return { ...sel, timeoutMs: ms }
}

/**
 * Maestro matches `text` and `id` as a regular expression over the whole value, or as the exact string; tapflow
 * matches literally. A pattern that is a literal once its escapes are read converts; anything that matches by
 * pattern does not. `.` is kept as a literal dot: as a pattern it matches any character, but in UI text it is almost
 * always the dot itself, and the exact string is one Maestro matches too.
 */
function literalText(pattern: string): string {
  let out = ''
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    if (c === '\\') {
      const next = pattern[i + 1]
      if (next === undefined || /[A-Za-z0-9]/.test(next)) throw new Gap('selector', `"${pattern}" is a regular expression, and tapflow matches text literally`)
      out += next
      i++
    } else if ('^$*+?()[]{}|'.includes(c)) {
      throw new Gap('selector', `"${pattern}" is a regular expression, and tapflow matches text literally`)
    } else {
      out += c
    }
  }
  if (out.length === 0) throw new Gap('selector', 'selector text must not be empty')
  return out
}

/** A selector field's text; a list or a mapping there is no selector Maestro or tapflow reads. */
function scalar(v: unknown, key: string): string {
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v)
  throw new Gap('unreadable', `selector "${key}" must be text`)
}

function substitute(value: unknown, vars: Vars): unknown {
  if (typeof value === 'string') {
    return value.replace(/(?<!\\)\$\{([^}]*)\}/g, (_, expr: string) => {
      const key = expr.trim()
      if (!NAME_PATTERN.test(key)) throw new Gap('script', `"\${${expr}}" is a JavaScript expression; tapflow substitutes only \${NAME}`)
      const v = vars[key]
      if (v?.problem !== undefined) throw v.problem
      if (v?.value === undefined) throw new Gap('unresolved-variable', `\${${key}} is not set; define it in the flow's env or pass --env ${v?.binding.kind === 'external' ? v.binding.name : key}=…`)
      return v.value
    }).replace(/\\\$\{/g, '${')
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, vars))
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, vars)]))
  return value
}

/**
 * Variables defined over the ones set before them, as a flow's or runFlow's `env` does. Each value is read against
 * `before`. `${OTHER}` stands for whatever OTHER stands for; Maestro's documented default, `${NAME || 'x'}`, keeps
 * NAME when it has a value and is otherwise the text `x`. A value that cannot be substituted is kept with its reason,
 * so it fails only where a command uses it.
 */
function layerVars(before: Vars, own: Record<string, string>): Vars {
  const out: Vars = { ...before }
  for (const [key, raw] of Object.entries(own)) {
    const alias = WHOLE_VARIABLE.exec(raw)
    if (alias !== null) {
      out[key] = before[alias[1]] ?? { binding: { kind: 'external', name: alias[1] } }
      continue
    }
    const fallback = DEFAULT_PATTERN.exec(raw)
    if (fallback !== null) {
      const ref = before[fallback[1]]
      out[key] = ref?.value !== undefined && ref.value !== '' ? ref : { value: fallback[3], binding: { kind: 'literal', name: key, value: fallback[3] } }
      continue
    }
    if (VARIABLE_START.test(raw)) {
      try {
        out[key] = { value: substitute(raw, before) as string, binding: { kind: 'mixed' } }
      } catch (e) {
        if (!(e instanceof Gap)) throw e
        out[key] = { binding: { kind: 'mixed' }, problem: e }
      }
      continue
    }
    const value = raw.replace(/\\\$\{/g, '${')
    out[key] = { value, binding: { kind: 'literal', name: key, value } }
  }
  return out
}

function stringEnv(v: unknown): Record<string, string> {
  if (v === undefined || v === null) return {}
  if (!isRecord(v)) throw new Gap('unreadable', '"env" must be a mapping')
  return Object.fromEntries(Object.entries(v).map(([k, val]) => {
    // Maestro refuses a key with no value rather than reading it as empty.
    if (val === null) throw new Gap('unreadable', `env "${k}" has no value`)
    return [k, String(val)]
  }))
}

function requireString(v: unknown, what: string): string {
  if (typeof v !== 'string' || v.length === 0) throw new Gap('unreadable', `"${what}" must be a non-empty string`)
  return v
}

/** A true/false option as Maestro reads it: a boolean, or the text `true` or `false`. Anything else is not dropped. */
function flag(v: unknown, key: string): boolean | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v === 'boolean') return v
  if (typeof v === 'string' && /^(true|false)$/i.test(v.trim())) return v.trim().toLowerCase() === 'true'
  // Text as it is, not JSON-escaped, so `scrub` can put a `${NAME}` back.
  throw new Gap('unsupported-option', `"${key}" must be true or false (got ${typeof v === 'string' ? `"${v}"` : JSON.stringify(v)})`)
}

/** `optional: true` lets a step fail; dropping it would make the converted step one that must pass. */
function rejectOptional(optional: unknown, at: At, command: string): void {
  if (flag(optional, 'optional') === true) throw new Gap('unsupported-option', 'a tapflow step either runs or fails the flow, so "optional: true" cannot be converted')
  defaultOff(optional, 'optional', at, command)
}

/** A true/false option written as its default, `false`, is left out like any other, and listed. */
function defaultOff(v: unknown, key: string, at: At, command: string): void {
  if (flag(v, key) === false) removed(at, command, `"${key}: false" is the default`)
}

function rejectKeys(rest: Record<string, unknown>, command: string): void {
  const keys = Object.keys(rest)
  if (keys.length > 0) throw new Gap('unsupported-option', `tapflow has no "${command}" option "${keys[0]}"`)
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
