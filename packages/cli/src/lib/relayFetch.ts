import https from 'node:https'
import { config } from '@tapflowio/relay'
import { isLocalhostWss } from '@tapflowio/agent-core/utils'

/**
 * The relay on this machine. A relay with a `tls` block answers HTTPS only, so the scheme follows
 * it, the same way `tapflow status` picks `wss`.
 */
export function localRelayBase(): string {
  return `${config.tls ? 'https' : 'http'}://localhost:${config.local.port}`
}

/**
 * `fetch`, except that an HTTPS URL on this machine accepts the relay's certificate.
 *
 * A relay with a domain certificate cannot be verified under `localhost`, and `fetch` takes no
 * per-request `rejectUnauthorized` (`undici` is not a dependency), so a loopback HTTPS URL goes
 * through `node:https`. The agents make the same exception for `wss://localhost` (`isLocalhostWss`):
 * traffic to loopback never leaves the machine. Every other URL keeps plain `fetch` and full
 * verification.
 */
export function relayFetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<Response> {
  if (!url.startsWith('https:') || !isLocalhostWss(url.replace(/^https:/, 'wss:'))) {
    return init ? fetch(url, init) : fetch(url)
  }
  return new Promise<Response>((resolve, reject) => {
    const req = https.request(url, { method: init?.method ?? 'GET', headers: init?.headers, rejectUnauthorized: false }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('error', reject)
      res.on('end', () => {
        const status = res.statusCode ?? 0
        const headers = new Headers()
        for (const [name, value] of Object.entries(res.headers)) {
          if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
        }
        const bodyless = status === 204 || status === 205 || status === 304
        resolve(new Response(bodyless ? null : Buffer.concat(chunks), { status, headers }))
      })
    })
    req.on('error', reject)
    req.end(init?.body)
  })
}
