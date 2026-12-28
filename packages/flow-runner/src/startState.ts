import type { Flow, Step } from './schema.js'

/** A step that leaves the app under test as it was, so what comes after it is still where the flow starts. */
export const beforeStart = (s: Step): boolean =>
  s.type === 'setNetwork' || s.type === 'setOrientation' || s.type === 'setPosture' || (s.type === 'clearState' && s.appId !== undefined)

/**
 * Whether the flow clears its app's data before anything meets the app, so what an earlier attempt left is not in it.
 * `buildApp`: the build under test's app, which is the one a flow with no `appId` is about.
 */
export function startsCleared(flow: Pick<Flow, 'appId' | 'steps'>, buildApp?: string): boolean {
  const app = flow.appId ?? buildApp
  // With neither to go by, the id on the step can only be taken as the app's own.
  const own = (s: Step): boolean => s.type === 'clearState' && (s.appId === undefined || app === undefined || s.appId === app)
  const start = flow.steps.find((s) => own(s) || !beforeStart(s))
  return start !== undefined && own(start)
}
