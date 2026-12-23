import { WebSocket } from 'ws'
import type { SessionInfo } from '@tapflowio/protocol'
import { config, assertInstallDir } from '@tapflowio/relay'
import { isLocalhostWss } from '@tapflowio/agent-core/utils'
import { describeConnectError } from '@tapflowio/flow-runner'
import { DIM, BOLD, GREEN, YELLOW, RED, R } from '../lib/print.js'

export async function cmdStatus(opts: { relay?: string }): Promise<void> {
  assertInstallDir()
  // A relay with a `tls` block answers only over HTTPS, so the default scheme follows it.
  const scheme = config.tls ? 'wss' : 'ws'
  const defaultRelay = config.relay.url ?? `${scheme}://localhost:${config.local.port}`
  const relayUrl = (opts.relay ?? defaultRelay).replace(/^http/, 'ws')

  console.log(`\n  Connecting to ${relayUrl}…\n`)
  console.log(`  ${DIM}● agent  ◉ in use  ○ idle${R}\n`)

  await new Promise<void>((resolve, reject) => {
    // `tapflow start` terminates TLS with a domain certificate that cannot name localhost, so the
    // agents accept it for a loopback wss URL only (isLocalhostWss). External relays keep full
    // verification, and keep the plain `new WebSocket(url)` call.
    const wsOptions = isLocalhostWss(relayUrl) ? { rejectUnauthorized: false } : undefined
    const ws = wsOptions ? new WebSocket(relayUrl, wsOptions) : new WebSocket(relayUrl)
    const timeout = setTimeout(() => {
      ws.terminate()
      reject(new Error(`Could not connect to relay at ${relayUrl} (5s timeout)`))
    }, 5000)

    ws.on('open', () => ws.send(JSON.stringify({ type: 'agents:list' })))

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString())
        if (msg.type !== 'agents:listed') return

        clearTimeout(timeout)
        ws.close()

        const sessions: SessionInfo[] = msg.sessions ?? []

        if (sessions.length === 0) {
          console.log(`  ${DIM}No agents connected.${R}\n`)
        } else {
          let totalDevices = 0
          let activeSessions = 0

          for (const session of sessions) {
            const platformLabel = session.platform === 'ios' ? 'iOS' : session.platform === 'android' ? 'Android' : session.platform
            const platformSuffix = platformLabel ? `  ${DIM}(${platformLabel})${R}` : ''
            console.log(`  ${BOLD}${GREEN}●${R} ${BOLD}${session.agentName}${R}${platformSuffix}`)
            for (const device of session.devices ?? []) {
              // The relay sends `busy` (a live session holds it) and `holder` (set for an AI client only).
              // A person's session is busy without a name, so there is nothing to show after the arrow.
              const occupied = device.busy || !!device.holder
              const dot = occupied ? `${YELLOW}◉${R}` : `${DIM}○${R}`
              const who = device.holder ? `  ${DIM}← ${device.holder.user} (${device.holder.kind})${R}` : ''
              console.log(`      ${dot}  ${device.name}${who}`)
              totalDevices++
              if (occupied) activeSessions++
            }
            console.log()
          }

          console.log(`  ${DIM}${sessions.length} agent(s) · ${totalDevices} device(s) · ${activeSessions} active session(s)${R}\n`)
        }

        resolve()
      } catch { /* ignore non-agents:listed messages */ }
    })

    ws.on('error', (err) => {
      clearTimeout(timeout)
      reject(err)
    })
  }).catch((err: unknown) => {
    console.error(`\n  ${RED}✗${R}  ${describeConnectError(err)}\n`)
    process.exit(1)
  })
}
