import type { UIElement } from '@tapflowio/agent-core'
import { AIMED, holds, sameBox, sitsIn } from './capture/match.js'
import type { Selector } from './schema.js'
import { isControl, matchSelector } from './selector.js'
import { visible } from './unseen.js'

/** How near two reach answers must be to count as the same point: under one thousandth of the screen. */
export const REACH_AGREE = 0.001

export const onOff = (on: boolean): string => (on ? 'on' : 'off')

/**
 * The switch or checkbox that `el` is, or the one inside it — a SwiftUI Toggle's row is a named switch whose centre does
 * nothing, with the one that acts unnamed at its end — or why there is none to press. Never a guess: several inside, a
 * row whose own state is not that of the control in it (a selectable card holding a favourite button), and one whose
 * state is not known are all refused. A control of unknown state counts, or on an agent that leaves `checked` out of one
 * that is off, a card with two switches would seem to hold only the one that is on.
 */
export function controlIn(tree: readonly UIElement[], el: UIElement, name: string, to: 'press' | 'check' = 'press'): UIElement | string {
  const all = tree.filter((e) => e !== el && isControl(e) && sitsIn(e, el) && !(isControl(el) && sameBox(e, el)))
  const distinct = all.filter((e, i) => !all.slice(0, i).some((o) => sameBox(o, e) && o.checked === e.checked))
  // A row that is a switch with the switch it holds is one Toggle, as when the row itself is what was selected.
  const inside = distinct.filter((e) => !distinct.some((o) => !sameBox(o, e) && o.checked === e.checked && holds(e, o)))
  if (inside.length > 1) return `${name} has ${inside.length} switches or checkboxes inside it, so which one to ${to} is not known: select the one you mean`
  const control = inside[0] ?? el
  if (control.checked === undefined) {
    return `${name} does not say whether it is on or off, so it ${to === 'press' ? 'was not pressed' : 'cannot be checked'}: select the switch or checkbox itself, and if it is one, update the agent (an older one does not report off)`
  }
  if (el.checked !== undefined && el.checked !== control.checked) {
    return `${name} is ${onOff(el.checked)} while the control inside it is ${onOff(control.checked)}, so which one to ${to} is not known: select the one you mean`
  }
  return control
}

/** What a `turnOn` / `turnOff` pressed, to know it by on the screens read after. */
export interface Pressed { el: UIElement; control: UIElement; screen: readonly UIElement[] }

/** Android's and AndroidX's own ids for the switch in a settings row: the same in every row of every app. */
export const ROW_SWITCH_ID = /^android:id\/|:id\/switchWidget$/

/**
 * `was`, on a later screen. Not by the selector: a press that opened a page leaves "the first switch" to be that page's,
 * a label that says its state no longer matches and "Wi-Fi" falls back to "Wi-Fi calling", and an index moves as
 * switches appear. An id or a label that one element alone had on the screen pressed, and one alone has now, finds it
 * wherever it went; on another page that is a different control with the same name, which nothing here can tell.
 * Otherwise it is the one in the same place: Android's rows share an id (`android:id/switch_widget`), and one left alone
 * on the next page is not the one pressed. There its label must be the same too, unless the rows it shares its id with
 * are all still there under theirs, so that only its own label says something else now ("Wi-Fi, off" to "Wi-Fi, on").
 */
function foundAgain(tree: readonly UIElement[], was: UIElement, before: readonly UIElement[]): UIElement | undefined {
  const kind = (e: UIElement) => e.role === was.role && e.rawRole === was.rawRole && (e.identifier ?? '') === (was.identifier ?? '')
  const others = before.filter((e) => kind(e) && !sameBox(e, was))
  const now = tree.filter(kind)
  const alone = (es: UIElement[]) => es.length > 0 && es.every((e) => sameBox(e, es[0]!)) ? es[0] : undefined
  // Not one that every settings row's switch has, when the row is titled otherwise: alone on two pages, that is two
  // switches. An id of the app's own is believed whatever the title says, since a title can say the state.
  const other = (e: UIElement) => !!was.rowLabel && !!e.rowLabel && e.rowLabel !== was.rowLabel
  const byId = alone(now)
  if (was.identifier && others.length === 0 && byId && !(ROW_SWITCH_ID.test(was.identifier) && other(byId))) return byId
  const named = (e: UIElement) => e.label === was.label
  if (was.label && !others.some(named) && alone(now.filter(named))) return alone(now.filter(named))
  // By its row's title likewise. One that is gone says nothing; one that reads otherwise may say the state (`retitled`).
  const titled = (e: UIElement) => e.rowLabel === was.rowLabel
  if (was.rowLabel && !others.some(titled) && alone(now.filter(titled))) return alone(now.filter(titled))
  const here = now.find((e) => sameFrame(e.frame, was.frame))
  if (here && named(here) && other(here)) return retitled(tree, here, was, before) ? here : undefined
  if (!here || named(here)) return here
  const stayed = others.every((o) => now.some((e) => e.label === o.label && sameFrame(e.frame, o.frame)))
  const pushed = others.every((o) => o.label !== here.label && now.some((e) => e.label === o.label))
  return was.identifier && others.length > 0 && (stayed || pushed) ? here : undefined
}

/**
 * Whether the control now where `was` stood is it, its row's title saying its state ("Sound is off" to "Sound is on"),
 * rather than another page's: its title was no other row's, and more than half of what else had a name stayed put. Not
 * half: a back button stays on every page. A row that came from off the screen into this one's place, with all above it
 * unmoved, still reads as it.
 */
function retitled(tree: readonly UIElement[], here: UIElement, was: UIElement, before: readonly UIElement[]): boolean {
  if (before.some((e) => e.rowLabel === here.rowLabel && !sameBox(e, was))) return false
  const rest = before.filter((e) => e.label !== '' && e.label !== was.rowLabel)
  const stayed = rest.filter((o) => tree.some((e) => e.label === o.label && sameFrame(e.frame, o.frame)))
  return stayed.length * 2 > rest.length
}

/** The control that was pressed, on a later screen: by itself if its id is its own, else through the element selected. */
export function pressedAgain(tree: UIElement[], was: Pressed): UIElement | undefined {
  if (was.el === was.control) return foundAgain(tree, was.control, was.screen)
  // Never by its place first: in a list that moved, that is the switch of another row.
  const shared = was.screen.some((e) => e.identifier === was.control.identifier && !sameBox(e, was.control))
  const byId = was.control.identifier && !shared ? foundAgain(tree, was.control, was.screen) : undefined
  if (byId) return byId
  const el = foundAgain(tree, was.el, was.screen)
  // The state is what is being asked, so a control that lost its own is still it.
  const inside = tree.filter((e) => el && e !== el && sitsIn(e, el) && e.role === was.control.role && e.rawRole === was.control.rawRole
    && (e.identifier ?? '') === (was.control.identifier ?? '') && (!!e.identifier || e.label === was.control.label))
  // A press can bring up another like it in the row, before it in the tree: then the one in its place.
  return inside.every((e) => sameBox(e, inside[0]!)) ? inside[0] : inside.find((e) => sameFrame(e.frame, was.control.frame))
}

/** The same frame to within `REACH_AGREE` on every edge: the tree and both agents' reach clip and normalize alike. */
export function sameFrame(a: UIElement['frame'], b: UIElement['frame']): boolean {
  return Math.abs(a.x - b.x) < REACH_AGREE && Math.abs(a.y - b.y) < REACH_AGREE
    && Math.abs(a.width - b.width) < REACH_AGREE && Math.abs(a.height - b.height) < REACH_AGREE
}

/** Longer than this is a paragraph, not a name to select by. */
const MAX_NAME = 200

/**
 * How a flow's `turnOn` / `turnOff` names `control` on this screen, or `null` when nothing names it alone: by its own
 * name, its row's title or its id, else by the smallest named element a person aims at around it (a SwiftUI Toggle's
 * row). Each form is resolved as `turn` resolves it and must reach this very control.
 *
 * Stricter than a tap's name (`selectorFor`), because one that finds another control already in the state asked for
 * presses nothing and passes: the whole label only ("Wi-Fi" would find "Wi-Fi calling" on a screen not yet there), never
 * by position, and never by the id every settings row's switch has.
 */
export function controlSelector(tree: UIElement[], control: UIElement): Selector | null {
  return controlForms(tree, control)[0] ?? null
}

/**
 * `controlSelector`, once the press has shown the switch in its other state: the first form that still finds it there.
 * A name can say the state ("Off" to "On"), and a flow that named the switch by it would find nothing when a run starts
 * in the other one. Only a name seen to go is passed over for the id: a list's rows can share an id, and one alone on
 * this screen may be another row's on the next. `byState` when every form goes with the state, which leaves the first.
 */
export function controlSelectors(tree: UIElement[], control: UIElement, after: { tree: UIElement[]; control: UIElement }): { selector: Selector; byState?: true } | null {
  const forms = controlForms(tree, control)
  // Finds it, alone or not: a second one with its name that the press brought up is no change of name.
  const stays = forms.find((form) => matchSelector(after.tree, { ...form, controlsOnly: true }).some((e) => reaches(after.tree, e, after.control)))
  return stays ? { selector: stays } : forms[0] ? { selector: forms[0], byState: true } : null
}

const reaches = (tree: UIElement[], found: UIElement, control: UIElement): boolean => {
  const reached = controlIn(tree, found, '')
  return typeof reached !== 'string' && (reached === control || sameBox(reached, control))
}

/** Every form that finds `control` alone on this screen, best first. */
function controlForms(tree: UIElement[], control: UIElement): Selector[] {
  const out: Selector[] = []
  const around = tree
    .filter((e) => e !== control && !sameBox(e, control) && AIMED.has(e.role) && e.role !== 'input' && (e.label || e.identifier) && sitsIn(control, e))
    .sort((a, b) => a.frame.width * a.frame.height - b.frame.width * b.frame.height)[0]
  for (const e of around ? [control, around] : [control]) {
    const name = e.label || (e === control ? e.rowLabel ?? '' : '')
    const named = e.secure !== true && visible(name) && name.length <= MAX_NAME
    const id = e.identifier && e.identifier.length <= MAX_NAME && !ROW_SWITCH_ID.test(e.identifier) ? e.identifier : undefined
    const forms: Selector[] = [
      ...(named ? [{ label: name, exact: true as const }, { label: name, exact: true as const, role: e.role }] : []),
      ...(id ? [{ id }, { id, role: e.role }] : []),
    ]
    for (const form of forms) {
      const found = matchSelector(tree, { ...form, controlsOnly: true })
      if (found.length === 1 && reaches(tree, found[0]!, control)) out.push(form)
    }
  }
  return out
}
