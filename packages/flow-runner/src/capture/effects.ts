import { agreedEffect, type EffectAnchor, type StepExpect } from '../effect.js'
import { EXPECTING_STEPS, type Step } from '../schema.js'
import { mentionsSecret } from './secrets.js'

/**
 * One look at one step of a flow: what a replay that observed effects saw its touch do (`StepResult.observed`). `null`
 * when it watched and saw nothing, `undefined` when it did not watch the step at all.
 */
export type EffectLook = StepExpect | null | undefined

/**
 * Each touch with what two looks at it agree it did, as its `expect` (#1125): the rule both Flow Captures write by, so a
 * flow checks the same effects whether a person or an AI agent captured it. Paired by position: `first[i]` and
 * `second[i]` are looks at `flow.steps[i]`. Where the second look did not watch a step, the first stands alone (Manual:
 * a touch Match could not watch keeps what Verify saw); where they share nothing, the step gets no `expect`. Only the
 * touches a replay judges an `expect` on take one. A step with nothing agreed is returned as the same object.
 */
export function agreeEffects<F extends { steps: Step[] }>(flow: F, first: readonly EffectLook[], second: readonly EffectLook[]): F {
  return {
    ...flow,
    steps: flow.steps.map((step, i): Step => {
      const one = first[i] ?? null
      const other = second[i]
      const seen = other !== undefined ? agreedEffect(one, other) : one
      if (!seen || !EXPECTING_STEPS.has(step.type)) return step
      return { ...step, expect: seen } as Step
    }),
  }
}

/**
 * The flow with no effect anchor naming a secret's value or a piece of one (`hidden`): the exit for what a replay saw,
 * whose engine hides only the secrets the flow itself types. A step left with no anchor loses its `expect`. The same
 * flow when there is nothing to hide.
 */
export function withoutSecretAnchors<F extends { steps: Step[] }>(flow: F, hidden: readonly string[]): F {
  if (hidden.length === 0) return flow
  const shown = (a: EffectAnchor) => ![a.id, a.text].some((v) => v !== undefined && mentionsSecret(v, hidden))
  return { ...flow, steps: flow.steps.map((step) => ('expect' in step && step.expect ? withExpect(step, keptExpect(step.expect, shown)) : step)) }
}

/** The anchors of `e` that `shown` keeps; `undefined` when none is left. */
export function keptExpect(e: StepExpect, shown: (a: EffectAnchor) => boolean): StepExpect | undefined {
  const appear = e.appear?.filter(shown) ?? []
  const gone = e.gone?.filter(shown) ?? []
  return appear.length || gone.length ? { ...(appear.length ? { appear } : {}), ...(gone.length ? { gone } : {}) } : undefined
}

/** The step with `expect` in place of its own, or with none. */
export function withExpect(step: Step & { expect?: StepExpect }, expect: StepExpect | undefined): Step {
  const { expect: _was, ...rest } = step
  return (expect ? { ...rest, expect } : rest) as Step
}
