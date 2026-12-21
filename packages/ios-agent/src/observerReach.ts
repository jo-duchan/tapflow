import type { ReachResult } from '@tapflowio/protocol'

/**
 * The app observer's reach answer (#1505 PR C, `tfo_reach_answer` in app-observer.m) as `ReachResult`s, one per target,
 * with `undefined` where the runner must answer: the app said `runner`, or its entry is not one this can trust. A list
 * of another length is all the runner's — it is not an answer about these targets.
 */
export function observerReachResults(results: readonly unknown[], targets: number): Array<ReachResult | undefined> {
  if (results.length !== targets) return Array.from({ length: targets }, () => undefined)
  return results.map(reachResultOf)
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function reachResultOf(entry: unknown): ReachResult | undefined {
  if (typeof entry !== 'object' || entry === null) return undefined
  const e = entry as Record<string, unknown>
  switch (e['state']) {
    case 'reachable': {
      const point = e['point'], frame = e['frame'] as Record<string, unknown> | undefined
      const atCentre = e['atCentre']
      // The runner's point is a fraction of the portrait screen, and its frame a clipped one of nonzero size.
      if (!Array.isArray(point) || point.length !== 2 || !point.every((v) => finite(v) && v >= 0 && v <= 1)) return undefined
      if (typeof frame !== 'object' || frame === null) return undefined
      const { x, y, width, height } = frame
      if (!finite(x) || !finite(y) || !finite(width) || !finite(height) || width <= 0 || height <= 0) return undefined
      // NSNumber's BOOL arrives as 0 or 1.
      if (atCentre !== true && atCentre !== false && atCentre !== 0 && atCentre !== 1) return undefined
      return { state: 'reachable', point: [point[0] as number, point[1] as number], atCentre: atCentre === true || atCentre === 1, frame: { x, y, width, height } }
    }
    case 'offscreen':
      return { state: 'offscreen' }
    case 'missing': {
      const candidates = e['candidates']
      return Number.isInteger(candidates) && (candidates as number) >= 0 ? { state: 'missing', candidates: candidates as number } : undefined
    }
    // `runner`, and anything this does not know: never `occluded` or `unknown` from the app, which the runner decides.
    default:
      return undefined
  }
}
