import fs from 'fs'
import type http from 'http'
import path from 'path'
import { fileExists, MIME_TYPES } from './lib/servedFile.js'

/** The built dashboard, served from disk to anyone who asks: it loads before there is a session to check. */
export class StaticFiles {
  constructor(private readonly publicDir: string) {}

  async serve(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const urlPath = (req.url ?? '/').split('?')[0]
    let filePath = path.join(this.publicDir, urlPath === '/' ? '/index.html' : urlPath)

    // **Contained before anything is read or probed.** `req.url` is the raw request target and Node does
    // not normalise it, so `/../../etc/passwd` reached `path.join` intact and the join walked out of
    // `publicDir` — unauthenticated, and the relay's environment and database were one request away.
    // `RelayServer.serveUpload` has had this check since #173. Checked on the joined path because the index lookup and
    // the `.br`/`.gz` siblings below are all derived from it; the separator keeps a sibling directory
    // whose name starts with `publicDir`'s outside.
    if (!path.resolve(filePath).startsWith(path.resolve(this.publicDir) + path.sep)) {
      res.writeHead(404); res.end('Not found'); return
    }

    // Try exact file, then <path>/index.html, then SPA fallback → index.html
    let exists = await fileExists(filePath)
    if (!exists) {
      const withIndex = path.join(filePath, 'index.html')
      if (await fileExists(withIndex)) {
        filePath = withIndex
        exists = true
      } else {
        // SPA fallback → index.html
        filePath = path.join(this.publicDir, 'index.html')
        exists = await fileExists(filePath)
      }
    }

    if (!exists) {
      res.writeHead(404); res.end('Not found'); return
    }

    const contentType = MIME_TYPES[path.extname(filePath)] ?? 'text/html'
    const headers: Record<string, string> = { 'Content-Type': contentType }

    // HTML entry points (including SPA fallbacks for missing or directory paths under /assets/)
    // must revalidate on every load so updates are picked up immediately.
    // Content-hashed build assets never change → cache them forever.
    if (filePath.endsWith('index.html')) {
      headers['Cache-Control'] = 'no-cache'
    } else if (urlPath.startsWith('/assets/')) {
      headers['Cache-Control'] = 'public, max-age=31536000, immutable'
    }

    // Serve precompressed siblings (.br or .gz) when accepted (precompressed → no runtime CPU on the stream path).
    const acceptHeader = req.headers['accept-encoding']
    const accept = Array.isArray(acceptHeader) ? acceptHeader.join(',') : acceptHeader ?? ''

    // **An explicit coding outranks `*`, rather than being maxed with it.** RFC 9110 §12.5.3 gives
    // the more specific match precedence, and taking the maximum across both meant
    // `Accept-Encoding: br;q=0, *` answered 1 for `br` — serving brotli to a client that named it
    // and refused it. The two are tracked apart and the wildcard is consulted only when the coding
    // was never named.
    const parseQuality = (codingName: string): number => {
      let named = -1
      let wildcard = -1
      for (const token of accept.split(',')) {
        const [name, ...params] = token.trim().split(';')
        const coding = name.trim().toLowerCase()
        if (coding !== codingName && coding !== '*') continue
        // Lowercased because RFC 9110 §5.6.6 makes parameter names case-insensitive: `br;Q=0` was
        // missed, fell through to the default weight of 1, and served brotli to a client that had
        // refused it. The qvalue itself is numeric, so folding the whole token is safe.
        const qParam = params.map((p) => p.trim().toLowerCase()).find((p) => p.startsWith('q='))
        const q = qParam ? Number(qParam.slice(2)) : 1
        if (Number.isNaN(q)) continue
        if (coding === '*') wildcard = Math.max(wildcard, q)
        else named = Math.max(named, q)
      }
      return named >= 0 ? named : wildcard
    }

    const brQ = parseQuality('br')
    const gzQ = Math.max(parseQuality('gzip'), parseQuality('x-gzip'))

    // **`Vary` unconditionally, and that is what lets the probes below be skipped.** It declares a
    // cache key rather than describing this response: a shared cache that stored the uncompressed
    // body without it would hand that body to the next client, which may accept brotli. Deriving it
    // from "does a sibling exist" is what forced a `stat` on every static request even when the
    // client asked for no encoding at all — a syscall per asset per request, on the path this exists
    // to make cheaper. Set it always, and ask the filesystem only about codings that could be served.
    headers['Vary'] = 'Accept-Encoding'

    // Both siblings are asked at once: they are independent filesystem calls, and one round trip
    // is cheaper than two in sequence on the path that serves every asset.
    const [hasBr, hasGz] = await Promise.all([
      brQ > 0 ? fileExists(filePath + '.br') : false,
      gzQ > 0 ? fileExists(filePath + '.gz') : false,
    ])

    // **The client may already be gone.** The last `await` above is the last point at which the
    // connection can go quiet, and a connection that closed during it has already fired its
    // `close` event. The `res.on('close', ...)` listener registered further down would therefore
    // never run, and the read stream would be the only thing left holding the file — which is
    // exactly what that listener exists to prevent. The response is gone either way, so there is
    // nothing left to stream to: stop before the stream is opened.
    if (res.destroyed) return

    let servePath = filePath
    if (brQ > 0 && hasBr && (gzQ <= 0 || !hasGz || brQ >= gzQ)) {
      servePath = filePath + '.br'
      headers['Content-Encoding'] = 'br'
    } else if (gzQ > 0 && hasGz) {
      servePath = filePath + '.gz'
      headers['Content-Encoding'] = 'gzip'
    }

    res.writeHead(200, headers)
    // Same leak as in `RelayServer.handleBuildDownload`, and the same one line closes it.
    const rs = fs.createReadStream(servePath)
    res.on('close', () => { rs.destroy() })
    rs.on('error', () => { res.destroy() })
    rs.pipe(res)
  }
}
