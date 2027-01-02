import { PlatformError } from '@tapflowio/agent-core'
import { isTcpPortFree } from './discovery.js'

/**
 * The gRPC ports emulators are launched with (`-grpc <port>`, unsecured localhost). A plain `-grpc` endpoint is unsecured;
 * without it the emulator opens its DEFAULT gRPC port with token auth, which our unauthenticated client can't use.
 *
 * **One per agent**: every emulator it launches must get its own port. A shared fixed 8554 makes a second emulator collide
 * and every session ends up streaming the first emulator (#stream-bleed).
 */
export class GrpcPorts {
  /** Ports reserved between the pick and the emulator actually binding them — avoids two concurrent
   *  boots racing onto the same port before either emulator has claimed it. */
  private readonly pending = new Set<number>()

  /** A free port, kept for the caller until it releases it. */
  async reserve(): Promise<number> {
    const base = Number(process.env.TAPFLOW_ANDROID_GRPC_PORT) || 8554
    for (let p = base; p < base + 200; p += 2) { // emulators conventionally use even ports
      if (this.pending.has(p)) continue
      // Reserve before the async probe so two concurrent boots can't both claim the same port.
      this.pending.add(p)
      let free = false
      try {
        free = await isTcpPortFree(p)
        if (free) return p
      } finally {
        if (!free) this.pending.delete(p)
      }
    }
    throw new PlatformError('No free gRPC port available for the emulator')
  }

  /** Once the emulator holds the port itself, or is not going to. */
  release(port: number): void {
    this.pending.delete(port)
  }
}
