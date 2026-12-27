import { Document, isScalar, visit } from 'yaml'
import { parseFlow, type Flow, type InElement, type Selector, type Step } from '../schema.js'
import { UNSEEN, visible } from '../unseen.js'
import type { EffectAnchor, StepExpect } from '../effect.js'

/** `at` beside the selector's keys, so the selector is written as a mapping even where it would be a bare string. */
function insideValue(s: Selector, inside: InElement | undefined): unknown {
  if (!inside) return selectorValue(s)
  const at = 'role' in inside ? { role: inside.role } : inside.fraction
  const sel = selectorValue(s)
  return typeof sel === 'string' ? { text: sel, at } : { ...(sel as Record<string, unknown>), at }
}

/** `checked` beside the selector's keys, a mapping for the same reason. */
function checkedValue(s: Selector, checked: boolean | undefined): unknown {
  const sel = selectorValue(s)
  if (checked === undefined) return sel
  return typeof sel === 'string' ? { text: sel, checked } : { ...(sel as Record<string, unknown>), checked }
}

function selectorValue(s: Selector): unknown {
  // A wait has nowhere to go on a bare string; `{ text, timeout }` is the same selector with one (an agent's run_flow step).
  if (s.text !== undefined) return s.timeoutMs !== undefined ? { text: s.text, timeout: s.timeoutMs / 1000 } : s.text
  return {
    ...(s.id !== undefined ? { id: s.id } : {}),
    ...(s.label !== undefined ? { label: s.label } : {}),
    ...(s.role !== undefined ? { role: s.role } : {}),
    ...(s.index !== undefined ? { index: s.index } : {}),
    ...(s.exact ? { exact: true } : {}),
    ...(s.timeoutMs !== undefined ? { timeout: s.timeoutMs / 1000 } : {}),
  }
}

/**
 * A step as the YAML that `parseFlow` reads back into it: its action, and beside it what its touch brings (#1125).
 * `flow import` writes its report's steps in this form too (#1094), so a report reads like the flow it would become.
 */
export function stepValue(step: Step): unknown {
  const action = actionValue(step)
  return 'expect' in step && step.expect ? { ...(action as Record<string, unknown>), expect: step.expect } : action
}

function actionValue(step: Step): unknown {
  switch (step.type) {
    case 'clearState': return step.appId !== undefined ? { clearState: step.appId } : 'clearState'
    case 'launchApp': return step.options ? { launchApp: step.options } : 'launchApp'
    case 'tapOn': return { tapOn: insideValue(step.selector, step.inElement) }
    case 'turnOn': case 'turnOff': return { [step.type]: selectorValue(step.selector) }
    case 'tapPoint': return { tapOn: step.at }
    case 'inputText': return { inputText: step.replace ? { text: step.text, replace: true } : step.text }
    case 'inputSecret': return { inputText: step.replace ? { secret: step.name, replace: true } : { secret: step.name } }
    case 'pressKey': return { pressKey: step.modifiers ? { code: step.code, modifiers: step.modifiers } : step.code }
    case 'imeAction': return 'imeAction'
    case 'swipe': return { swipe: { from: step.from, to: step.to, durationMs: step.durationMs } }
    case 'scroll': return { scroll: step.until ? { direction: step.direction, until: selectorValue(step.until) } : step.direction }
    case 'openUrl': return { openUrl: step.url }
    case 'assertVisible': return { assertVisible: checkedValue(step.selector, step.checked) }
    case 'assertNotVisible': return { assertNotVisible: selectorValue(step.selector) }
    case 'assertField': {
      const rest = { ...(step.exact === false ? { exact: false } : {}), ...(step.id !== undefined ? { id: step.id } : {}), ...(step.timeoutMs !== undefined ? { timeout: step.timeoutMs / 1000 } : {}) }
      return { assertField: Object.keys(rest).length > 0 ? { value: step.value, ...rest } : step.value }
    }
    case 'pressButton': return { pressButton: step.name }
    case 'longPressOn': return { longPressOn: { on: selectorValue(step.selector), ...(step.inElement ? { at: 'role' in step.inElement ? { role: step.inElement.role } : step.inElement.fraction } : {}), durationMs: step.durationMs } }
    case 'longPressPoint': return { longPressOn: { on: step.at, durationMs: step.durationMs } }
    case 'pinch': return { pinch: { on: Array.isArray(step.on) ? step.on : selectorValue(step.on), scale: step.scale, durationMs: step.durationMs } }
    case 'setOrientation': return { setOrientation: step.orientation }
    case 'setPosture': return { setPosture: step.posture }
    case 'setNetwork': return { setNetwork: step.network }
    // The return type is `unknown`, so a step left out here would be written as nothing without a word.
    default: throw new Error(`no YAML for step ${JSON.stringify(step satisfies never)}`)
  }
}

/** JSON with keys sorted, so two objects built in a different order compare equal. */
function canonical(v: unknown): string {
  return JSON.stringify(v, (_, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : x))
}

/**
 * The `yaml` library writes a character no one can see (`UNSEEN`) as it is, but for the controls, so a string holding
 * one is written double-quoted with each of them escaped (`"\U000F01F0"`): the file then says which character it is,
 * and reads back as the same string. A string that shows nothing at all has every character but a plain space escaped:
 * a joiner is left as it is inside text, where it is part of an emoji or a word, but alone it is one more blank.
 */
const SHORT: Readonly<Record<string, string>> = { '\n': '\\n', '\t': '\\t', '\r': '\\r', '"': '\\"', '\\': '\\\\' }

function doubleQuoted(value: string, blank: boolean): string {
  let out = ''
  for (const ch of value) {
    const cp = ch.codePointAt(0)!
    out += SHORT[ch] ?? ((blank ? ch !== ' ' : UNSEEN.test(ch))
      ? cp <= 0xff ? `\\x${hex(cp, 2)}` : cp <= 0xffff ? `\\u${hex(cp, 4)}` : `\\U${hex(cp, 8)}`
      : ch)
  }
  return `"${out}"`
}

const hex = (n: number, width: number): string => n.toString(16).toUpperCase().padStart(width, '0')

/**
 * A flow as a YAML file, **read back through `parseFlow` before it is returned**: a captured flow that would not load,
 * or would load as different steps, fails here instead of in the person's CI. Points and modifier lists are written
 * inline (`[0.4, 0.6]`), as a person writes them.
 */
export function flowToYaml(flow: Omit<Flow, 'file'>, opts: { comment?: string } = {}): string {
  const doc = new Document({
    name: flow.name,
    ...(flow.appId !== undefined ? { appId: flow.appId } : {}),
    ...(flow.tags?.length ? { tags: flow.tags } : {}),
    ...(flow.viewport ? { viewport: flow.viewport } : {}),
    steps: flow.steps.map(stepValue),
  })
  // A comment above the file says where it came from (MCP Flow Capture's provenance, L6a); the read-back ignores it.
  if (opts.comment) doc.commentBefore = opts.comment.split('\n').map((l) => ` ${l}`).join('\n')
  const text = render(doc, JSON.stringify(flow))
  const back = parseFlow(text, 'captured.yaml')
  if (canonical(back.steps) !== canonical(flow.steps) || canonical(back.viewport) !== canonical(flow.viewport)
    || (flow.name !== undefined && back.name !== flow.name) || canonical(back.tags ?? []) !== canonical(flow.tags ?? [])) {
    throw new Error('the captured flow does not read back as the same steps — this is a bug in Flow Capture')
  }
  return text
}

/**
 * Anchors, one side of an `expect` or a whole one, as the lines Flow Capture writes them in a flow (#1148): what Run
 * detail tells a person to find and remove. Block style and the same escaping as `flowToYaml`, so the lines are the
 * ones in the file rather than an equivalent a person must match by eye.
 */
export function anchorsToYaml(value: EffectAnchor[] | StepExpect | { expect: StepExpect }): string {
  return render(new Document(value), JSON.stringify(value)).trimEnd()
}

/** `doc` laid out with every string no one can see written escaped. `values` is the content's text, to pick a
 *  placeholder found nowhere in it. */
function render(doc: Document, values: string): string {
  // Stands in for an escaped string while the library lays the file out: letters only, so it is written as it is, and
  // found in no string of the flow, so only it is replaced.
  let stem = 'tapflowEscaped'
  while (values.includes(stem)) stem += 'X'
  const placeholder = (i: number): string => `${stem}${i}x`
  const escaped: string[] = []
  visit(doc, {
    Seq(_, node) {
      if (node.items.every((i) => isScalar(i))) node.flow = true
    },
    Scalar(_, node) {
      if (typeof node.value !== 'string' || node.value.length === 0) return
      const blank = !visible(node.value)
      if (!blank && !UNSEEN.test(node.value)) return
      escaped.push(doubleQuoted(node.value, blank))
      node.value = placeholder(escaped.length - 1)
    },
  })
  let text = doc.toString({ lineWidth: 0 })
  escaped.forEach((q, i) => { text = text.replace(placeholder(i), () => q) })
  return text
}
