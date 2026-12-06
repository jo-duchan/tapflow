import type { TapflowConfig, TunnelRuntime } from '@tapflowio/relay'
import { RatholeTunnel } from './rathole-tunnel.js'
import { TailscaleTunnel } from './tailscale-tunnel.js'
import { step, warn } from './print.js'
import type { TunnelPlugin, TunnelPorts } from './tunnel.js'

export type TunnelConfig = NonNullable<TapflowConfig['tunnel']>

export interface StartedTunnel {
  tunnel: TunnelPlugin | null
  publicUrl: string | null
}

/** How long a signal handler waits for the tunnel to stop before exiting anyway. */
export const TUNNEL_STOP_TIMEOUT_MS = 5000

/**
 * Stops the tunnel on the way out of the process, and only then lets the caller `process.exit`.
 *
 * rathole's `stop()` kills the VPS-side server over an awaited `ssh`; a handler that calls
 * `void tunnel.stop()` and exits on the next line leaves that server listening on the VPS until the
 * next start kills it by its pidfile. The wait is bounded so a hung SSH cannot hold Ctrl+C: after
 * `timeoutMs` the exit goes ahead and the next start cleans up as before. A `stop()` that rejects
 * is swallowed too — the process is exiting either way.
 */
export async function stopTunnelBeforeExit(tunnel: TunnelPlugin | null | undefined, timeoutMs = TUNNEL_STOP_TIMEOUT_MS): Promise<void> {
  if (!tunnel) return
  let timer: NodeJS.Timeout | undefined
  try {
    await Promise.race([
      Promise.resolve().then(() => tunnel.stop()).catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs)
        timer.unref?.()
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Builds the signal handlers of a command that may own a tunnel: `exitAfterTunnelStop(code)` is what
 * `process.on('SIGINT' | 'SIGTERM', …)` gets.
 *
 * The first signal runs `cleanup` once, prints `Stopping the tunnel…` when a tunnel is up (so the
 * wait of up to `TUNNEL_STOP_TIMEOUT_MS` after Ctrl+C does not look like a hang), waits for the
 * tunnel to stop and exits with that signal's code. A second signal while the tunnel is still
 * stopping exits at once with its own code: `stop()` is not called again and the user is not kept
 * waiting. Without a tunnel the first signal exits right after `cleanup`, as before.
 *
 * `tunnel` is read when the signal arrives, not when the handler is built, so a tunnel that
 * started after `process.on` is stopped too.
 */
export function tunnelExitHandlers(opts: { tunnel: () => TunnelPlugin | null | undefined, cleanup?: () => void, timeoutMs?: number }): (code: number) => () => Promise<void> {
  let stopping = false
  return (code: number) => async (): Promise<void> => {
    if (stopping) {
      process.exit(code)
      return
    }
    stopping = true
    opts.cleanup?.()
    const tunnel = opts.tunnel()
    if (tunnel) step('Stopping the tunnel…')
    await stopTunnelBeforeExit(tunnel, opts.timeoutMs)
    process.exit(code)
  }
}

/**
 * Build the configured tunnel, start it, and return its public URL.
 * On startup failure the relay keeps running — returns nulls so callers fall back to local-only.
 */
export async function startConfiguredTunnel(tunnelCfg: TunnelConfig, ports: TunnelPorts): Promise<StartedTunnel> {
  let tunnel: TunnelPlugin
  if (tunnelCfg.provider === 'tailscale') {
    tunnel = new TailscaleTunnel({ publicUrl: tunnelCfg.publicUrl })
  } else {
    const token = process.env.TAPFLOW_TUNNEL_TOKEN ?? ''
    if (!token) {
      warn('TAPFLOW_TUNNEL_TOKEN env var is required for rathole tunnel — continuing without a public tunnel.')
      return { tunnel: null, publicUrl: null }
    }
    tunnel = new RatholeTunnel({ serverAddr: tunnelCfg.serverAddr, publicUrl: tunnelCfg.publicUrl, token, ssh: tunnelCfg.ssh ?? undefined })
  }

  try {
    await tunnel.setupServer()
    const { publicUrl, warnings } = await tunnel.start(ports)
    step(`Tunnel ready — Public URL: ${publicUrl}`)
    for (const message of warnings ?? []) warn(message)
    return { tunnel, publicUrl }
  } catch (err) {
    console.warn(`Tunnel failed to start: ${err instanceof Error ? err.message : String(err)}`)
    return { tunnel: null, publicUrl: null }
  }
}

/**
 * What the relay is told about the tunnel that was just started. A TLS relay answers only HTTPS on its
 * port, so any http:// tunnel URL is an address nothing answers — a detected Tailscale URL always is one,
 * and a configured URL may be. Passing it on would put it into mail, dashboard links and CORS, so the relay
 * behaves as if the tunnel offered no address. rathole forwards raw TCP to the relay port, so a configured
 * http:// URL in front of a TLS relay was already dead before this rule.
 */
export function tunnelRuntimeFor(publicUrl: string | null, relayUsesTls: boolean): TunnelRuntime {
  if (publicUrl && relayUsesTls && /^http:\/\//i.test(publicUrl)) return { publicUrl: null }
  return { publicUrl }
}
