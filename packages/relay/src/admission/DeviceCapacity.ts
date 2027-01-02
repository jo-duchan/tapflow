import { WebSocket } from 'ws'
import { createLogger } from '@tapflowio/agent-core'
import type { AgentResources } from '@tapflowio/protocol'
import type { Session, SessionManager } from '../SessionManager.js'
import { sendTo } from '../wire.js'
import { defaultCap, idleToFree, planCapacity, type CapacityDevice, type CapacityPlan } from './capacity.js'
import { hostKeyOf } from './hostKey.js'
import { expireLastBoot } from './lastBoot.js'

const logger = createLogger('relay')

/** How long a device the relay shut down to make room stays out of the automation count without word from its
 *  agent. A shutdown takes seconds; past this, assume it did not happen and count the device again. */
const EVICTION_GRACE_MS = 60_000

/**
 * `TAPFLOW_MAX_AUTOMATED_DEVICES`, when it is usable; otherwise null, and each Mac's cap comes from its memory. Says so
 * when it is not usable: a cap someone set and mistyped would quietly become the automatic one, which may allow more.
 */
export function automatedCapOverride(): number | null {
  const capRaw = process.env['TAPFLOW_MAX_AUTOMATED_DEVICES']?.trim()
  const capEnv = capRaw ? Number(capRaw) : NaN
  const override = Number.isInteger(capEnv) && capEnv > 0 ? capEnv : null
  if (capRaw && override === null) {
    logger.warn(`TAPFLOW_MAX_AUTOMATED_DEVICES="${capRaw}" is not a positive whole number — using half each Mac's memory in GB`)
  }
  return override
}

/**
 * How many devices automation keeps up on each Mac, and shutting an idle one down to make room. `capacity.ts` decides;
 * this hands it the Mac's devices and carries out the answer. It does not know whose turn it is to boot.
 */
export class DeviceCapacity {
  private readonly evictionGraceMs: number

  constructor(
    private readonly sessions: Pick<SessionManager, 'get' | 'getAllOnHost' | 'getResources' | 'watchersOf' | 'updateDeviceStatus' | 'setReadySent' | 'noteShutdownSent'>,
    private readonly options: { capOverride: number | null; bootTtlMs: number; evictionGraceMs?: number },
    private readonly now: () => number = () => Date.now(),
  ) {
    this.evictionGraceMs = options.evictionGraceMs ?? EVICTION_GRACE_MS
  }

  /** How many automation devices this Mac may keep up: `TAPFLOW_MAX_AUTOMATED_DEVICES`, else from its memory, else
   *  no cap while no agent there has reported any. */
  private capOf(onHost: Session[]): number {
    if (this.options.capOverride !== null) return this.options.capOverride
    let latest: AgentResources | undefined
    for (const s of onHost) {
      const r = this.sessions.getResources(s.agentSocket)
      if (r && (!latest || r.reportedAt > latest.reportedAt)) latest = r
    }
    return latest ? defaultCap(latest.memTotalMB) : Number.POSITIVE_INFINITY
  }

  /** Whether `requester` may cold-boot on its Mac, and which idle devices must go first. Shuts none down. */
  planFor(requester: Session): CapacityPlan {
    const onHost = this.sessions.getAllOnHost(hostKeyOf(requester), hostKeyOf)
    return planCapacity(this.devices(onHost), { sessionId: requester.id, platform: requester.devicePlatform }, this.capOf(onHost))
  }

  /** Whether the relay is shutting this device down to make room, and may still hear how that went. */
  isEvicting(session: Session, now: number): boolean {
    return session.evictingAt !== undefined && now - session.evictingAt < this.evictionGraceMs
  }

  /** The Mac's devices as the cap sees them. Boot records nobody answered expire here first. */
  devices(onHost: Session[]): CapacityDevice[] {
    const now = this.now()
    for (const s of onHost) expireLastBoot(s, now, this.options.bootTtlMs)
    return onHost
      // A device being shut down to make room is neither up nor available, until the agent says otherwise.
      .filter((s) => !this.isEvicting(s, now))
      .map((s) => ({
        sessionId: s.id,
        platform: s.devicePlatform,
        // Up, or being started by automation now: `deviceStatus` reads `shutdown` while a boot runs, so the
        // boot in flight is known by its pending record instead. An eviction past its grace with no answer from
        // the agent (filtered above while within it) is taken as not having happened: still up, and idle.
        automated: s.lastBoot?.booterClass === 'automated' && (s.deviceStatus === 'booted' || s.evictingAt !== undefined || s.lastBootPending !== undefined),
        booted: (s.deviceStatus === 'booted' || s.evictingAt !== undefined) && s.lastBootPending === undefined,
        // A device waiting for a person to come back is theirs too, as the lease treats a person's countdown (#1087).
        inUse: s.owner !== null || s.waitingOwner !== undefined || this.sessions.watchersOf(s.id).length > 0,
        reachable: s.agentSocket.readyState === WebSocket.OPEN,
        bootedAt: s.lastBoot?.at ?? 0,
      }))
  }

  /** One idle automation device goes when a boot was refused for memory, unless one is already on its way down. */
  freeOneForMemory(requester: Session): void {
    const onHost = this.sessions.getAllOnHost(hostKeyOf(requester), hostKeyOf)
    const now = this.now()
    if (onHost.some((s) => this.isEvicting(s, now))) return
    const victim = idleToFree(this.devices(onHost), requester.id)
    if (victim) this.evict(victim)
  }

  /** Shut down an idle automation device to make room. Marked first, so nothing replays it as up or picks it again
   *  while the agent works; the mark lifts on `shutdown-done`, `shutdown-error` or after `evictionGraceMs`. */
  evict(sessionId: string): void {
    const session = this.sessions.get(sessionId)
    if (session?.agentSocket.readyState !== WebSocket.OPEN) return
    session.evictingAt = this.now()
    this.sessions.updateDeviceStatus(session.id, 'shutdown')
    this.sessions.setReadySent(session.id, false)
    logger.info(`boot gate: shutting down idle automation device ${session.deviceName} on ${hostKeyOf(session)} to make room`)
    this.sessions.noteShutdownSent(session.id)
    sendTo(session.agentSocket, { type: 'device:shutdown', sessionId: session.id, payload: { deviceId: session.deviceId } })
  }
}
