import fs from 'fs'

// What the two handlers that answer with a file from disk share: `StaticFiles`, and the relay's uploads.

/**
 * Async regular-file check for the static and upload paths.
 *
 * These paths previously used `fs.existsSync` — once for the file and twice more when
 * precompressed siblings were probed — blocking the event loop while other requests waited.
 *
 * Only regular files (`stats.isFile()`) count as servable: a directory path (e.g. `/assets/`
 * or `/uploads/builds`) would otherwise pass the check, write HTTP 200, and fail `EISDIR`
 * when `createReadStream` opens it — skipping `StaticFiles`'s `<dir>/index.html` and SPA
 * fallback and destroying `serveUpload`'s socket instead of returning 404.
 */
export async function fileExists(filePath: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(filePath)).isFile()
  } catch {
    return false
  }
}

export const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
}
