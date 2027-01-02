import { WebSocket } from 'ws'
import type { AdmissionRefusal, LeaseRefusalReason } from '@tapflowio/protocol'
import { getDb } from '../db.js'
import type { Session, SessionManager } from '../SessionManager.js'
import type { SessionSeats } from '../SessionSeats.js'
import type { AgentResources } from '../types.js'
import { sendTo, type Inbound } from '../wire.js'
import { BOOT_REFUSAL_MESSAGES, type BootAdmission } from './BootAdmission.js'
import { classifyBoot } from './classifyBoot.js'
import type { DeviceCapacity } from './DeviceCapacity.js'
import { hostKeyOf } from './hostKey.js'
import { chooseLease, type LeaseCandidate, type LeaseHost } from './leaseChoice.js'

interface DeviceLeaseDeps {
  sessions: Pick<SessionManager, 'all' | 'getAllOnHost' | 'watchersOf' | 'getResources'>
  capacity: Pick<DeviceCapacity, 'devices' | 'isEvicting' | 'planFor' | 'freeOneForMemory'>
  boots: Pick<BootAdmission, 'loadOf' | 'wouldRefuseAutomated' | 'request'>
  seats: Pick<SessionSeats, 'start'>
  ownsSession: (ws: WebSocket, session: Session | undefined) => boolean
}

/** Gives a client that asks for a platform, not a device, one that is free. Which of them is `chooseLease`. */
export class DeviceLease {
  constructor(private readonly deps: DeviceLeaseDeps, private readonly now: () => number = () => Date.now()) {}

  /**
   * `device:lease`: choose a device, make this client its holder and boot it, in this one call. Nothing here is
   * awaited, so no other message can take the device between the choice and the join — that is what makes the lease
   * atomic, and why the two steps are not two messages.
   *
   * Every check the join and the boot will make is asked first, without recording anything (`wouldRefuseAutomated`,
   * `DeviceCapacity.planFor`, `BootAdmission.loadOf`), so the device chosen is one both will let through and nothing is
   * undone on a Mac passed over. Then the ordinary join and the ordinary boot run, so a lease is held to exactly what a
   * client naming the device would be.
   */
  request(ws: WebSocket, msg: Inbound<'device:lease'>): void {
    const { requestId } = msg
    const refuse = (reason: LeaseRefusalReason, message: string) => sendTo(ws, {
      type: 'device:lease-refused', requestId, reason, message, retryable: reason !== 'no-device' && reason !== 'bad-request',
    })
    const { payload } = msg
    let platform = payload.platform
    if (payload.buildId !== undefined) {
      const build = getDb().prepare('SELECT platform FROM builds WHERE id = ?').get(payload.buildId) as { platform: string | null } | undefined
      if (!build) return refuse('bad-request', `build ${payload.buildId} not found`)
      if (build.platform === 'ios' || build.platform === 'android') platform = build.platform
    }
    if (!platform) return refuse('bad-request', 'no platform: name one, or a build this relay has')

    const excluded = new Set(payload.exclude ?? [])
    const now = this.now()
    const ofPlatform = this.deps.sessions.all().filter((s) => s.devicePlatform === platform && !excluded.has(s.id))
    if (ofPlatform.length === 0) return refuse('no-device', `no ${platform} device on this relay`)

    // Boot records nobody answered expire where the cap reads them (`DeviceCapacity.devices`), which a lease meeting
    // only devices already up would never reach; an expired one would otherwise hide its device from every lease.
    for (const key of new Set(ofPlatform.map(hostKeyOf))) this.deps.capacity.devices(this.deps.sessions.getAllOnHost(key, hostKeyOf))
    const tier = payload.serviceTier ? { serviceTier: payload.serviceTier } : {}
    const candidates: LeaseCandidate[] = []
    const sessionOf = new Map<string, Session>()
    for (const s of ofPlatform) {
      if (s.agentSocket.readyState !== WebSocket.OPEN) continue
      if (s.deviceGone) continue
      if (s.owner !== null || this.deps.sessions.watchersOf(s.id).length > 0) continue
      if (this.deps.capacity.isEvicting(s, now)) continue
      if (s.lastBootPending !== undefined) continue
      // A person's idle countdown: theirs to come back to. Leasing it would wipe it with the run's reset.
      if (s.idleTimer !== null && !s.lastHolderWasAi) continue
      // Off, or up because automation brought it up through this relay. A simulator opened by hand, or one up before
      // a relay restart, has no `lastBoot`, and one booting or shutting down reads `unknown`: any of them may be
      // someone's, so none is ours to reset. Not `readySent`: one of ours whose agent reconnected has lost it, and
      // the lease's boot binds it again.
      const ours = s.deviceStatus === 'booted' && s.lastBoot?.booterClass === 'automated'
      if (s.deviceStatus !== 'shutdown' && !ours) continue
      // The boot's own judgement, so the lease cannot disagree with it: one of ours on another tier is restarted onto
      // the one asked for, which is a cold boot like any other and goes through the same checks.
      const pool = ours && classifyBoot(s.deviceStatus, tier, s.deviceServiceTier) === 'warm'
      sessionOf.set(s.id, s)
      candidates.push({ sessionId: s.id, hostKey: hostKeyOf(s), pool, bootedAt: s.lastBoot?.at ?? 0, refusal: this.refusalOf(s, pool) })
    }
    if (candidates.length === 0) return refuse('all-held', `every ${platform} device is in use`)

    const choice = chooseLease(candidates, this.hostsOf(candidates))
    if (!choice.ok) {
      const onCritical = choice.criticalHost !== undefined ? candidates.find((c) => c.hostKey === choice.criticalHost) : undefined
      if (onCritical) this.deps.capacity.freeOneForMemory(sessionOf.get(onCritical.sessionId)!)
      return refuse(choice.reason, choice.reason === 'agent-resources-exhausted' ? 'Agent resources exhausted' : BOOT_REFUSAL_MESSAGES[choice.reason])
    }
    const session = sessionOf.get(choice.sessionId)!
    sendTo(ws, {
      type: 'device:leased', requestId, sessionId: session.id, deviceId: session.deviceId, deviceName: session.deviceName,
      platform, source: candidates.find((c) => c.sessionId === session.id)!.pool ? 'pool' : 'boot',
    })
    this.deps.seats.start(ws, { type: 'session:start', sessionId: session.id, clientKind: 'flow-runner', ...(payload.stream === false ? { stream: false } : {}) })
    // The checks above are the join's own, so this holds; if it ever does not, the join has answered the client.
    if (!this.deps.ownsSession(ws, session)) return
    this.deps.boots.request(ws, {
      type: 'device:boot', sessionId: session.id, requestId,
      payload: {
        deviceId: session.deviceId,
        ...(payload.acceptH264 ? { acceptH264: true } : {}),
        ...(payload.serviceTier ? { serviceTier: payload.serviceTier } : {}),
        ...(payload.runReset ? { runReset: payload.runReset } : {}),
      },
    })
  }

  /** What the join and the boot would refuse an AI client taking this device for, asked without recording anything.
   *  The join's CPU and memory checks, then for a cold boot the automation cap and the boot gate, in their order. */
  private refusalOf(s: Session, pool: boolean): AdmissionRefusal | null {
    const load = this.deps.boots.loadOf(s)
    if (load && (load.cpuOver || load.memOver)) return 'agent-resources-exhausted'
    if (pool) return null
    if (!this.deps.capacity.planFor(s).ok) return 'host-at-capacity'
    return this.deps.boots.wouldRefuseAutomated(s)
  }

  /** Each candidate Mac's room, from its agents' latest report. Not corrected for a boot the report does not show
   *  yet: a boot in flight holds its Mac's slot, so it already keeps every further boot off that Mac, and memory is
   *  only ever compared between Macs that could take one. */
  private hostsOf(candidates: readonly LeaseCandidate[]): Map<string, LeaseHost> {
    const hosts = new Map<string, LeaseHost>()
    for (const key of new Set(candidates.map((c) => c.hostKey))) {
      const onHost = this.deps.sessions.getAllOnHost(key, hostKeyOf)
      const reports = [...new Set(onHost.map((s) => s.agentSocket))].map((a) => this.deps.sessions.getResources(a)).filter((r): r is AgentResources => r !== undefined)
      const latest = reports.sort((x, y) => y.reportedAt - x.reportedAt)[0]
      const automated = this.deps.capacity.devices(onHost).filter((d) => d.automated).length
      hosts.set(key, latest
        ? { freeMB: latest.memTotalMB - latest.memUsedMB, cpuPercent: latest.cpuPercent, automated }
        : { freeMB: null, cpuPercent: null, automated })
    }
    return hosts
  }
}
