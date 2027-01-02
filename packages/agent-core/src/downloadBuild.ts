import fs from 'fs'
import http from 'http'
import https from 'https'
import { isLocalhostWss } from './utils/relayUrl.js'

/**
 * Thrown when the build could not be fetched. Distinct from an extraction failure **because the two
 * were indistinguishable and that was the bug**: the relay used to send its own filesystem path, the
 * agent handed it to `unzip`, and a file that was never there came back as
 * "check this is a simulator .app.zip" — so a perfectly good build looked corrupt.
 */
export class BuildDownloadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BuildDownloadError'
  }
}

/**
 * How long the transfer may go without a byte arriving.
 *
 * An **idle** limit, not a total one: a large build over a slow link is slow, not stuck, and cutting
 * it off by total elapsed time would fail the transfers most worth completing. What this catches is
 * a half-open socket — the relay notices a dropped connection by heartbeat in about a minute, and
 * without a limit here `node:https` waits forever, so the install promise never settles and the
 * `finally` that deletes the temp directory never runs.
 */
export const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000

/** `ws://host` → `http://host`. `new URL(...).origin` drops any path, query or trailing slash. */
export function httpOriginOf(relayUrl: string): string {
  const u = new URL(relayUrl)
  u.protocol = u.protocol === 'wss:' ? 'https:' : u.protocol === 'ws:' ? 'http:' : u.protocol
  return u.origin
}

/**
 * Fetches one build to `destPath` using a ticket the relay minted for this install.
 *
 * **`node:https`, not `fetch`.** `tapflow start --tls` gives the agent `wss://localhost`, whose
 * certificate is issued for a real domain and so never matches that host — the WebSocket already
 * makes exactly this exception (`isLocalhostWss`), and `fetch` cannot: it takes no per-request
 * `rejectUnauthorized`, and `undici` is not a dependency here. Using `fetch` would have turned a
 * working local setup into a failing one.
 *
 * **Size is checked against `expectedBytes`, which came over the WebSocket**, not against
 * `Content-Length`. That header is hop-by-hop: a proxy or tunnel that re-chunks the response drops
 * it, and a check that reads an absent header passes while looking at nothing — leaving a truncated
 * archive to be reported as a bad archive, which is the failure one layer up that this replaces.
 *
 * **A rejection means `destPath` is closed.** The caller deletes the directory around it next, and a file still being
 * opened could be created after the directory was listed: the delete failed with `ENOTEMPTY`, which left the directory
 * behind and, on Android, replaced the reason the download was refused.
 */
export function downloadBuild(opts: {
  relayUrl: string
  ticket: string
  destPath: string
  expectedBytes: number
  idleTimeoutMs?: number
}): Promise<void> {
  const { relayUrl, ticket, destPath, expectedBytes } = opts
  const origin = httpOriginOf(relayUrl)
  const url = new URL('/api/v1/build-download', origin)
  const client = url.protocol === 'https:' ? https : http

  return new Promise<void>((resolve, reject) => {
    let out: fs.WriteStream | undefined
    let failed = false
    /** The first failure is the one told; the ones it sets off on the other streams are not. */
    const fail = (err: BuildDownloadError): void => {
      if (failed) return
      failed = true
      if (!out || out.closed) { reject(err); return }
      out.once('close', () => reject(err))
      out.destroy()
    }
    const req = client.request(url, {
      method: 'GET',
      headers: { 'X-Tapflow-Build-Ticket': ticket },
      ...(url.protocol === 'https:' && isLocalhostWss(relayUrl) ? { rejectUnauthorized: false } : {}),
    }, (res) => {
      const status = res.statusCode ?? 0
      if (status !== 200) {
        // Drained so the socket can be reused and the server is not left writing into nothing.
        res.resume()
        reject(new BuildDownloadError(
          `The relay refused to send the build (HTTP ${status}). ` +
          (status === 410 ? 'The download window expired — try installing again.'
            : status === 404 ? 'The build may have been deleted from the relay.'
            : 'Check that the relay and this agent are the same version.'),
        ))
        return
      }

      let received = 0
      const file = out = fs.createWriteStream(destPath)
      // **Cut it off as it goes past, not after it lands.** Checking only on `finish` means the
      // whole body is written to disk first, and the idle timeout does not help: it bounds a
      // transfer that *stopped*, not one that keeps arriving. A file that grew between the relay's
      // stat and this request — or anything upstream sending an unbounded body — would fill the
      // agent's temp directory before anyone compared a number.
      res.on('data', (chunk: Buffer) => {
        received += chunk.length
        if (received > expectedBytes) {
          res.destroy()
          fail(new BuildDownloadError(
            `The build is larger than the relay said it would be — expected ${expectedBytes} bytes, ` +
            'and the transfer was stopped after that. Try installing again.',
          ))
        }
      })
      res.on('error', (err) => fail(new BuildDownloadError(`The build transfer failed: ${err.message}`)))
      file.on('error', (err) => { res.destroy(); fail(new BuildDownloadError(`Could not write the build to disk: ${err.message}`)) })
      file.on('finish', () => {
        if (received !== expectedBytes) {
          fail(new BuildDownloadError(
            `The build arrived incomplete — expected ${expectedBytes} bytes, got ${received}. ` +
            'The archive is not damaged; the transfer was cut short. Try installing again.',
          ))
          return
        }
        resolve()
      })
      res.pipe(file)
    })

    req.setTimeout(opts.idleTimeoutMs ?? DOWNLOAD_IDLE_TIMEOUT_MS, () => {
      req.destroy(new BuildDownloadError('The build download stalled — no data arrived before the timeout.'))
    })
    req.on('error', (err) => {
      fail(err instanceof BuildDownloadError ? err : new BuildDownloadError(`Could not reach the relay to download the build: ${err.message}`))
    })
    req.end()
  })
}
