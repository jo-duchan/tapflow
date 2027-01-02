import type http from 'http'
import { createLogger } from '@tapflowio/agent-core'
import { isTunnelIngress, proxiedWithoutForwardedFor } from './lib/clientAddress.js'

const logger = createLogger('relay')

/**
 * What the relay says about a reverse proxy set up so that it cannot tell who is on the other side. Each of the two
 * warnings is written once for the life of the relay. Words only: who counts as local is `lib/clientAddress.ts`.
 */
export class ProxyWarnings {
  private saidMissing = false
  private saidUnlisted = false

  constructor(private readonly trustedProxies: string[]) {}

  /**
   * The rule a proxy has to follow, said once to whoever set the list: the case it covers (a proxy that
   * sends no forwarding header at all) is one no request-time check can see.
   */
  stateRule(): void {
    if (this.trustedProxies.length > 0) {
      logger.info(
        `Trusted proxies: ${this.trustedProxies.join(', ')}. A request from one of these without ` +
        'X-Forwarded-For is treated as coming from that address itself, so the proxy must send X-Forwarded-For.'
      )
    }
  }

  /**
   * Called on both doors — the WebSocket upgrade and every HTTP request — since `auth/init` and the logs
   * route decide locality on the HTTP side. Not on the tunnel listener, where every request is remote
   * whatever it carries.
   */
  forwardedForMissing(request: http.IncomingMessage, socketAddr: string): void {
    if (this.saidMissing || isTunnelIngress(request)) return
    const header = proxiedWithoutForwardedFor(socketAddr, request.headers, this.trustedProxies)
    if (!header) return
    logger.warn(
      `A request from a trusted proxy (TAPFLOW_TRUSTED_PROXIES) carried ${header} but no X-Forwarded-For. ` +
      'Without that header the relay cannot see the real client, so it treats the request as coming from the ' +
      'proxy itself: local, and so unauthenticated, when that address is loopback. Configure the proxy to ' +
      'send X-Forwarded-For. A proxy on this host can instead use the tunnel port, which is open only when a ' +
      'tunnel is configured or TAPFLOW_TUNNEL_PORT names a port.'
    )
    this.saidMissing = true
  }

  /** The opposite mistake: the header came from loopback, and no list says whose to believe. Not for the tunnel
   *  listener, where the header changes nothing about auth; the caller, which knows the door, leaves it out. */
  forwardedForUnlisted(socketAddr: string, forwardedFor: string | undefined): void {
    if (this.saidUnlisted) return
    if (this.trustedProxies.length > 0 || !forwardedFor) return
    const a = socketAddr.replace(/^::ffff:/, '')
    if (a === '::1' || a.startsWith('127.')) {
      logger.warn(
        'Received X-Forwarded-For from a loopback connection but TAPFLOW_TRUSTED_PROXIES is unset. ' +
        'If a same-host reverse proxy or `tailscale serve` forwards to this port, every client it forwards is ' +
        'treated as localhost (unauthenticated). Point it at the tunnel port instead (open only when a tunnel ' +
        'is configured or TAPFLOW_TUNNEL_PORT names a port), or set TAPFLOW_TRUSTED_PROXIES so the real ' +
        'client IP is used.'
      )
      this.saidUnlisted = true
    }
  }
}
