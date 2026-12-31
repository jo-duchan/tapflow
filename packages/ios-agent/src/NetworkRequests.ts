import type { NetworkError, NetworkState } from '@tapflowio/protocol'
import type { SessionBoots } from './SessionBoots.js'
import type { SimulatorNetwork } from './SimulatorNetwork.js'

/** A session, for its device's network. */
export interface NetworkSession {
  deviceId: string
  sessionId: string
  boots: Pick<SessionBoots, 'seq'>
}

export interface NetworkRequestsDeps {
  network: Pick<SimulatorNetwork, 'setOffline' | 'state'>
  sessions(): Iterable<NetworkSession>
  session(sessionId: string): NetworkSession | undefined
  /** The session's device when it is up, asked of simctl when the agent does not know. */
  deviceFor(sessionId: string): Promise<string | undefined>
  send(message: NetworkState | NetworkError): void
}

/**
 * Taking a session's device offline and back (`network:set`), and telling viewers its network state: asked for, and when a
 * device stopped being held offline. The switch itself is `SimulatorNetwork`'s.
 *
 * **One per agent**: requests of every session are looked up in the order they came.
 */
export class NetworkRequests {
  /** The lookups ahead of the switches, one at a time: `deviceFor` can wait on simctl, and a cancelled flow's `online`
   *  overtook its `offline`. The switches themselves queue in `SimulatorNetwork`, with the boots. */
  private lookups: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: NetworkRequestsDeps) {}

  async set({ sessionId, requestId, payload: request }: { sessionId: string; requestId: string; payload: unknown }): Promise<void> {
    // `?? {}` and a re-check of a field the relay's schema already requires: this owes a
    // reply, and a cast that dereferences a missing payload rejects with nobody to answer for it —
    // nothing at all, the one failure a requester cannot tell from a hung device.
    const { offline } = (request ?? {}) as { offline?: boolean }
    if (typeof offline !== 'boolean') {
      this.deps.send({
        type: 'network:error', sessionId, requestId,
        message: 'network:set payload must carry a boolean `offline`.',
      })
      return
    }
    const seq = this.deps.session(sessionId)?.boots.seq
    const lookup = this.lookups.then(() => this.deps.deviceFor(sessionId))
    this.lookups = lookup.catch(() => {})
    const deviceId = await lookup
    // A boot clears the network, and this was asked of the device before it.
    if (deviceId && this.deps.session(sessionId)?.boots.seq !== seq) {
      this.deps.send({
        type: 'network:error', sessionId, requestId,
        message: 'The device was restarted before its network was changed — try again.',
      })
      return
    }
    if (!deviceId) {
      this.deps.send({
        type: 'network:error', sessionId, requestId,
        message: 'No booted device — boot one before changing its network.',
      })
      return
    }
    try {
      const payload = await this.deps.network.setOffline(deviceId, offline)
      this.deps.send({ type: 'network:state', sessionId, requestId, payload })
    } catch (e: unknown) {
      this.deps.send({
        type: 'network:error', sessionId, requestId,
        message: e instanceof Error ? e.message : String(e),
      })
    }
  }

  /**
   * Send the current state to a session.
   *
   * Uncorrelated on purpose: this answers `device:ready` and a viewer's re-join, neither of which is a
   * request anyone is waiting on. Silent with no device, for the same reason `network:error` would be
   * addressed to nobody.
   */
  async report(sessionId: string): Promise<void> {
    const deviceId = await this.deps.deviceFor(sessionId)
    if (!deviceId) return
    this.deps.send({ type: 'network:state', sessionId, payload: this.deps.network.state(deviceId) })
  }

  /**
   * A device that was offline stopped being enforced — tell whoever is watching it.
   *
   * **Uncorrelated, and it has to be**: nobody asked. `network:error` is the wrong carrier for the
   * same reason — that type is *"a `network:set` that could not be dispatched"*, and this is not a
   * request failing. `network:state` already supports an unsolicited frame; the viewer re-join path
   * has been sending one since #614.
   *
   * **Every session holding the device, not one.** A device can sit behind two sessions, and the one
   * that happened to make the last request is not necessarily the one whose tester is looking at it.
   *
   * Synchronous on purpose: `deviceFor` asks simctl before believing a device is up, and this runs
   * from a timer while something has just gone wrong with that device. The state being reported is
   * about the filter, not about whether the simulator is still booted.
   */
  enforcementLost(deviceId: string): void {
    for (const { deviceId: held, sessionId } of this.deps.sessions()) {
      if (held !== deviceId) continue
      this.deps.send({ type: 'network:state', sessionId, payload: this.deps.network.state(deviceId) })
    }
  }
}
