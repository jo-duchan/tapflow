import http from 'http'
import crypto from 'crypto'
import { createLogger } from '@tapflowio/agent-core'
import { json } from '../router.js'
import { sessionCookie } from '../middleware/auth.js'
import {
  OidcClient,
  OidcError,
  currentOidcConfig,
  resolveOidcUser,
  type FetchFn,
  type OidcConfig,
} from '../lib/oidc.js'

const logger = createLogger('relay:oidc')

const STATE_COOKIE = 'tapflow_oidc_state'
const FLOW_TTL_MS = 10 * 60 * 1000
const MAX_PENDING_FLOWS = 1000

interface PendingFlow {
  nonce: string
  codeVerifier: string
  expiresAt: number
}

export interface OidcHandlerDeps {
  /** Undefined reads the environment; null forces SSO off, which is how the disabled case is tested. */
  config?: OidcConfig | null
  fetchFn?: FetchFn
  now?: () => number
  pending?: Map<string, PendingFlow>
}

// Sign-ins in flight, keyed by state. In memory on purpose: a flow lives ten minutes, and a
// relay restart simply sends the person back to the login page to start again.
const pendingFlows = new Map<string, PendingFlow>()

let cachedClient: { key: string; client: OidcClient } | null = null

function clientFor(config: OidcConfig, deps: OidcHandlerDeps): OidcClient {
  if (deps.fetchFn || deps.now) return new OidcClient(config, deps.fetchFn, deps.now)
  // Cached so discovery and JWKS survive between sign-ins. The key covers every field that
  // changes where requests go or how tokens are judged, the secret by digest only.
  const secretDigest = crypto.createHash('sha256').update(config.clientSecret).digest('hex')
  const key = [config.issuer, config.clientId, secretDigest, config.redirectUri].join('\n')
  if (!cachedClient || cachedClient.key !== key) cachedClient = { key, client: new OidcClient(config) }
  return cachedClient.client
}

function configOf(deps: OidcHandlerDeps): OidcConfig | null {
  return deps.config !== undefined ? deps.config : currentOidcConfig()
}

function randomToken(): string {
  return crypto.randomBytes(32).toString('base64url')
}

function stateCookie(config: OidcConfig, state: string): string {
  const secure = config.redirectUri.startsWith('https://') ? '; Secure' : ''
  return `${STATE_COOKIE}=${state}; HttpOnly; Path=/api/v1/auth/oidc; SameSite=Lax; Max-Age=${FLOW_TTL_MS / 1000}${secure}`
}

function clearStateCookie(config: OidcConfig): string {
  const secure = config.redirectUri.startsWith('https://') ? '; Secure' : ''
  return `${STATE_COOKIE}=; HttpOnly; Path=/api/v1/auth/oidc; SameSite=Lax; Max-Age=0${secure}`
}

function cookieValue(req: http.IncomingMessage, name: string): string | null {
  const match = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie ?? '')
  return match ? match[1] : null
}

function timingSafeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && crypto.timingSafeEqual(left, right)
}

function redirect(res: http.ServerResponse, location: string, cookies: string[]): void {
  res.writeHead(302, { Location: location, 'Set-Cookie': cookies, 'Cache-Control': 'no-store' })
  res.end()
}

/**
 * Start a sign-in: mint state, nonce and a PKCE pair, remember them for ten minutes, and
 * send the browser to the provider. The state also goes in an HttpOnly cookie, so the
 * callback only completes in the browser that started the flow (login CSRF defense).
 */
export async function handleOidcLogin(
  _req: http.IncomingMessage,
  res: http.ServerResponse,
  deps: OidcHandlerDeps = {},
): Promise<void> {
  const config = configOf(deps)
  if (!config) return json(res, 404, { error: 'OIDC SSO is not configured' })
  const now = deps.now ?? (() => Date.now())
  const pending = deps.pending ?? pendingFlows
  for (const [state, flow] of pending) {
    if (flow.expiresAt <= now()) pending.delete(state)
  }
  while (pending.size >= MAX_PENDING_FLOWS) {
    const oldest = pending.keys().next().value
    if (oldest === undefined) break
    pending.delete(oldest)
  }
  const state = randomToken()
  const nonce = randomToken()
  const codeVerifier = randomToken()
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url')
  let url: string
  try {
    url = await clientFor(config, deps).authorizationUrl(state, nonce, codeChallenge)
  } catch (err) {
    logger.warn(`OIDC sign-in could not start: ${err instanceof OidcError ? err.code : 'unknown'}`)
    return redirect(res, '/login?error=oidc', [clearStateCookie(config)])
  }
  pending.set(state, { nonce, codeVerifier, expiresAt: now() + FLOW_TTL_MS })
  redirect(res, url, [stateCookie(config, state)])
}

/**
 * Finish a sign-in. Every failure lands on the same generic login error: the reason is
 * logged as a code, never shown, so the callback cannot be used to probe which accounts
 * exist or why a token was refused. Success issues the same session cookie as password
 * login, so every existing session rule (expiry, password version, member removal) applies
 * unchanged. The landing page is fixed, never taken from the request, so the callback
 * cannot be turned into an open redirect.
 */
export async function handleOidcCallback(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  deps: OidcHandlerDeps = {},
): Promise<void> {
  const config = configOf(deps)
  if (!config) return json(res, 404, { error: 'OIDC SSO is not configured' })
  const fail = (code: string): void => {
    logger.warn(`OIDC sign-in failed: ${code}`)
    redirect(res, '/login?error=oidc', [clearStateCookie(config)])
  }
  const url = new URL(req.url ?? '/', 'http://relay.invalid')
  if (url.searchParams.get('error')) return fail('provider-error')
  const code = url.searchParams.get('code') ?? ''
  const state = url.searchParams.get('state') ?? ''
  if (!code || !state) return fail('missing-code-or-state')
  const cookieState = cookieValue(req, STATE_COOKIE)
  if (!cookieState || !timingSafeEqual(cookieState, state)) return fail('state-cookie-mismatch')
  const now = deps.now ?? (() => Date.now())
  const pending = deps.pending ?? pendingFlows
  const flow = pending.get(state)
  // One use only, spent before the exchange: a replayed callback finds nothing here.
  pending.delete(state)
  if (!flow || flow.expiresAt <= now()) return fail('state-unknown-or-expired')
  try {
    const claims = await clientFor(config, deps).exchangeCode(code, flow.codeVerifier, flow.nonce)
    const user = resolveOidcUser(config, claims)
    redirect(res, '/app-center', [
      sessionCookie({ userId: user.userId, email: user.email, role: user.role }),
      clearStateCookie(config),
    ])
  } catch (err) {
    fail(err instanceof OidcError ? err.code : 'unknown')
  }
}
