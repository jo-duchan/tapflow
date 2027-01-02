import { WebSocket } from 'ws'
import { createLogger, hasCapability } from '@tapflowio/agent-core'
import type { AgentResources, BootRefusalReason, MacAdmission } from '@tapflowio/protocol'
import type { CaptureRelay, SessionGate } from '../capture/CaptureRelay.js'
import type { CaptureStore } from '../capture/CaptureStore.js'
import { captureHolder } from '../capture/holder.js'
import type { Installs } from '../Installs.js'
import type { PendingBoots } from '../PendingBoots.js'
import { DEVICE_NOT_SESSIONS } from '../refusals.js'
import { isAiClientKind, type Session, type SessionManager } from '../SessionManager.js'
import { sendTo, type Inbound } from '../wire.js'
import { classifyBoot } from './classifyBoot.js'
import type { DeviceCapacity } from './DeviceCapacity.js'
import { GATE_DEFAULTS, HostBootGate, type BooterClass, type Effect, type GateEvent, type GateTiming } from './HostBootGate.js'
import { hostKeyOf } from './hostKey.js'
import { noteColdBoot } from './lastBoot.js'

const logger = createLogger('relay')

/** `TAPFLOW_RESOURCE_THRESHOLD_PERCENT`, else 80. Read when the relay is built, not when this file loads: the data
 *  directory's `.env` is loaded by `lib/config.ts`, which an import order can put after this file. */
function resourceThreshold(): number {
  const parsed = parseInt(process.env['TAPFLOW_RESOURCE_THRESHOLD_PERCENT'] ?? '80', 10)
  return Number.isFinite(parsed) ? parsed : 80
}

/** The prose on a refused boot. Clients act on `reason`; this is for the person reading a log. */
export const BOOT_REFUSAL_MESSAGES: Record<BootRefusalReason, string> = {
  'host-booting': 'Another device is still booting on this Mac. Try again once it has settled.',
  'host-memory-critical': 'This Mac is critically short of memory. Try again once it has recovered.',
  'host-at-capacity': 'This Mac already runs as many automation devices as it allows, and all of them are in use.',
}

/** A boot as the boot gate holds it: the frame it will forward and the socket that asked, which any answer goes to. */
type HeldBoot = { ws: WebSocket; msg: Inbound<'device:boot'>; cost: 'cold' | 'warm'; booterClass: BooterClass }

interface BootAdmissionDeps {
  sessions: Pick<SessionManager, 'getResources' | 'noteBootSent'>
  capacity: Pick<DeviceCapacity, 'planFor' | 'evict' | 'freeOneForMemory'>
  pendingBoots: Pick<PendingBoots, 'remember'>
  installs: Pick<Installs, 'forget'>
  captures: Pick<CaptureStore, 'isRecording'>
  captureRelay: Pick<CaptureRelay, 'mcpArmed' | 'bootSent'>
  dispatchTarget: SessionGate['dispatchTarget']
  /** Whether the viewer on this socket is outside the relay's network. */
  isExternal: (ws: WebSocket) => boolean
}

/**
 * Whether and when a boot goes to its agent, and how loaded its Mac is. `HostBootGate` keeps whose turn it is on each
 * Mac; this asks it, carries out what it decides and wakes it at its next deadline.
 */
export class BootAdmission {
  /** One cold boot at a time per Mac. */
  private readonly gate: HostBootGate<HeldBoot>
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false
  private readonly threshold = resourceThreshold()

  constructor(
    private readonly deps: BootAdmissionDeps,
    timing: Partial<GateTiming> = {},
    private readonly now: () => number = () => Date.now(),
  ) {
    this.gate = new HostBootGate<HeldBoot>(now, { ...GATE_DEFAULTS, ...timing })
  }

  /** `device:boot`, and the boot a lease sends for the device it chose. */
  request(ws: WebSocket, msg: Inbound<'device:boot'>): void {
    const boot = this.deps.dispatchTarget(ws, msg.sessionId)
    if (!boot.ok) {
      sendTo(ws, {
        type: 'device:boot-error',
        sessionId: msg.sessionId,
        requestId: msg.requestId,
        message: boot.message,
      })
      return
    }
    // The device is the session's, never the frame's: `dispatchTarget` judges `sessionId` alone and the agent boots, or
    // with `full-erase` wipes, the `payload.deviceId` it receives. Same rule as `device:shutdown`.
    if (msg.payload.deviceId !== boot.session.deviceId) {
      sendTo(ws, { type: 'device:boot-error', sessionId: msg.sessionId, requestId: msg.requestId, message: DEVICE_NOT_SESSIONS })
      return
    }
    // Tag the boot with whether the viewer is external (public IP) so the agent can pick the
    // downscale tier. The browser already reports secureContext in the payload.
    //
    // **Mutating the parse product, not the frame that arrived**, which is what makes this safe as
    // well as correct: `payload` is a fresh object the parser built, so `raw` is untouched. The
    // presence check the old line carried is gone because the schema requires the payload — and
    // `external` is deliberately not declared on `DeviceBoot`, since the browser never sends it.
    (msg.payload as Record<string, unknown>)['external'] = this.deps.isExternal(ws)
    // Whether an automation client (flow runner, MCP) is booting, so the iOS agent can start its UI-tree runner
    // now instead of inside the first selector step's timeout. Only the holder can boot (`dispatchTarget`), so the
    // holder's kind is the booter's. A person's boot warms nothing: their keyboard and field reads come from inside the
    // app (ios-agent AGENTS.md, "App observer"), and an attached runner made a busy app lag.
    ;(msg.payload as Record<string, unknown>)['automation'] = isAiClientKind(boot.session.holderKind)
    // This relay keeps what an agent observes a recorded touch hit (`capture:touched`): an agent sends them only when
    // told so, since an older relay logs every message type it does not know.
    ;(msg.payload as Record<string, unknown>)['touchObservations'] = true
    // Whether Flow Capture records the person: the iOS agent turns record-time observation and app accessibility on by
    // it. Ungated by memory: neither starts anything on the Mac (app accessibility measured at 13–21 MB an app), and a
    // gate here turned every touch observation off for a boot on a busy Mac.
    ;(msg.payload as Record<string, unknown>)['observed'] = this.deps.captures.isRecording(boot.session.id, captureHolder(boot.session))
      // An MCP holder that armed observation keeps it across its own boots: without this, the `boot_device` an MCP
      // client sends after arming would turn it off on both agents (design review 2 of L6a).
      || this.deps.captureRelay.mcpArmed(boot.session)
    if (boot.session.keyboardResetOwed && hasCapability(boot.session.agentCapabilities, 'keyboard-reset')) {
      // Ahead of the boot, which the agent then finishes before it resets (it waits for the boot's keyboard sync).
      sendTo(boot.session.agentSocket, { type: 'device:keyboard-reset', sessionId: boot.session.id })
      boot.session.keyboardResetOwed = false
    }
    const cost = classifyBoot(boot.session.deviceStatus, msg.payload, boot.session.deviceServiceTier)
    const booterClass: BooterClass = isAiClientKind(boot.session.holderKind) ? 'automated' : 'interactive'
    // The automation cap is decided before the gate and acted on after it: an idle device is shut down to make
    // room only if this boot actually goes, so a boot the gate refuses costs nobody their device.
    const capacity = cost === 'cold' && booterClass === 'automated' ? this.deps.capacity.planFor(boot.session) : { ok: true as const, evict: [] }
    if (!capacity.ok) {
      sendTo(ws, {
        type: 'device:boot-error', sessionId: msg.sessionId, requestId: msg.requestId,
        reason: 'host-at-capacity', message: BOOT_REFUSAL_MESSAGES['host-at-capacity'],
      })
      return
    }
    // The boot gate decides whether this goes now, waits (a person), or is refused (automation).
    const effects = this.gate.admit({
      hostKey: hostKeyOf(boot.session),
      sessionId: msg.sessionId,
      requestId: msg.requestId,
      cost,
      booterClass,
      message: { ws, msg, cost, booterClass },
    })
    const goes = effects.some((fx) => fx.kind === 'deliver' && fx.requestId === msg.requestId)
    const critical = effects.some((fx) => fx.kind === 'refuse' && fx.requestId === msg.requestId && fx.reason === 'host-memory-critical')
    this.apply(effects)
    if (goes) for (const id of capacity.evict) this.deps.capacity.evict(id)
    // Idle automation devices are what fills a Mac this way, and while it is critical no boot gets far enough to
    // shut one down for the cap. So the refusal itself frees one — the oldest idle, never one in use, and not
    // while an earlier one on this Mac is still shutting down.
    else if (critical) this.deps.capacity.freeOneForMemory(boot.session)
  }

  /** Tell the gate what happened, and carry out what it decides: another boot may go to its agent before this returns. */
  event(ev: GateEvent): void {
    this.apply(this.gate.onEvent(ev))
  }

  /** An agent's report on its Mac. `session` is any of that agent's. */
  sampled(session: Session, resources: AgentResources): void {
    this.event({ kind: 'sample', hostKey: hostKeyOf(session), cpuPercent: resources.cpuPercent })
    // No reading is not "normal": an agent that cannot read pressure, beside one that can, would clear it every 5 s.
    const pressure = resources.memoryPressure
    if (pressure !== undefined) this.event({ kind: 'pressure', hostKey: hostKeyOf(session), critical: pressure === 'critical' })
  }

  /** What an automated cold boot of this device would be refused for now, or null. Records nothing. */
  wouldRefuseAutomated(session: Session): BootRefusalReason | null {
    return this.gate.wouldRefuseAutomated(hostKeyOf(session))
  }

  /**
   * The `session:start` resource gate's reading of a session's Mac, before the per-join memory exemption.
   * One reading for the gate and the device listing, so the dashboard's Mac card shows what a join would meet
   * rather than a threshold of its own (the card used to recompute 80 % and block on it, which disagreed with the
   * relay as soon as the relay grew exceptions). Null when the agent has sent no sample, or is away — its last
   * sample is the dead socket's, and an overloaded Mac is a common reason to restart an agent: fail open.
   *
   * While a boot holds this Mac's slot the CPU is that boot's, and the boot gate already decides when the next one
   * may start. A join is not a boot: refusing it would lock a person out of a device that is already up for the
   * 30–90 s the boot takes to settle.
   */
  loadOf(session: Session): { cpuOver: boolean; memOver: boolean; over: boolean } | null {
    if (session.agentSocket.readyState !== WebSocket.OPEN) return null
    const resources = this.deps.sessions.getResources(session.agentSocket)
    if (!resources) return null
    const cpuOver = resources.cpuPercent > this.threshold && !this.gate.isBooting(hostKeyOf(session))
    const memOver = (resources.memUsedMB / resources.memTotalMB) * 100 > this.threshold
    return { cpuOver, memOver, over: cpuOver || memOver }
  }

  /**
   * What a person picking one of this agent's devices would meet, summarised for the Mac card. The same reading
   * `handleSessionStart` applies, with its memory exemption: a person rejoining a device the relay has up
   * (`readySent`) is not held to memory, so memory alone blocks the Mac only when there is no such device.
   */
  macAdmission(group: Session[]): MacAdmission {
    const load = this.loadOf(group[0]!)
    const memOver = load?.memOver ?? false
    return {
      booting: this.gate.isBooting(hostKeyOf(group[0]!)),
      overloaded: (load?.cpuOver ?? false) || (memOver && !group.some((s) => s.readySent)),
      memoryRefuses: memOver ? group.filter((s) => !s.readySent).map((s) => s.deviceId) : [],
    }
  }

  /** No wake-up is armed from here on, also not for what the closing sockets set off. */
  stop(): void {
    this.stopped = true
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
  }

  /** Carry out what the boot gate decided, then wake it at its next deadline. */
  private apply(effects: Effect<HeldBoot>[]): void {
    for (const fx of effects) {
      switch (fx.kind) {
        case 'deliver':
          this.forward(fx.message)
          break
        case 'refuse':
          sendTo(fx.message.ws, {
            type: 'device:boot-error', sessionId: fx.sessionId, requestId: fx.requestId, reason: fx.reason,
            message: BOOT_REFUSAL_MESSAGES[fx.reason],
          })
          break
        case 'waiting':
          sendTo(fx.message.ws, { type: 'device:boot-waiting', sessionId: fx.sessionId, requestId: fx.requestId, until: fx.until, reason: fx.reason })
          break
        case 'withdraw':
          sendTo(fx.message.ws, {
            type: 'device:boot-error', sessionId: fx.sessionId, requestId: fx.requestId,
            message: fx.why === 'replaced'
              ? 'Replaced by a newer boot request for this session'
              : 'The viewer left while this boot was waiting its turn on this Mac',
          })
          break
        case 'log':
          logger.info(`boot gate: ${fx.event} on ${fx.hostKey}${fx.sessionId ? ` (session ${fx.sessionId})` : ''}`)
          break
        default: {
          const never: never = fx
          throw new Error(`unhandled boot gate effect ${JSON.stringify(never)}`)
        }
      }
    }
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    const next = this.gate.nextDeadline()
    if (next !== null && !this.stopped) {
      this.timer = setTimeout(() => {
        this.timer = null
        this.apply(this.gate.tick())
      }, Math.max(0, next - this.now()))
    }
  }

  /**
   * Send a boot the gate let through. **Resolved again here** even when the gate answered at once: a held boot can
   * have outlived its holder's ownership or its agent, and one path for both keeps the two from drifting. A boot
   * that can no longer go is answered, and the gate is told so the slot it was given is not held for nothing.
   */
  private forward({ ws, msg, cost, booterClass }: HeldBoot): void {
    const boot = this.deps.dispatchTarget(ws, msg.sessionId)
    if (!boot.ok) {
      sendTo(ws, { type: 'device:boot-error', sessionId: msg.sessionId, requestId: msg.requestId, message: boot.message })
      this.event({ kind: 'boot-error', sessionId: msg.sessionId, requestId: msg.requestId })
      return
    }
    if (cost === 'cold') {
      noteColdBoot(boot.session, msg.requestId, booterClass, this.now())
    }
    // Tracked by the socket it actually goes to (#885): a rebind invalidates only the boots
    // tied to the replaced socket, so a boot dispatched after the rebind stays answerable.
    this.deps.pendingBoots.remember(msg.sessionId, msg.requestId, boot.session.agentSocket)
    this.deps.sessions.noteBootSent(msg.sessionId)
    // `=== 'full-erase'`, never truthy: the dashboard sends `app-only` on every boot, which erases nothing.
    if (msg.payload.resetMode === 'full-erase' || msg.payload.runReset) this.deps.installs.forget(boot.session, 'The device is being reset')
    // A person's boot that waited at the gate goes to whoever holds the device now: an MCP holder that took it meanwhile
    // decides by its own arming, not by the recording the boot was received under (CodeRabbit, #1243).
    if (boot.session.holderKind === 'mcp') (msg.payload as Record<string, unknown>)['observed'] = this.deps.captureRelay.mcpArmed(boot.session)
    this.deps.captureRelay.bootSent(boot.session, msg.requestId, (msg.payload as Record<string, unknown>)['observed'] === true)
    // The parse product, so a key a viewer appended from devtools is gone before the agent sees it.
    boot.session.agentSocket.send(JSON.stringify(msg))
  }
}
