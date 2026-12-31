import crypto from 'crypto'
import net from 'net'
import type { JsonWebKey } from 'crypto'
import { createLogger } from '@tapflowio/agent-core'
import { getDb } from '../db.js'
import { EMAIL_KEY_SQL, SYNTHETIC_EMAIL_DOMAIN, normalizeEmail } from './email.js'
// Imported for its side effect: config load reads the data directory .env, so the
// TAPFLOW_OIDC_* values below see the same environment as every other relay secret.
import './config.js'

const logger = createLogger('relay:oidc')

export type OidcRole = 'Viewer' | 'QA' | 'Developer'

export interface OidcConfig {
  issuer: string
  clientId: string
  clientSecret: string
  redirectUri: string
  providerName: string
  defaultRole: OidcRole
  allowedEmailDomains: string[]
}

export interface OidcConfigResult {
  config: OidcConfig | null
  /** Why a partly set or invalid configuration is off, naming variables but never their values. */
  problem: string | null
}

const REQUIRED = [
  'TAPFLOW_OIDC_ISSUER',
  'TAPFLOW_OIDC_CLIENT_ID',
  'TAPFLOW_OIDC_CLIENT_SECRET',
  'TAPFLOW_OIDC_REDIRECT_URI',
] as const

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  // The 127. prefix alone is not loopback: 127.evil.example is a DNS name anyone can
  // register, so the host must be an IPv4 address before the prefix means anything.
  return host === 'localhost' || host === '::1' || (net.isIPv4(host) && host.startsWith('127.'))
}

/** An https URL, or http on loopback for a local provider. Anything else would send codes or tokens in clear text. */
function parseSecureUrl(raw: string): URL | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.username || url.password) return null
  if (url.protocol === 'https:') return url
  if (url.protocol === 'http:' && isLoopbackHost(url.hostname)) return url
  return null
}

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

/**
 * The OIDC provider an Admin configured, or null when SSO is off.
 *
 * All four required variables or none: a partly set provider stays off and says which
 * variables are missing, rather than failing halfway through a sign-in. The redirect URI is
 * configured explicitly and never derived from the Host header, which a client controls
 * (the same rule lib/publicUrl.ts holds for links handed to someone else).
 */
export function readOidcConfig(env: NodeJS.ProcessEnv = process.env): OidcConfigResult {
  const values = REQUIRED.map((name) => (env[name] ?? '').trim())
  const setCount = values.filter((value) => value !== '').length
  if (setCount === 0) return { config: null, problem: null }
  if (setCount < REQUIRED.length) {
    const missing = REQUIRED.filter((_, i) => values[i] === '')
    return { config: null, problem: `OIDC SSO is off: set ${missing.join(', ')} as well, or unset the TAPFLOW_OIDC_* variables` }
  }
  const [issuerRaw, clientId, clientSecret, redirectRaw] = values
  const issuerUrl = parseSecureUrl(issuerRaw)
  if (!issuerUrl || issuerUrl.search || issuerUrl.hash) {
    return { config: null, problem: 'OIDC SSO is off: TAPFLOW_OIDC_ISSUER must be an https URL (http only on loopback), without a query or fragment' }
  }
  const redirectUrl = parseSecureUrl(redirectRaw)
  if (!redirectUrl || redirectUrl.pathname !== '/api/v1/auth/oidc/callback' || redirectUrl.search || redirectUrl.hash) {
    return {
      config: null,
      problem: 'OIDC SSO is off: TAPFLOW_OIDC_REDIRECT_URI must be an https URL (http only on loopback) ending in /api/v1/auth/oidc/callback',
    }
  }
  const roleRaw = (env.TAPFLOW_OIDC_DEFAULT_ROLE ?? '').trim()
  const defaultRole = (['Viewer', 'QA', 'Developer'] as const).find((role) => role.toLowerCase() === roleRaw.toLowerCase())
  if (roleRaw !== '' && !defaultRole) {
    // Admin is deliberately not a choice: a provider sign-in must not mint the role that can
    // invite, remove members and register agents. Promote a person by hand after they join.
    return { config: null, problem: 'OIDC SSO is off: TAPFLOW_OIDC_DEFAULT_ROLE must be Viewer, QA or Developer' }
  }
  const allowedEmailDomains = (env.TAPFLOW_OIDC_ALLOWED_EMAIL_DOMAINS ?? '')
    .split(',')
    .map((domain) => domain.trim().replace(/^@/, '').toLowerCase())
    .filter((domain) => domain !== '')
  if (allowedEmailDomains.some((domain) => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain))) {
    return { config: null, problem: 'OIDC SSO is off: TAPFLOW_OIDC_ALLOWED_EMAIL_DOMAINS must be a comma-separated list of domains' }
  }
  const providerName = (env.TAPFLOW_OIDC_PROVIDER_NAME ?? '').trim().slice(0, 40) || 'SSO'
  return {
    config: {
      issuer: stripTrailingSlash(issuerUrl.toString()),
      clientId,
      clientSecret,
      redirectUri: redirectUrl.toString(),
      providerName,
      defaultRole: defaultRole ?? 'Viewer',
      allowedEmailDomains,
    },
    problem: null,
  }
}

let warnedProblem: string | null = null

/** The configured provider, logging a misconfiguration once per distinct problem instead of on every request. */
export function currentOidcConfig(env: NodeJS.ProcessEnv = process.env): OidcConfig | null {
  const { config, problem } = readOidcConfig(env)
  if (problem && problem !== warnedProblem) {
    warnedProblem = problem
    logger.warn(problem)
  }
  if (!problem) warnedProblem = null
  return config
}

export class OidcError extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

export interface OidcDiscovery {
  issuer: string
  authorizationEndpoint: string
  tokenEndpoint: string
  jwksUri: string
  userinfoEndpoint: string | null
}

export interface OidcJwk {
  kty: string
  kid?: string
  use?: string
  alg?: string
  n?: string
  e?: string
  x?: string
  y?: string
  crv?: string
}

export type OidcClaims = Record<string, unknown>

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>

const FETCH_TIMEOUT_MS = 5_000
const MAX_RESPONSE_BYTES = 1024 * 1024
const DISCOVERY_TTL_MS = 60 * 60 * 1000
const CLOCK_SKEW_SEC = 60
const ALLOWED_ALGS = new Set(['RS256', 'RS384', 'RS512', 'ES256', 'ES384'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function fetchJson(fetchFn: FetchFn, url: string, init: RequestInit, code: string): Promise<Record<string, unknown>> {
  let res: Response
  try {
    res = await fetchFn(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  } catch {
    throw new OidcError(code)
  }
  if (!res.ok) throw new OidcError(code)
  const text = await res.text().catch(() => '')
  if (text.length > MAX_RESPONSE_BYTES) throw new OidcError(code)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new OidcError(code)
  }
  if (!isRecord(parsed)) throw new OidcError(code)
  return parsed
}

function endpointField(doc: Record<string, unknown>, name: string, required: boolean): string | null {
  const value = doc[name]
  if (value === undefined || value === null) {
    if (required) throw new OidcError('discovery-incomplete')
    return null
  }
  if (typeof value !== 'string' || !parseSecureUrl(value)) throw new OidcError('discovery-insecure-endpoint')
  return value
}

function stringListField(doc: Record<string, unknown>, name: string): string[] | null {
  const value = doc[name]
  if (!Array.isArray(value)) return null
  return value.filter((entry): entry is string => typeof entry === 'string')
}

/**
 * One configured provider: discovery, the code exchange, and ID token validation.
 *
 * Written against Node's crypto instead of a new dependency: the surface needed here is a
 * discovery document, a form POST, a JWKS fetch and JWS verification for RSA and EC keys,
 * all of which the standard library covers. Discovery and JWKS are cached for an hour, and
 * an unknown key id forces one JWKS refetch, which is how a provider key rotation is picked up.
 */
export class OidcClient {
  private discoveryCache: { doc: OidcDiscovery; fetchedAt: number } | null = null
  private jwksCache: { keys: OidcJwk[]; fetchedAt: number } | null = null

  constructor(
    private readonly config: OidcConfig,
    private readonly fetchFn: FetchFn = (url, init) => fetch(url, init),
    private readonly now: () => number = () => Date.now(),
  ) {}

  async discovery(): Promise<OidcDiscovery> {
    if (this.discoveryCache && this.now() - this.discoveryCache.fetchedAt < DISCOVERY_TTL_MS) {
      return this.discoveryCache.doc
    }
    const url = `${this.config.issuer}/.well-known/openid-configuration`
    const raw = await fetchJson(this.fetchFn, url, { headers: { Accept: 'application/json' } }, 'discovery-failed')
    const issuer = raw.issuer
    if (typeof issuer !== 'string' || stripTrailingSlash(issuer) !== this.config.issuer) {
      throw new OidcError('discovery-issuer-mismatch')
    }
    const responseTypes = stringListField(raw, 'response_types_supported')
    if (responseTypes && !responseTypes.includes('code')) throw new OidcError('discovery-no-code-flow')
    const challengeMethods = stringListField(raw, 'code_challenge_methods_supported')
    if (challengeMethods && !challengeMethods.includes('S256')) throw new OidcError('discovery-no-pkce-s256')
    const signingAlgs = stringListField(raw, 'id_token_signing_alg_values_supported')
    if (signingAlgs && !signingAlgs.some((alg) => ALLOWED_ALGS.has(alg))) throw new OidcError('discovery-no-supported-alg')
    const doc: OidcDiscovery = {
      issuer: this.config.issuer,
      authorizationEndpoint: endpointField(raw, 'authorization_endpoint', true) as string,
      tokenEndpoint: endpointField(raw, 'token_endpoint', true) as string,
      jwksUri: endpointField(raw, 'jwks_uri', true) as string,
      userinfoEndpoint: endpointField(raw, 'userinfo_endpoint', false),
    }
    this.discoveryCache = { doc, fetchedAt: this.now() }
    return doc
  }

  async authorizationUrl(state: string, nonce: string, codeChallenge: string): Promise<string> {
    const doc = await this.discovery()
    const url = new URL(doc.authorizationEndpoint)
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('client_id', this.config.clientId)
    url.searchParams.set('redirect_uri', this.config.redirectUri)
    url.searchParams.set('scope', 'openid email profile')
    url.searchParams.set('state', state)
    url.searchParams.set('nonce', nonce)
    url.searchParams.set('code_challenge', codeChallenge)
    url.searchParams.set('code_challenge_method', 'S256')
    return url.toString()
  }

  private async jwks(forceRefresh: boolean): Promise<OidcJwk[]> {
    if (!forceRefresh && this.jwksCache && this.now() - this.jwksCache.fetchedAt < DISCOVERY_TTL_MS) {
      return this.jwksCache.keys
    }
    const doc = await this.discovery()
    const raw = await fetchJson(this.fetchFn, doc.jwksUri, { headers: { Accept: 'application/json' } }, 'jwks-failed')
    if (!Array.isArray(raw.keys)) throw new OidcError('jwks-failed')
    const keys = raw.keys.filter(isRecord).map((key) => key as unknown as OidcJwk)
    if (keys.length === 0) throw new OidcError('jwks-failed')
    this.jwksCache = { keys, fetchedAt: this.now() }
    return keys
  }

  /** Exchange the code (with the PKCE verifier and the client secret) and return the validated claims. */
  async exchangeCode(code: string, codeVerifier: string, nonce: string): Promise<OidcClaims> {
    const doc = await this.discovery()
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.config.redirectUri,
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      code_verifier: codeVerifier,
    })
    const token = await fetchJson(this.fetchFn, doc.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
    }, 'token-exchange-failed')
    if (typeof token.id_token !== 'string' || token.id_token === '') throw new OidcError('token-no-id-token')
    const claims = await this.verifyIdToken(token.id_token, nonce)
    // Some providers put the email only on userinfo. Fill gaps from there, and only for the
    // same subject: a userinfo answer about somebody else must never complete this sign-in.
    const idTokenEmail = typeof claims.email === 'string' && claims.email !== '' ? claims.email : null
    if ((!idTokenEmail || claims.email_verified === undefined)
      && doc.userinfoEndpoint && typeof token.access_token === 'string' && token.access_token !== '') {
      const info = await fetchJson(this.fetchFn, doc.userinfoEndpoint, {
        headers: { Authorization: `Bearer ${token.access_token}`, Accept: 'application/json' },
      }, 'userinfo-failed')
      if (info.sub !== claims.sub) throw new OidcError('userinfo-subject-mismatch')
      const userinfoEmail = typeof info.email === 'string' && info.email !== '' ? info.email : null
      if (!idTokenEmail && userinfoEmail) {
        // The address and its verification arrive together, so both describe the same email.
        // Replace the flag outright, undefined included: a verified flag the ID token carried
        // beside no address says nothing about this one, and keeping it would sign in an
        // address userinfo left unverified.
        claims.email = userinfoEmail
        claims.email_verified = info.email_verified
      } else if (idTokenEmail && claims.email_verified === undefined && userinfoEmail
        && normalizeEmail(userinfoEmail) === normalizeEmail(idTokenEmail)
        && info.email_verified !== undefined) {
        // Only a verification of the address being used counts. A verified flag beside a
        // different userinfo address says nothing about the ID token address, so it stays unset.
        claims.email_verified = info.email_verified
      }
      if (claims.name === undefined && info.name !== undefined) claims.name = info.name
    }
    return claims
  }

  private async verifyIdToken(idToken: string, nonce: string): Promise<OidcClaims> {
    const parts = idToken.split('.')
    if (parts.length !== 3) throw new OidcError('id-token-malformed')
    let header: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf-8'))
      if (!isRecord(parsed)) throw new Error('header')
      header = parsed
    } catch {
      throw new OidcError('id-token-malformed')
    }
    const kid = typeof header.kid === 'string' ? header.kid : null
    let keys = await this.jwks(false)
    if (kid && !keys.some((key) => key.kid === kid)) keys = await this.jwks(true)
    return verifyIdToken(idToken, {
      issuer: this.config.issuer,
      clientId: this.config.clientId,
      nonce,
      keys,
      nowSec: Math.floor(this.now() / 1000),
    })
  }
}

export interface VerifyIdTokenOptions {
  issuer: string
  clientId: string
  nonce: string
  keys: OidcJwk[]
  nowSec: number
}

function decodeJsonPart(part: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(part, 'base64url').toString('utf-8'))
  } catch {
    throw new OidcError('id-token-malformed')
  }
  if (!isRecord(parsed)) throw new OidcError('id-token-malformed')
  return parsed
}

function verifySignature(alg: string, key: OidcJwk, signingInput: string, signature: Buffer): boolean {
  const hash = alg === 'RS256' || alg === 'ES256' ? 'sha256' : alg === 'RS384' || alg === 'ES384' ? 'sha384' : 'sha512'
  let publicKey: crypto.KeyObject
  try {
    publicKey = crypto.createPublicKey({ key: key as unknown as JsonWebKey, format: 'jwk' })
  } catch {
    return false
  }
  try {
    if (alg.startsWith('RS')) {
      if (key.kty !== 'RSA') return false
      return crypto.verify(hash, Buffer.from(signingInput), { key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING }, signature)
    }
    if (key.kty !== 'EC') return false
    const expectedCurve = alg === 'ES256' ? 'P-256' : 'P-384'
    if (key.crv !== expectedCurve) return false
    return crypto.verify(hash, Buffer.from(signingInput), { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature)
  } catch {
    return false
  }
}

/**
 * Validate an ID token against the provider keys: signature first, then issuer, audience,
 * expiry and the nonce this sign-in sent. Nothing in the claims is trusted before the
 * signature check passes.
 */
export function verifyIdToken(idToken: string, options: VerifyIdTokenOptions): OidcClaims {
  const parts = idToken.split('.')
  if (parts.length !== 3 || parts.some((part) => part === '')) throw new OidcError('id-token-malformed')
  const header = decodeJsonPart(parts[0])
  const alg = header.alg
  if (typeof alg !== 'string' || !ALLOWED_ALGS.has(alg)) throw new OidcError('id-token-alg-rejected')
  if (header.typ !== undefined && header.typ !== 'JWT') throw new OidcError('id-token-type-rejected')
  const kid = typeof header.kid === 'string' ? header.kid : null
  const candidates = options.keys.filter((key) =>
    (kid === null || key.kid === kid)
    && (key.use === undefined || key.use === 'sig')
    && (key.alg === undefined || key.alg === alg))
  if (candidates.length === 0) throw new OidcError('id-token-unknown-key')
  const signature = Buffer.from(parts[2], 'base64url')
  const signingInput = `${parts[0]}.${parts[1]}`
  if (!candidates.some((key) => verifySignature(alg, key, signingInput, signature))) {
    throw new OidcError('id-token-bad-signature')
  }
  const claims = decodeJsonPart(parts[1])
  if (typeof claims.iss !== 'string' || stripTrailingSlash(claims.iss) !== options.issuer) {
    throw new OidcError('id-token-wrong-issuer')
  }
  const audiences = typeof claims.aud === 'string' ? [claims.aud]
    : Array.isArray(claims.aud) ? claims.aud.filter((entry): entry is string => typeof entry === 'string')
    : []
  if (!audiences.includes(options.clientId)) throw new OidcError('id-token-wrong-audience')
  if (audiences.length > 1 && claims.azp !== options.clientId) throw new OidcError('id-token-wrong-audience')
  if (typeof claims.exp !== 'number' || claims.exp <= options.nowSec - CLOCK_SKEW_SEC) {
    throw new OidcError('id-token-expired')
  }
  if (typeof claims.iat === 'number' && claims.iat > options.nowSec + CLOCK_SKEW_SEC) {
    throw new OidcError('id-token-not-yet-valid')
  }
  if (typeof claims.nbf === 'number' && claims.nbf > options.nowSec + CLOCK_SKEW_SEC) {
    throw new OidcError('id-token-not-yet-valid')
  }
  if (typeof claims.sub !== 'string' || claims.sub === '' || claims.sub.length > 255) {
    throw new OidcError('id-token-no-subject')
  }
  const nonce = typeof claims.nonce === 'string' ? claims.nonce : ''
  const expected = Buffer.from(options.nonce)
  const actual = Buffer.from(nonce)
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    throw new OidcError('id-token-wrong-nonce')
  }
  return claims
}

export interface OidcUser {
  userId: number
  email: string
  role: string
}

interface UserRow {
  id: number
  email: string
  role: string
  display_name: string | null
}

function claimEmail(claims: OidcClaims): string {
  const email = typeof claims.email === 'string' ? normalizeEmail(claims.email) : ''
  // email_verified arrives as a boolean from most providers and as the string "true" from a
  // few. Both are inside the signed token, so both count; anything else does not.
  const verified = claims.email_verified === true || claims.email_verified === 'true'
  if (!email || email.length > 254 || !/^[^@\s]+@[^@\s]+$/.test(email)) throw new OidcError('no-email-claim')
  if (!verified) throw new OidcError('email-not-verified')
  if (email.endsWith(SYNTHETIC_EMAIL_DOMAIN)) throw new OidcError('email-not-allowed')
  return email
}

function claimName(claims: OidcClaims): string | null {
  if (typeof claims.name !== 'string') return null
  const name = claims.name.trim().slice(0, 100)
  return name === '' ? null : name
}

/**
 * The tapflow account for a validated sign-in, creating or linking it on first use.
 *
 * Linking and creation both require a verified email: an unverified address is one the
 * provider has not shown belongs to this person, so matching an account on it would let
 * whoever registers that address at the provider take the account over. After the first
 * sign-in the (issuer, subject) pair is the identity, so a later email change at the
 * provider still lands on the same account; the verified email is still required on every
 * sign-in, which is also what the domain allowlist judges.
 *
 * A new account gets the configured default role (Viewer unless the Admin chose otherwise)
 * and no password. An existing account keeps its role and password untouched.
 */
export function resolveOidcUser(config: OidcConfig, claims: OidcClaims): OidcUser {
  const email = claimEmail(claims)
  const domain = email.slice(email.lastIndexOf('@') + 1)
  if (config.allowedEmailDomains.length > 0 && !config.allowedEmailDomains.includes(domain)) {
    throw new OidcError('email-domain-not-allowed')
  }
  if (typeof claims.sub !== 'string' || claims.sub === '') throw new OidcError('id-token-no-subject')
  const subject = claims.sub
  const name = claimName(claims)
  const db = getDb()
  return db.transaction((): OidcUser => {
    // SSO must not create the first account: it would be a Viewer, the install would count
    // as initialized, and the setup page that creates the first Admin would close. The
    // placeholder row is not a person and does not count either way.
    const people = db.prepare('SELECT COUNT(*) AS n FROM users WHERE placeholder = 0').get() as { n: number }
    if (people.n === 0) throw new OidcError('not-initialized')

    const linked = db.prepare(`
      SELECT u.id, u.email, u.role, u.display_name FROM oidc_identities i
      JOIN users u ON u.id = i.user_id
      WHERE i.issuer = ? AND i.subject = ? AND u.placeholder = 0
    `).get(config.issuer, subject) as UserRow | undefined
    if (linked) {
      const owner = db.prepare(`SELECT id FROM users WHERE ${EMAIL_KEY_SQL} = ? AND placeholder = 0`).all(email) as { id: number }[]
      if (owner.some((row) => row.id !== linked.id)) throw new OidcError('email-belongs-to-another-account')
      if (linked.display_name === null && name !== null) {
        db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(name, linked.id)
      }
      return { userId: linked.id, email: linked.email, role: linked.role }
    }

    const matches = db.prepare(
      `SELECT id, email, role, display_name FROM users WHERE ${EMAIL_KEY_SQL} = ? AND placeholder = 0`,
    ).all(email) as UserRow[]
    if (matches.length > 1) throw new OidcError('email-ambiguous')
    let user = matches[0]
    if (user) {
      // An account already linked to a different subject at this issuer must not gain a second
      // identity for the same address: that is how a recycled or re-registered provider
      // account would take the account over. The same subject returned above, and a different
      // issuer is a different provider identity, so both still sign in.
      const conflicting = db.prepare(
        'SELECT subject FROM oidc_identities WHERE user_id = ? AND issuer = ? AND subject <> ?',
      ).get(user.id, config.issuer, subject)
      if (conflicting) throw new OidcError('email-linked-to-another-subject')
    }
    if (!user) {
      const inserted = db.prepare(
        'INSERT INTO users (email, display_name, role, password_hash) VALUES (?, ?, ?, NULL)',
      ).run(email, name, config.defaultRole)
      user = { id: Number(inserted.lastInsertRowid), email, role: config.defaultRole, display_name: name }
    }
    db.prepare('INSERT INTO oidc_identities (user_id, issuer, subject) VALUES (?, ?, ?)')
      .run(user.id, config.issuer, subject)
    return { userId: user.id, email: user.email, role: user.role }
  })()
}
