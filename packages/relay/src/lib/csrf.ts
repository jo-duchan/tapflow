import type http from 'http'

// #5 — CSRF 경량 가드.
// 상태 변경 API가 `SameSite=Lax` 쿠키에만 의존하면 일부 cross-site 요청이 통과할 수 있다.
// 쿠키로 인증된 상태 변경 요청은 Origin이 same-origin(Host 일치)이거나 신뢰 allowlist에 있을 때만
// 허용하고, 그 외 cross-origin은 차단한다. 브라우저는 상태 변경 요청에 Origin을 강제로 붙이므로
// 대시보드(same-origin)는 그대로 통과하고, 공격자 origin은 막힌다.
// 면제: 안전 메서드(GET/HEAD/OPTIONS), PAT 인증(Authorization — 쿠키 자동 전송이 아님),
//       쿠키 없는 요청(미인증/login/init), Origin 없는 요청(비-브라우저; 브라우저는 cross-site에 Origin을 생략하지 못한다).
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

// Loopback origins are the local dev machine (e.g. Vite :3001 proxying to the relay :4000), never a
// remote attacker — a cross-site page can't forge a localhost Origin, so exempting these is safe.
function isLoopbackHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, '')
  return h === 'localhost' || h === '127.0.0.1' || h === '::1'
}

export function isCsrfBlocked(
  method: string | undefined,
  headers: http.IncomingHttpHeaders,
  allowedOrigins: Set<string>,
): boolean {
  if (SAFE_METHODS.has((method ?? 'GET').toUpperCase())) return false
  if (headers['authorization']) return false
  const cookie = headers['cookie']
  const hasCookieAuth = typeof cookie === 'string' && cookie.includes('tapflow_token=')
  if (!hasCookieAuth) return false

  return isForeignOrigin(headers, allowedOrigins)
}

/** A browser page from somewhere other than this relay: an `Origin` that is not the request's own host, not in the
 *  allow list (the public URLs), and not loopback. No `Origin` is not foreign: only a browser sends one, and a browser
 *  cannot leave it off. A malformed one, `null` included, is foreign. */
function isForeignOrigin(headers: http.IncomingHttpHeaders, allowedOrigins: Set<string>): boolean {
  const origin = headers['origin']
  if (!origin) return false
  if (allowedOrigins.has(origin)) return false

  const host = headers['host']
  try {
    const url = new URL(origin)
    if (host && url.host === host) return false
    if (isLoopbackHost(url.hostname)) return false
  } catch {
    // malformed Origin → treat as cross-origin (blocked below)
  }
  return true
}

function hostnameOf(host: string): string | null {
  try { return new URL(`http://${host}`).hostname } catch { return null }
}

/**
 * Whether a WebSocket handshake comes from another site's page, with or without a cookie: a socket has no safe
 * method to exempt. Tools send no `Origin`; the dashboard is same-origin, or loopback under Vite in dev.
 *
 * The host is compared without its port, unlike REST: the dashboard's Vite dev server opened from another machine
 * (`VITE_RELAY_URL=ws://<relay-ip>:4000`, the measurement setup in contributing/measurement.md) talks REST through
 * its own proxy but opens the socket on the relay's port. A page on the same host name is same-site and already
 * shares the login cookie, so another service on that host is inside the relay's trust boundary here, though REST,
 * which compares the port, would refuse its state-changing requests. This check alone does not stop a page served under its own name that DNS points at
 * 127.0.0.1, whose Origin and Host agree: `classifyConnection`'s `fromBrowser` does, by giving a browser no
 * loopback trust.
 */
export function isCrossSiteWebSocket(headers: http.IncomingHttpHeaders, allowedOrigins: Set<string>): boolean {
  const origin = headers['origin']
  if (!origin || allowedOrigins.has(origin)) return false
  try {
    const url = new URL(origin)
    if (isLoopbackHost(url.hostname)) return false
    const host = headers['host']
    if (host && hostnameOf(host) === url.hostname) return false
  } catch {
    // malformed Origin, `null` included → cross-site
  }
  return true
}

/**
 * Whether a request may use the trust the relay gives a client on its own Mac (`auth/init`, `/api/v1/logs`), beyond
 * its socket being loopback. A browser on that Mac can be made to send such a request: a page from another site
 * (its `Origin`: a form POST to `auth/init` needs no preflight and carries no cookie for the CSRF guard to judge),
 * or a page served under the attacker's own name that DNS then points at 127.0.0.1 (its `Host`, and a same-origin
 * GET sends no `Origin`). So the request must be addressed to a loopback name, and come from a loopback page if from
 * a page at all. Tools use `localhost` or `127.0.0.1` and send no `Origin`. A request with no `Host` (HTTP/1.0) is
 * not from a browser.
 */
export function isLoopbackAddressed(headers: http.IncomingHttpHeaders): boolean {
  const host = headers['host']
  if (host) {
    const name = hostnameOf(host)
    if (name === null || !isLoopbackHost(name)) return false
  }
  const origin = headers['origin']
  if (!origin) return true
  try {
    return isLoopbackHost(new URL(origin).hostname)
  } catch {
    return false
  }
}
