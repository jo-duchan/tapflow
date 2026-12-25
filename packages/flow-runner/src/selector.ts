import type { UIElement } from '@tapflowio/agent-core'
import type { Selector } from './schema.js'

/** Something a person turns on and off, whether or not its state is known. By state as well as role: a Compose switch's
 *  class is a plain View. */
export const isControl = (e: UIElement): boolean => e.checked !== undefined || e.role === 'switch' || e.role === 'checkbox'

/**
 * The switches and checkboxes of the rows titled (`UIElement.rowLabel`) by what a name found, `named`. None when it found
 * more than those titles, and taking the one that has a switch would be a guess: "time" in "Date & time" and "Set time
 * automatically", a control with the name itself, or the same text on a row whose switch the agent could not title.
 */
function rowControls(tree: readonly UIElement[], named: readonly UIElement[]): UIElement[] {
  const title = named[0]?.label
  const rows = title ? tree.filter((e) => isControl(e) && e.rowLabel === title) : []
  return named.length > rows.length ? [] : rows
}

// Selector resolution: explicit id → identifier only; explicit label → exact then partial (exact only with `exact`); bare text →
// exact identifier, then exact label, then partial label, then exact placeholder. The placeholder comes last
// so it only answers a selector that found nothing before it existed — a flow that resolved by label keeps
// resolving to the same element. It is never matched in part: placeholders are short, common words
// ("Search", "Name"). role then narrows by element kind, and index
// (0-based) picks one of the remaining matches — so a label shared by e.g. a button and its inner text
// can be disambiguated with { label, role: button }, and a label-less row with { role: cell, index }.
// `controlsOnly` (turnOn / turnOff, assertVisible with checked) adds the switch of a row whose title is what the name found: see `rowControls`.
export function matchSelector(tree: UIElement[], sel: Selector): UIElement[] {
  let pool: UIElement[]
  let byName = sel.id === undefined
  if (sel.text !== undefined) {
    const text = sel.text
    const byId = tree.filter((e) => e.identifier === text)
    const exact = tree.filter((e) => e.label === text)
    const partial = text.length > 0 ? tree.filter((e) => e.label.includes(text)) : []
    byName = byId.length === 0
    pool = byId.length > 0
      ? byId
      : exact.length > 0
        ? exact
        : partial.length > 0
          ? partial
          : tree.filter((e) => e.placeholder !== undefined && e.placeholder === text)
  } else {
    pool = tree
    if (sel.id !== undefined) pool = pool.filter((e) => e.identifier === sel.id)
    if (sel.label !== undefined) {
      const label = sel.label
      const exact = pool.filter((e) => e.label === label)
      pool = exact.length > 0 || sel.exact ? exact : pool.filter((e) => e.label.includes(label))
    }
  }
  // Not with an index: it counts the matches as `tapOn` does, and these are none of them.
  const rows = sel.controlsOnly && byName && sel.index === undefined ? rowControls(tree, pool) : []
  const ofRole = rows.filter((e) => sel.role === undefined || e.role === sel.role)
  if (ofRole.length > 0) return ofRole
  if (sel.role !== undefined) pool = pool.filter((e) => e.role === sel.role)
  if (sel.index !== undefined) {
    const el = pool[sel.index]
    return el ? [el] : []
  }
  if (sel.controlsOnly && pool.length > 1) {
    const controls = pool.filter(isControl)
    if (controls.length > 0) return controls
  }
  return pool
}
