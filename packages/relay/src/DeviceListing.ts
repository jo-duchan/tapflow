import type { WebSocket } from 'ws'
import type { BootAdmission } from './admission/BootAdmission.js'
import { withDevicePrefs } from './api/devicePrefs.js'
import type { SessionManager } from './SessionManager.js'
import type { SocketLiveness } from './SocketLiveness.js'
import { sendTo } from './wire.js'

/** The devices there are, as the client asking may see and use them. */
export class DeviceListing {
  constructor(
    private readonly sessions: Pick<SessionManager, 'list'>,
    private readonly boots: Pick<BootAdmission, 'macAdmission'>,
    private readonly liveness: Pick<SocketLiveness, 'isAlive'>,
    private readonly who: { ownerOf: (ws: WebSocket) => string; userOf: (ws: WebSocket) => string },
  ) {}

  answer(ws: WebSocket): void {
    sendTo(ws, {
      type: 'agents:listed',
      sessions: withDevicePrefs(
        this.sessions.list(this.who.ownerOf(ws), (holder) => this.liveness.isAlive(holder), (group) => this.boots.macAdmission(group), this.who.userOf(ws)),
        this.who.userOf(ws),
      ),
      features: ['device-lease', 'launch-options', 'launch-restart', 'capture-observe'],
    })
  }
}
