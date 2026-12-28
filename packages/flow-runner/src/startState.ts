import type { Flow, Step } from './schema.js'

/** A step that leaves the app under test as it was, so what comes after it is still where the flow starts. */
export const beforeStart = (s: Step): boolean =>
  s.type === 'setNetwork' || s.type === 'setOrientation' || s.type === 'setPosture' || (s.type === 'clearState' && s.appId !== undefined)

/** Whether the flow clears its app's data before anything meets the app, so what an earlier attempt left is not in it. */
export function startsCleared(flow: Pick<Flow, 'appId' | 'steps'>): boolean {
  // An id beside a flow that names no app can only be taken as the app's own.
  const own = (s: Step): boolean => s.type === 'clearState' && (s.appId === undefined || flow.appId === undefined || s.appId === flow.appId)
  const start = flow.steps.find((s) => own(s) || !beforeStart(s))
  return start !== undefined && own(start)
}
