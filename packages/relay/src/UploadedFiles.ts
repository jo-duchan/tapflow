import fs from 'fs'
import type http from 'http'
import path from 'path'
import { getDb } from './db.js'
import { json } from './router.js'
import { BuildTicketStore } from './lib/buildTickets.js'
import { fileExists, MIME_TYPES } from './lib/servedFile.js'

/**
 * Uploaded files on their way out: to a signed-in viewer by path, and to an agent, one build for one ticket. Who may
 * ask by path is the caller's to check first.
 */
export class UploadedFiles {
  private readonly tickets = new BuildTicketStore()

  constructor(private readonly uploadsDir: string, private readonly now: () => number = () => Date.now()) {}

  /** What lets an agent download this build once. Mint it only where the session's owner has been checked. */
  ticketFor(buildId: number, filePath: string): string {
    return this.tickets.mint(buildId, filePath, this.now())
  }

  /**
   * Serves one build to the agent that was just told to install it.
   *
   * **The ticket is the whole credential, and it travels in a header.** No PAT is asked for —
   * requiring one would break `tapflow start`, whose agent connects on loopback with no token at
   * all. In a URL the ticket would reach the request log the first time this handler threw
   * (`router.ts` logs `${method} ${url}`, and its redaction only knows PAT and JWT shapes) and every
   * reverse proxy's access log besides.
   *
   * The three failures are answered separately because a user does something different about each:
   * a ticket nobody minted, a ticket that sat too long, and a file that went away between the mint
   * and the fetch. Collapsing them is the defect this change exists to stop repeating.
   */
  serveBuild(req: http.IncomingMessage, res: http.ServerResponse): void {
    const ticket = req.headers['x-tapflow-build-ticket']
    if (typeof ticket !== 'string' || ticket === '') {
      return json(res, 401, { error: 'Missing X-Tapflow-Build-Ticket' })
    }
    const found = this.tickets.redeem(ticket, this.now())
    if (found === 'unknown') {
      return json(res, 404, { error: 'This build ticket is not valid. It may already have been used.' })
    }
    if (found === 'expired') {
      return json(res, 410, { error: 'This build ticket expired before it was used.' })
    }
    if (!getDb().prepare('SELECT 1 FROM builds WHERE id = ?').get(found.buildId)) {
      return json(res, 404, { error: 'Build not found' })
    }

    let size: number
    try {
      size = fs.statSync(found.filePath).size
    } catch {
      return json(res, 404, { error: 'The build file is no longer on the relay.' })
    }

    // Set even though the agent compares against `buildBytes` instead: a correct header costs
    // nothing and helps anything else that looks. It is not the check — a proxy may drop it.
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': size })
    // **`pipe` does not destroy its source when the destination goes away** — it only unpipes — so an
    // aborted download leaves the read stream and its file descriptor open for the life of the
    // process. Measured: after a client abort, `rs.destroyed` is still false and the fd still stats.
    // On this route an abort is the *ordinary* failure, not an edge case: the agent's own idle
    // timeout destroys the request, and so does an agent that exits or a link that drops. Enough of
    // them and the relay hits its descriptor limit and stops accepting connections at all.
    const rs = fs.createReadStream(found.filePath)
    res.on('close', () => { rs.destroy() })
    rs.on('error', () => { res.destroy() })
    rs.pipe(res)
  }

  async serve(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const urlPath = (req.url ?? '/').split('?')[0]
    const filePath = path.join(this.uploadsDir, urlPath.replace('/uploads/', ''))
    const resolved = path.resolve(filePath)
    if (!resolved.startsWith(path.resolve(this.uploadsDir) + path.sep)) {
      res.writeHead(403); res.end('Forbidden'); return
    }
    if (!await fileExists(filePath)) {
      res.writeHead(404); res.end('Not found'); return
    }
    // **The client may already be gone.** The `res.on('close', ...)` listener below is what keeps
    // the read stream from holding its descriptor open when the connection goes — but a connection
    // that closed *during* the `await` above has already fired its `close` event, so a listener
    // registered afterwards never runs. The read stream is then the only thing left holding the
    // file, which is exactly what that listener exists to prevent. The response is gone either
    // way, so there is nothing left to stream to: stop before the stream is opened.
    if (res.destroyed) return
    const contentType = MIME_TYPES[path.extname(filePath)] ?? 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': contentType })
    // Same leak as `serveBuild` above, and the same one line closes it.
    const rs = fs.createReadStream(filePath)
    res.on('close', () => { rs.destroy() })
    rs.on('error', () => { res.destroy() })
    rs.pipe(res)
  }
}
