import type { WebSocket } from 'ws'
import { getDb } from '../db.js'
import type { Session } from '../SessionManager.js'
import { videoEnded } from '../api/runVideos.js'
import type { RunRow } from '../api/runs.js'

export type BuildBlockerReason =
  | 'install-pending'
  | 'session-active'
  | 'session-waiting'
  | 'session-watched'
  | 'run-active'
  | 'video-upload'
  | 'recording-upload'

export interface BuildBlocker {
  reason: BuildBlockerReason
  message: string
}

export type InFlightBuildUseKind = 'recording-upload' | 'video-upload'

const inFlightUses: Record<InFlightBuildUseKind, Map<number, number>> = {
  'recording-upload': new Map(),
  'video-upload': new Map(),
}

/**
 * Registers an in-flight async operation referencing `buildId` and returns an idempotent release
 * callback. Used by recording uploads and run-video open/chunk/end before reading the request body
 * so `buildBlockers` observes operations whose DB rows do not exist yet or whose writes outlive
 * the post-finish grace window.
 */
export function trackBuildUse(buildId: number, kind: InFlightBuildUseKind): () => void {
  const counts = inFlightUses[kind]
  counts.set(buildId, (counts.get(buildId) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    const next = (counts.get(buildId) ?? 0) - 1
    if (next <= 0) counts.delete(buildId)
    else counts.set(buildId, next)
  }
}

export function inFlightBuildUseCount(buildId: number, kind: InFlightBuildUseKind): number {
  return inFlightUses[kind].get(buildId) ?? 0
}

/**
 * Adds `key` to an insertion-ordered set kept at most `cap` long. Past the cap it drops the oldest key `isStale` says
 * nothing can still answer, and only when none is stale the oldest key of all, so the set stays bounded.
 */
export function rememberBounded(set: Set<string>, key: string, cap: number, isStale: (key: string) => boolean): void {
  set.add(key)
  if (set.size <= cap) return
  for (const old of set) {
    if (old !== key && isStale(old)) {
      set.delete(old)
      return
    }
  }
  set.delete(set.values().next().value!)
}

export interface BuildUsageContext {
  sessions: Session[]
  watchersOf: (sessionId: string) => WebSocket[]
  hasInFlightInstall: (buildId: number) => boolean
}

type UnendedVideoRow = { ended_at: string | null } & Pick<RunRow, 'status' | 'finished_by' | 'finished_at'>

/**
 * Synchronously checks every live state that blocks a normal (non-force) deletion of `buildId`.
 * Runs in the same synchronous turn as `settleOrphanedRuns` and `deleteBuildsWithDependents` with
 * no `await` in between so nothing in this relay process can interleave between check and delete.
 */
export function buildBlockers(buildId: number, ctx: BuildUsageContext): BuildBlocker[] {
  const blockers: BuildBlocker[] = []

  const hasPendingInstall =
    ctx.hasInFlightInstall(buildId) ||
    ctx.sessions.some((s) => s.pendingInstall?.buildId === buildId)
  if (hasPendingInstall) {
    blockers.push({ reason: 'install-pending', message: 'Build is currently being installed on a device' })
  }

  let activeSessions = 0
  let waitingSessions = 0
  let watchedSessions = 0
  for (const s of ctx.sessions) {
    if (s.installed?.buildId !== buildId) continue
    // Both can hold at once: an AI client borrowing a device keeps the tester it waits for (`waitingOwner`).
    if (s.waitingOwner !== undefined) waitingSessions++
    if (s.owner !== null) activeSessions++
    if (ctx.watchersOf(s.id).length > 0) {
      watchedSessions++
    }
  }

  if (activeSessions > 0) {
    blockers.push({
      reason: 'session-active',
      message: activeSessions === 1
        ? 'Build is open in an active device session'
        : `Build is open in ${activeSessions} active device sessions`,
    })
  }
  if (waitingSessions > 0) {
    blockers.push({
      reason: 'session-waiting',
      message: waitingSessions === 1
        ? 'Build is held on a device waiting for a tester to return'
        : `Build is held on ${waitingSessions} devices waiting for testers to return`,
    })
  }
  if (watchedSessions > 0) {
    blockers.push({
      reason: 'session-watched',
      message: watchedSessions === 1
        ? 'Build is being watched in a live session'
        : `Build is being watched in ${watchedSessions} live sessions`,
    })
  }

  const db = getDb()
  const activeRun = db.prepare(
    `SELECT 1 FROM flow_runs WHERE build_id = ? AND status = 'running' LIMIT 1`,
  ).get(buildId)
  if (activeRun) {
    blockers.push({ reason: 'run-active', message: 'Build has a flow run in progress' })
  }

  let hasActiveVideo = inFlightBuildUseCount(buildId, 'video-upload') > 0
  if (!hasActiveVideo) {
    const videos = db.prepare(`
      SELECT v.ended_at, r.status, r.finished_by, r.finished_at
        FROM flow_run_videos v
        JOIN flow_runs r ON r.seq = v.run_seq
       WHERE r.build_id = ? AND v.evicted_at IS NULL AND v.ended_at IS NULL
    `).all(buildId) as UnendedVideoRow[]
    hasActiveVideo = videos.some((v) => !videoEnded(v, v))
  }
  if (hasActiveVideo) {
    blockers.push({ reason: 'video-upload', message: 'Build has a run video upload in progress' })
  }

  if (inFlightBuildUseCount(buildId, 'recording-upload') > 0) {
    blockers.push({ reason: 'recording-upload', message: 'Build has a session recording upload in progress' })
  }

  return blockers
}
