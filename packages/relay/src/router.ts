import type http from 'http'
import { createLogger } from '@tapflowio/agent-core'

const logger = createLogger('relay:router')

// 로그에 토큰이 새지 않도록 마스킹: PAT(tflw_pat_…)와 세션 JWT(eyJ….….…).
// 메시지·스택뿐 아니라 method/url(경로 파라미터에 토큰이 섞인 경우)까지 포함해 로그 라인 전체에 적용한다.
function redactSecrets(s: string): string {
  return s
    .replace(/tflw_pat_[A-Za-z0-9_-]+/g, 'tflw_pat_***')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[jwt]')
}

type Handler = (req: http.IncomingMessage, res: http.ServerResponse, params: Record<string, string>) => void | Promise<void>

interface Route {
  method: string
  pattern: RegExp
  paramNames: string[]
  handler: Handler
}

export class Router {
  private routes: Route[] = []

  on(method: string, path: string, handler: Handler): void {
    const paramNames: string[] = []
    const regexStr = path
      .replace(/:([^/]+)/g, (_, name) => { paramNames.push(name); return '([^/]+)' })
      .replace(/\//g, '\\/')
    this.routes.push({ method, pattern: new RegExp(`^${regexStr}$`), paramNames, handler })
  }

  get(path: string, handler: Handler) { this.on('GET', path, handler) }
  post(path: string, handler: Handler) { this.on('POST', path, handler) }
  patch(path: string, handler: Handler) { this.on('PATCH', path, handler) }
  delete(path: string, handler: Handler) { this.on('DELETE', path, handler) }
  put(path: string, handler: Handler) { this.on('PUT', path, handler) }

  async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<boolean> {
    const url = (req.url ?? '/').split('?')[0]
    const method = req.method ?? 'GET'

    for (const route of this.routes) {
      if (route.method !== method) continue
      const match = route.pattern.exec(url)
      if (!match) continue
      const params: Record<string, string> = {}
      route.paramNames.forEach((name, i) => { params[name] = match[i + 1] })
      try {
        await route.handler(req, res, params)
      } catch (err) {
        if (err instanceof BodyTooLargeError) {
          json(res, 413, { error: 'Body too large' })
          return true
        }
        if (err instanceof InvalidJsonError) {
          json(res, 400, { error: 'Invalid JSON' })
          return true
        }
        // 관측성: 스택을 삼키지 말고 기록한다. 단 응답 본문에는 상세를 노출하지 않는다.
        const detail = err instanceof Error ? (err.stack ?? err.message) : String(err)
        logger.error(redactSecrets(`${method} ${url} — handler error: ${detail}`))
        json(res, 500, { error: 'Internal server error' })
      }
      return true
    }
    return false
  }
}

export function json(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) })
  res.end(payload)
}

/**
 * The most a JSON request body may be. Every caller's body is a few hundred bytes; this is the size `runs.ts`
 * already allowed its own, the largest JSON the relay takes.
 */
export const MAX_JSON_BODY_BYTES = 1024 * 1024

/** Thrown by `readJson` past `MAX_JSON_BODY_BYTES`; `Router.handle` answers it with 413. */
export class BodyTooLargeError extends Error {
  constructor() { super('Body too large') }
}

/** Thrown by `readJson` when the request body is not a valid JSON object; `Router.handle` answers it with 400. */
export class InvalidJsonError extends SyntaxError {
  constructor() { super('Invalid JSON') }
}

/**
 * Bounded because login, password reset and setup call this before any credential is checked: an unbounded
 * read let one anonymous request hold as much memory as it cared to send.
 */
export async function readJson<T = unknown>(req: http.IncomingMessage): Promise<T> {
  const buf = await readBodyLimited(req, MAX_JSON_BODY_BYTES)
  if (buf === null) throw new BodyTooLargeError()
  let parsed: unknown
  try {
    parsed = JSON.parse(buf.toString('utf-8'))
  } catch {
    throw new InvalidJsonError()
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new InvalidJsonError()
  }
  return parsed as T
}

/**
 * The body, or `null` once it passes `maxBytes`. The rest is read and dropped rather than left unread, so the
 * caller can still answer 413 on a connection that is not stuck mid-request.
 */
export function readBodyLimited(req: http.IncomingMessage, maxBytes: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let over = false
    req.on('data', (c: Buffer) => {
      if (over) return
      size += c.length
      if (size > maxBytes) { over = true; chunks.length = 0; return }
      chunks.push(c)
    })
    req.on('end', () => resolve(over ? null : Buffer.concat(chunks)))
    req.on('error', reject)
  })
}
