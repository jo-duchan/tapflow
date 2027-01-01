import { createKeyedSerialQueue, createLogger, PlatformError } from '@tapflowio/agent-core'
import type { NetworkError, NetworkState, NetworkStatePayload } from '@tapflowio/protocol'
import type { AdbWrapper } from './AdbWrapper.js'

const logger = createLogger('android-agent')

/**
 * The last airplane-mode value actually read off a session's device, and **only** the fallback for a read that fails —
 * never the answer. Every report still asks the device, because a remembered value cannot see one changed outside
 * tapflow. It exists because `NetworkNotSteerable.offline` is declared "still the device's real state", and the re-join
 * report (#614) has no moment behind it that measured one.
 *
 * **`undefined` until something is observed, rather than `false`.** The two are not the same claim: `false` says "on the
 * network" and the absent value says "not known". Reachable — a boot whose own read failed writes nothing here, and a
 * tester who then flips airplane mode in the emulator's own UI leaves a device that is offline, unreadable and never
 * observed. Answering `offline: false` for it is the one direction that hides the problem this feature exists to show,
 * so every producer answers `NetworkUnobserved` there instead, and the re-join report stays silent (#667).
 */
export interface ObservedNetwork {
  offline?: boolean
}

/** A session, for its device's network. */
export interface NetworkSession {
  sessionId: string
  deviceId: string
  /** Written here, and kept through the session's cleanup. */
  network: ObservedNetwork
}

export interface NetworkRequestsDeps {
  adb: Pick<AdbWrapper, 'getSerial' | 'airplaneMode' | 'setAirplaneMode'>
  session(sessionId: string): NetworkSession | undefined
  send(message: NetworkState | NetworkError): void
}

/**
 * Taking a session's device offline and back (#607), and telling viewers its network state: asked for, once it is ready,
 * and when a viewer comes back.
 *
 * Airplane mode, so the **OS** goes offline rather than the app being lied to. That is what makes the app's own
 * `ConnectivityManager` callbacks fire and the status bar follow, with nothing faked — measured on API 34: `dumpsys
 * connectivity` reports "Active default network: none" and a ping from the guest fails. iOS has to hook three layers to
 * reach the same place.
 *
 * **One per agent**, for its queue: a device's changes keep their order across a reconnect, which replaces the sessions.
 */
export class NetworkRequests {
  /**
   * One network change or report at a time per device, in the order they were asked for. Each is a read, a write and a
   * wait, so two at once could land in either order: a boot's clear over a flow's `offline`, or a cancelled run's
   * `online` under the `offline` it was undoing (#1552). iOS serialises for the same reason (`SimulatorNetwork`).
   *
   * A turn needs no bound of its own: `AdbWrapper` kills each of its commands at 5 s, so none holds the queue for good
   * and none resumes after a later turn has started.
   */
  private readonly queue = createKeyedSerialQueue()

  constructor(private readonly deps: NetworkRequestsDeps) {}

  /** `network:set`. Not `async`: a malformed request is answered before this returns. */
  set({ sessionId, requestId, payload: request }: { sessionId: string; requestId: string; payload: unknown }): void {
    // `?? {}` and a re-check of a field the relay's schema already requires: this owes a reply, and the ws dispatch
    // swallows a synchronous throw (see `input:button`), so a cast that dereferences a missing payload answers nothing
    // at all — the one failure the requester cannot tell from a hung device. A malformed frame gets a `network:error`
    // because it could not be dispatched, which is the same reason the no-device case does.
    const { offline } = (request ?? {}) as { offline?: boolean }
    if (typeof offline !== 'boolean') {
      this.deps.send({
        type: 'network:error', sessionId, requestId,
        message: 'network:set payload must carry a boolean `offline`.',
      })
      return
    }
    void this.setAndAnswer(sessionId, requestId, offline)
  }

  /**
   * The switch itself, for the WS path and the capability: they answer the same question, and had drifted apart. Null
   * when no device is up. The serial is read in the turn: an emulator can stop while the turn waits, and its serial goes
   * to the next one started.
   */
  switch(session: NetworkSession, offline: boolean): Promise<NetworkStatePayload | null> {
    return this.queue(session.deviceId, () => this.switchInTurn(session, offline))
  }

  /** The device's state now, for the capability. Not queued: it may be read in the middle of a change. */
  async read(session: NetworkSession, serial: string): Promise<NetworkStatePayload> {
    const payload = await this.readDevice(serial, session.network.offline)
    // An observation, so it is remembered like the other paths' reads — otherwise a position this read had just seen
    // would come back as "nobody knows" on the next failure.
    if (payload.available) session.network.offline = payload.offline
    return payload
  }

  /**
   * Put a device back on the network if the last session left it off. What it saw is remembered in the turn rather than
   * handed back to the boot: the report after the ready falls back to it, and a `network:set` that ran in between has
   * written something newer there.
   *
   * **Guarded by the boot like every other await in the boot path**: this writes to the device, and a boot that has
   * been superseded must not — the read is an adb round trip, and the newer boot may have a person on it by then.
   *
   * Never fails the boot. A device that cannot be cleared is reported as it is.
   */
  async clearAtBoot(session: NetworkSession, isStale: () => boolean): Promise<void> {
    try {
      await this.queue(session.deviceId, async () => {
        const serial = this.deps.adb.getSerial(session.deviceId)
        if (isStale() || !serial) return
        // Conditional: an already-online device is left alone, so an ordinary boot writes no setting nobody asked about.
        session.network.offline = await this.deps.adb.airplaneMode(serial)
        if (isStale() || !session.network.offline) return
        const cleared = await this.deps.adb.setAirplaneMode(serial, false)
        if (cleared.confirmed) session.network.offline = cleared.offline
      })
    } catch (e) {
      // An image that cannot do this has nothing to clear. The report after the ready says so.
      logger.warn('could not clear airplane mode on boot:', (e as Error).message)
    }
  }

  /**
   * Put a held device back on the network before a replay (`device:run-reset`), and tell its viewer. Rejects when it
   * stays off. Read first, as a boot does: an online device is left alone and no setting is written.
   */
  async resetForRun(deviceId: string, sessionId: string): Promise<void> {
    const offline = await this.queue(deviceId, async () => {
      // Read in the turn, as `switch` does.
      const serial = this.deps.adb.getSerial(deviceId)
      if (!serial) throw new PlatformError('the device is not running')
      let now = await this.deps.adb.airplaneMode(serial)
      if (now) now = (await this.deps.adb.setAirplaneMode(serial, false)).offline
      await this.send(sessionId, 'device-ready', now)
      return now
    })
    if (offline) throw new PlatformError('the device stayed in airplane mode')
  }

  /**
   * The report after `device:ready`: the first of the three unsolicited producers the protocol names. Without it a viewer
   * opening a session has no idea whether this device is on the network. Queued behind any `network:set` already running,
   * so a read taken before that one lands cannot be sent after its answer.
   */
  reportReady(deviceId: string, sessionId: string, isStale: () => boolean): void {
    void this.queue(deviceId, async () => {
      if (!isStale()) await this.send(sessionId, 'device-ready')
    }).catch((e: unknown) => { logger.warn('network report failed:', (e as Error).message) })
  }

  /**
   * The relay asks on a viewer's re-join (`network:request-state`, #614). Uncorrelated both ways: the reply is a report,
   * and nothing is waiting on it. Behind a change already running, so what it read before that change cannot arrive
   * after its answer.
   */
  report(sessionId: string): void {
    const session = this.deps.session(sessionId)
    if (!session) return
    void this.queue(session.deviceId, () => this.send(sessionId, 're-join'))
      .catch((e: unknown) => { logger.warn('network report failed:', (e as Error).message) })
  }

  private async setAndAnswer(sessionId: string, requestId: string, offline: boolean): Promise<void> {
    const session = this.deps.session(sessionId)
    const payload = session ? await this.switch(session, offline) : null
    if (payload === null) {
      this.deps.send({
        type: 'network:error', sessionId, requestId,
        message: 'No booted device — boot one before changing its network.',
      })
      return
    }
    this.deps.send({ type: 'network:state', sessionId, requestId, payload })
  }

  private async switchInTurn(session: NetworkSession, offline: boolean): Promise<NetworkStatePayload | null> {
    const serial = this.deps.adb.getSerial(session.deviceId)
    if (!serial) return null
    // What the device says now. Only used when the **write** fails, where the device is unchanged
    // and this is still true — every other path reports what the wrapper observed after writing.
    //
    // **The last confirmed value is the fallback, not `false`.** Two failures in a row — this read and
    // then the write — used to answer `offline: false` for a device the agent had already confirmed
    // offline, which draws an online control over a device whose app can reach nothing.
    const before = await this.readDevice(serial, session.network.offline)
    // A read that succeeded is an observation. Someone flipping airplane mode in the emulator's own UI
    // between the boot read and this toggle is seen here and nowhere else, so without this a later
    // unreadable device falls back past it to the older value.
    if (before.available) session.network.offline = before.offline

    let result: { confirmed: boolean; offline: boolean }
    try {
      result = await this.deps.adb.setAirplaneMode(serial, offline)
    } catch (e) {
      // The write itself failed: nothing reached the device. An image whose `cmd connectivity`
      // predates the subcommand lands here — **and so does a device mid-reboot and a dropped adb
      // connection**, which is why this is `state-unconfirmed` rather than a verdict about the
      // device. Nothing in the failure separates them, and calling it permanent tells a tester to
      // give up on a device that is twenty seconds from working. `unsupported-device` is reserved for
      // the one shape that does say so on its own — see `classifyWrite`.
      //
      // **An answer, not a failure.** The viewer needs to say this and stay usable; `network:error`
      // is for a request that could not be dispatched at all, which is a different fix for the tester.
      logger.warn('airplane mode write failed:', (e as Error).message)
      return writeFailed(before)
    }

    // `result.offline` is what the wrapper saw where it could see anything, and the requested value
    // where the read-back failed — never the value this agent held before the write. The write
    // happens before the confirmation, so a state it could not confirm is still more likely to be the
    // requested one than the old one. Reporting the old value here is how an offline device gets
    // rendered as online, which is the failure this whole feature exists to avoid. **Which of those
    // two an unconfirmed result is, is the whole discriminator** — see `classifyWrite`.
    //
    // Remembered so a later re-join whose own read fails has something to fall back to. Only a
    // **confirmed** result counts — an unconfirmed one is already a guess, and standing one guess on
    // another is how a stale value outlives the thing it described.
    if (result.confirmed) session.network.offline = result.offline
    return classifyWrite(result, offline)
  }

  /**
   * Send the current state with no correlator — this is a report, not an answer.
   *
   * `lastKnownOffline` defaults to what this device was last *observed* doing rather than to `false`, because the
   * re-join report (#614) has no freshly measured value to pass. `false` there would answer "online" for a device that
   * is offline and momentarily unreadable, which `NetworkNotSteerable.offline` forbids.
   *
   * Silent with no device, deliberately: nobody asked, so there is no requester to answer and `network:error` would be
   * addressed to no one.
   *
   * **`trigger` decides what a device never read gets, and the two differ on purpose.** `device:ready` is a report the
   * protocol promises, so it goes — as `NetworkUnobserved`. A re-join stays silent: the viewer reaches `unknown` through
   * its own deadline, and on a released dashboard, which reads a missing `offline` as online, that silence is the honest
   * path (see `NetworkUnobserved`).
   */
  private async send(sessionId: string, trigger: 'device-ready' | 're-join', lastKnownOffline?: boolean): Promise<void> {
    const session = this.deps.session(sessionId)
    const serial = session && this.deps.adb.getSerial(session.deviceId)
    if (!serial) return
    const payload = await this.readDevice(serial, lastKnownOffline ?? session.network.offline)
    if (trigger === 're-join' && payload.offline === undefined) return
    // Only an observed value enters the memory — a failed read has nothing to record, since what it returns *is* the
    // memory, or a value the caller just had from the device, which may be one it could not confirm (`resetForRun`).
    if (payload.available) session.network.offline = payload.offline
    this.deps.send({ type: 'network:state', sessionId, payload })
  }

  /**
   * Read the device's current network state.
   *
   * **Reads the device, never a flag this agent kept.** A remembered value cannot see a device left
   * offline by a previous session, one changed outside tapflow, or one that survived an agent
   * restart — and every one of those ends with the viewer showing the opposite of what is true.
   *
   * `lastKnownOffline` is the fallback for a read that fails, **not** `false`: a device that is
   * offline and can no longer be read is still offline, and reporting it as online renders the
   * control in the position that hides the problem. **With no fallback there is no position at all**
   * — the device has never been read — and the answer says so rather than defaulting one (#667).
   */
  private async readDevice(serial: string, lastKnownOffline: boolean | undefined): Promise<NetworkStatePayload> {
    try {
      return { offline: await this.deps.adb.airplaneMode(serial), available: true }
    } catch (e) {
      logger.warn('airplane mode read failed:', (e as Error).message)
      if (lastKnownOffline === undefined) return { available: false, reason: 'state-unconfirmed' }
      return { offline: lastKnownOffline, available: false, reason: 'state-unconfirmed' }
    }
  }
}

/**
 * Turn a `setAirplaneMode` result into what the viewer is told.
 *
 * **Both unconfirmed shapes are `{ confirmed: false, offline: boolean }` and only the value tells
 * them apart** — the discriminator that used to live nowhere (#618). `AdbWrapper` returns the
 * value it *read* when the read-back succeeded, and the value that was *requested* when the
 * read-back failed, so:
 *
 * - `offline !== requested` — the read-back succeeded and the device had not moved. The write was
 *   accepted and did nothing: `unsupported-device`. **Not "an image that does not support this"** —
 *   that image throws from the write and lands in `writeFailed`, which `AdbWrapper` now records
 *   at the return it describes. What reaches this branch is unmeasured, so the member names the
 *   observation and a consumer keeps offering the retry.
 * - `offline === requested` — nothing was observed, or the device still had a network 5 s after going offline (not
 *   seen on any image measured). `state-unconfirmed`, which a retry may fix. A later report reads only the setting,
 *   so it does not repeat that doubt.
 */
function classifyWrite(result: { confirmed: boolean; offline: boolean }, requested: boolean): NetworkStatePayload {
  if (result.confirmed) return { offline: result.offline, available: true }
  return {
    offline: result.offline,
    available: false,
    reason: result.offline === requested ? 'state-unconfirmed' : 'unsupported-device',
  }
}

/**
 * The answer to a write that threw: nothing reached the device, so it is where `before` found it —
 * which is now unconfirmed. `before` passes through when it is already a failed read, so a device
 * never observed keeps **no** `offline` key rather than gaining one set to `undefined`, which would
 * disagree with the same frame after serialisation under `'offline' in p`.
 */
function writeFailed(before: NetworkStatePayload): NetworkStatePayload {
  return before.available ? { offline: before.offline, available: false, reason: 'state-unconfirmed' } : before
}
