import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { EventEmitter } from 'events'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type http from 'http'
import { initDb, closeDb, getDb } from '../db.js'
import { handleAuthStatus } from '../api/auth.js'
import { handleOidcLogin, handleOidcCallback } from '../api/oidc.js'
import {
  OidcError,
  readOidcConfig,
  verifyIdToken,
  type FetchFn,
  type OidcClaims,
  type OidcConfig,
  type OidcJwk,
} from '../lib/oidc.js'
import { getAuth } from '../middleware/auth.js'
import { createRateLimiter } from '../middleware/rateLimit.js'

// A mock identity provider with real RSA keys: discovery, JWKS, a token endpoint that checks
// the PKCE verifier against the challenge the login redirect carried, and signed ID tokens.
// What is mocked is the network, never the cryptography or the database.

const ISSUER = 'https://idp.example.com'
const CONFIG: OidcConfig = {
  issuer: ISSUER,
  clientId: 'tapflow-client',
  clientSecret: 'test-client-secret',
  redirectUri: 'https://tapflow.example.com/api/v1/auth/oidc/callback',
  providerName: 'Example SSO',
  defaultRole: 'Viewer',
  allowedEmailDomains: [],
}

const idpKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const otherKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })

function publicJwk(): OidcJwk {
  const jwk = idpKeys.publicKey.export({ format: 'jwk' }) as unknown as OidcJwk
  return { ...jwk, kid: 'test-key-1', use: 'sig', alg: 'RS256' }
}

function signIdToken(claims: OidcClaims, key: crypto.KeyObject = idpKeys.privateKey): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test-key-1' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const signature = crypto.sign('sha256', Buffer.from(`${header}.${payload}`), {
    key,
    padding: crypto.constants.RSA_PKCS1_PADDING,
  }).toString('base64url')
  return `${header}.${payload}.${signature}`
}

class MockIdp {
  issuer = ISSUER
  nonce = ''
  expectedChallenge = ''
  claimOverrides: OidcClaims = {}
  omitEmailFromIdToken = false
  userinfoClaims: OidcClaims = {}
  discoveryIssuer = ISSUER
  tokenRequests: URLSearchParams[] = []

  claims(): OidcClaims {
    const nowSec = Math.floor(Date.now() / 1000)
    const claims: OidcClaims = {
      iss: this.issuer,
      aud: CONFIG.clientId,
      sub: 'subject-1',
      email: 'alice@example.com',
      email_verified: true,
      name: 'Alice Example',
      iat: nowSec,
      exp: nowSec + 600,
      nonce: this.nonce,
      ...this.claimOverrides,
    }
    if (this.omitEmailFromIdToken) {
      delete claims.email
      delete claims.email_verified
    }
    return claims
  }

  fetch: FetchFn = async (url, init) => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
    if (url === `${this.issuer}/.well-known/openid-configuration`) {
      return json({
        issuer: this.discoveryIssuer,
        authorization_endpoint: `${this.issuer}/authorize`,
        token_endpoint: `${this.issuer}/token`,
        jwks_uri: `${this.issuer}/jwks`,
        userinfo_endpoint: `${this.issuer}/userinfo`,
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        id_token_signing_alg_values_supported: ['RS256'],
      })
    }
    if (url === `${this.issuer}/jwks`) return json({ keys: [publicJwk()] })
    if (url === `${this.issuer}/token`) {
      const body = new URLSearchParams(String(init.body))
      this.tokenRequests.push(body)
      const challenge = crypto.createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url')
      if (body.get('grant_type') !== 'authorization_code'
        || body.get('code') !== 'auth-code-1'
        || body.get('client_secret') !== CONFIG.clientSecret
        || body.get('redirect_uri') !== CONFIG.redirectUri
        || challenge !== this.expectedChallenge) {
        return json({ error: 'invalid_grant' }, 400)
      }
      return json({ id_token: signIdToken(this.claims()), access_token: 'access-token-1', token_type: 'Bearer' })
    }
    if (url === `${this.issuer}/userinfo`) {
      const headers = init.headers as Record<string, string>
      if (headers.Authorization !== 'Bearer access-token-1') return json({ error: 'invalid_token' }, 401)
      return json({ sub: 'subject-1', email: 'alice@example.com', email_verified: true, ...this.userinfoClaims })
    }
    return json({ error: 'not_found' }, 404)
  }
}

function makeReq(url: string, headers: Record<string, string> = {}): http.IncomingMessage {
  const em = new EventEmitter() as http.IncomingMessage
  em.headers = headers
  em.method = 'GET'
  em.url = url
  em.socket = { remoteAddress: '203.0.113.10' } as http.IncomingMessage['socket']
  return em
}

interface Captured {
  status: number
  headers: Record<string, string | string[]>
  body: string
}

function makeRes(): { res: http.ServerResponse; captured: () => Captured } {
  const calls: Captured[] = []
  const res = {
    writeHead: vi.fn((status: number, headers: Record<string, string | string[]>) => {
      calls.push({ status, headers, body: '' })
    }),
    end: vi.fn((body?: string) => {
      if (calls.length > 0) calls[calls.length - 1].body = body ?? ''
    }),
  }
  return { res: res as unknown as http.ServerResponse, captured: () => calls[calls.length - 1] }
}

let tmpDir: string

beforeAll(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-oidc-'))
  initDb(path.join(tmpDir, 'oidc.db'))
})

afterAll(() => {
  closeDb()
  fs.rmSync(tmpDir, { recursive: true })
})

beforeEach(() => {
  const db = getDb()
  db.prepare('DELETE FROM oidc_identities').run()
  db.prepare('DELETE FROM users').run()
  db.prepare("INSERT INTO users (email, display_name, role, password_hash) VALUES ('admin@example.com', 'Admin', 'Admin', 'x')").run()
})

/** Run login then callback against the mock provider, the way a browser would. */
async function runFlow(
  idp: MockIdp,
  config: OidcConfig = CONFIG,
  options: { loginUrl?: string; callbackExtra?: string } = {},
): Promise<Captured> {
  const pending = new Map()
  const login = makeRes()
  await handleOidcLogin(makeReq(options.loginUrl ?? '/api/v1/auth/oidc/login'), login.res, { config, fetchFn: idp.fetch, pending })
  const loginResult = login.captured()
  expect(loginResult.status).toBe(302)
  const authorize = new URL(String(loginResult.headers.Location))
  idp.nonce = authorize.searchParams.get('nonce') ?? ''
  idp.expectedChallenge = authorize.searchParams.get('code_challenge') ?? ''
  const state = authorize.searchParams.get('state') ?? ''
  const cookie = (loginResult.headers['Set-Cookie'] as string[])[0].split(';')[0]
  const callback = makeRes()
  await handleOidcCallback(
    makeReq(`/api/v1/auth/oidc/callback?code=auth-code-1&state=${state}${options.callbackExtra ?? ''}`, { cookie }),
    callback.res,
    { config, fetchFn: idp.fetch, pending },
  )
  return callback.captured()
}

function users(): { email: string; role: string; password_hash: string | null; display_name: string | null }[] {
  return getDb().prepare('SELECT email, role, password_hash, display_name FROM users ORDER BY id').all() as
    { email: string; role: string; password_hash: string | null; display_name: string | null }[]
}

describe('OIDC configuration', () => {
  it('is off with no variables set, and reports no problem', () => {
    expect(readOidcConfig({})).toEqual({ config: null, problem: null })
  })

  it('stays off when partly set, naming the missing variables and no values', () => {
    const result = readOidcConfig({ TAPFLOW_OIDC_ISSUER: ISSUER, TAPFLOW_OIDC_CLIENT_SECRET: 'do-not-print-me' })
    expect(result.config).toBeNull()
    expect(result.problem).toContain('TAPFLOW_OIDC_CLIENT_ID')
    expect(result.problem).toContain('TAPFLOW_OIDC_REDIRECT_URI')
    expect(result.problem).not.toContain('do-not-print-me')
  })

  it('parses a full configuration with the least-privilege defaults', () => {
    const result = readOidcConfig({
      TAPFLOW_OIDC_ISSUER: `${ISSUER}/`,
      TAPFLOW_OIDC_CLIENT_ID: 'tapflow-client',
      TAPFLOW_OIDC_CLIENT_SECRET: 'secret',
      TAPFLOW_OIDC_REDIRECT_URI: CONFIG.redirectUri,
      TAPFLOW_OIDC_ALLOWED_EMAIL_DOMAINS: 'Example.com, @corp.example.com',
    })
    expect(result.problem).toBeNull()
    expect(result.config).toMatchObject({
      issuer: ISSUER,
      providerName: 'SSO',
      defaultRole: 'Viewer',
      allowedEmailDomains: ['example.com', 'corp.example.com'],
    })
  })

  it('refuses Admin as the default role and clear-text issuers off loopback', () => {
    const base = {
      TAPFLOW_OIDC_ISSUER: ISSUER,
      TAPFLOW_OIDC_CLIENT_ID: 'tapflow-client',
      TAPFLOW_OIDC_CLIENT_SECRET: 'secret',
      TAPFLOW_OIDC_REDIRECT_URI: CONFIG.redirectUri,
    }
    expect(readOidcConfig({ ...base, TAPFLOW_OIDC_DEFAULT_ROLE: 'Admin' }).config).toBeNull()
    expect(readOidcConfig({ ...base, TAPFLOW_OIDC_ISSUER: 'http://idp.example.com' }).config).toBeNull()
    expect(readOidcConfig({ ...base, TAPFLOW_OIDC_REDIRECT_URI: 'https://tapflow.example.com/callback' }).config).toBeNull()
  })

  it('allows http only on a real loopback host, not a DNS name starting with 127.', () => {
    const base = {
      TAPFLOW_OIDC_ISSUER: ISSUER,
      TAPFLOW_OIDC_CLIENT_ID: 'tapflow-client',
      TAPFLOW_OIDC_CLIENT_SECRET: 'secret',
      TAPFLOW_OIDC_REDIRECT_URI: CONFIG.redirectUri,
    }
    // 127.evil.example is a name anyone can register, so clear text there is not local.
    expect(readOidcConfig({ ...base, TAPFLOW_OIDC_ISSUER: 'http://127.evil.example' }).config).toBeNull()
    expect(readOidcConfig({
      ...base,
      TAPFLOW_OIDC_REDIRECT_URI: 'http://127.evil.example/api/v1/auth/oidc/callback',
    }).config).toBeNull()
    for (const issuer of ['http://127.0.0.1:8080', 'http://localhost:8080', 'http://[::1]:8080']) {
      expect(readOidcConfig({ ...base, TAPFLOW_OIDC_ISSUER: issuer }).config).not.toBeNull()
    }
  })
})

describe('OIDC login redirect', () => {
  it('discovers the provider and redirects with code flow, PKCE S256, state and nonce', async () => {
    const idp = new MockIdp()
    const pending = new Map()
    const login = makeRes()
    await handleOidcLogin(makeReq('/api/v1/auth/oidc/login'), login.res, { config: CONFIG, fetchFn: idp.fetch, pending })
    const result = login.captured()
    expect(result.status).toBe(302)
    const authorize = new URL(String(result.headers.Location))
    expect(authorize.origin + authorize.pathname).toBe(`${ISSUER}/authorize`)
    expect(authorize.searchParams.get('response_type')).toBe('code')
    expect(authorize.searchParams.get('client_id')).toBe(CONFIG.clientId)
    expect(authorize.searchParams.get('redirect_uri')).toBe(CONFIG.redirectUri)
    expect(authorize.searchParams.get('scope')).toBe('openid email profile')
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256')
    expect(authorize.searchParams.get('code_challenge')).toBeTruthy()
    expect(authorize.searchParams.get('state')).toBeTruthy()
    expect(authorize.searchParams.get('nonce')).toBeTruthy()
    const cookie = (result.headers['Set-Cookie'] as string[])[0]
    expect(cookie).toContain(`tapflow_oidc_state=${authorize.searchParams.get('state')}`)
    expect(cookie).toContain('HttpOnly')
    expect(pending.size).toBe(1)
  })

  it('rejects a discovery document whose issuer does not match the configured one', async () => {
    const idp = new MockIdp()
    idp.discoveryIssuer = 'https://other.example.com'
    const login = makeRes()
    await handleOidcLogin(makeReq('/api/v1/auth/oidc/login'), login.res, {
      config: CONFIG, fetchFn: idp.fetch, pending: new Map(),
    })
    expect(login.captured().headers.Location).toBe('/login?error=oidc')
  })

  it('answers 404 on both endpoints when SSO is not configured', async () => {
    const login = makeRes()
    await handleOidcLogin(makeReq('/api/v1/auth/oidc/login'), login.res, { config: null })
    expect(login.captured().status).toBe(404)
    const callback = makeRes()
    await handleOidcCallback(makeReq('/api/v1/auth/oidc/callback?code=x&state=y'), callback.res, { config: null })
    expect(callback.captured().status).toBe(404)
  })

  it('throttles login starts per client address before discovery or allocation', async () => {
    const idp = new MockIdp()
    let fetches = 0
    const fetchFn: FetchFn = async (url, init) => { fetches += 1; return idp.fetch(url, init) }
    const pending = new Map()
    const limiter = createRateLimiter({ maxAttempts: 3, baseDelayMs: 60_000 })
    const start = async (): Promise<Captured> => {
      const login = makeRes()
      await handleOidcLogin(makeReq('/api/v1/auth/oidc/login'), login.res, {
        config: CONFIG, fetchFn, pending, limiter,
      })
      return login.captured()
    }
    for (let i = 0; i < 3; i += 1) expect((await start()).status).toBe(302)
    const fetchesBefore = fetches
    const throttled = await start()
    expect(throttled.status).toBe(429)
    expect(throttled.headers['Retry-After']).toBe('60')
    // The refused start reached neither the provider nor the pending-flow map.
    expect(fetches).toBe(fetchesBefore)
    expect(pending.size).toBe(3)
  })

  it('keeps pending flows at the cap when starts race through discovery', async () => {
    const idp = new MockIdp()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const fetchFn: FetchFn = async (url, init) => { await gate; return idp.fetch(url, init) }
    const pending = new Map()
    const limiter = createRateLimiter({ maxAttempts: 10_000 })
    const starts = Array.from({ length: 1005 }, () => {
      const login = makeRes()
      return { login, done: handleOidcLogin(makeReq('/api/v1/auth/oidc/login'), login.res, {
        config: CONFIG, fetchFn, pending, limiter,
      }) }
    })
    // Every start is still waiting on discovery, and the cap already holds: the slot is
    // reserved before that await, not inserted after it.
    expect(pending.size).toBe(1000)
    release()
    await Promise.all(starts.map((start) => start.done))
    expect(pending.size).toBe(1000)
    for (const start of starts) expect(start.login.captured().status).toBe(302)
  })
})

describe('OIDC callback', () => {
  it('exchanges the code with PKCE, creates a Viewer with no password, and issues the session cookie', async () => {
    const idp = new MockIdp()
    const result = await runFlow(idp)
    expect(result.status).toBe(302)
    expect(result.headers.Location).toBe('/app-center')
    expect(idp.tokenRequests).toHaveLength(1)
    const created = users().find((user) => user.email === 'alice@example.com')
    expect(created).toMatchObject({ role: 'Viewer', password_hash: null, display_name: 'Alice Example' })
    const identities = getDb().prepare('SELECT issuer, subject FROM oidc_identities').all()
    expect(identities).toEqual([{ issuer: ISSUER, subject: 'subject-1' }])
    const cookies = result.headers['Set-Cookie'] as string[]
    const session = cookies.find((cookie) => cookie.startsWith('tapflow_token='))
    expect(session).toBeTruthy()
    const auth = getAuth(makeReq('/', { cookie: (session as string).split(';')[0] }))
    expect(auth).toMatchObject({ email: 'alice@example.com', role: 'Viewer' })
  })

  it('links a verified email to the existing account and keeps its role and password', async () => {
    getDb().prepare("INSERT INTO users (email, role, password_hash) VALUES ('alice@example.com', 'QA', 'salt:hash')").run()
    const idp = new MockIdp()
    idp.claimOverrides = { email: 'Alice@Example.com' }
    const result = await runFlow(idp)
    expect(result.headers.Location).toBe('/app-center')
    expect(users()).toHaveLength(2)
    expect(users().find((user) => user.email === 'alice@example.com'))
      .toMatchObject({ role: 'QA', password_hash: 'salt:hash' })
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM oidc_identities').get()).toEqual({ n: 1 })
  })

  it('signs the same subject in again after an email change at the provider', async () => {
    await runFlow(new MockIdp())
    const second = new MockIdp()
    second.claimOverrides = { email: 'alice.new@example.com' }
    const result = await runFlow(second)
    expect(result.headers.Location).toBe('/app-center')
    expect(users()).toHaveLength(2)
  })

  it('refuses an unverified email and creates nothing', async () => {
    const idp = new MockIdp()
    idp.claimOverrides = { email_verified: false }
    const result = await runFlow(idp)
    expect(result.headers.Location).toBe('/login?error=oidc')
    expect(users()).toHaveLength(1)
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM oidc_identities').get()).toEqual({ n: 0 })
  })

  it('refuses an email outside the allowed domains', async () => {
    const idp = new MockIdp()
    const result = await runFlow(idp, { ...CONFIG, allowedEmailDomains: ['corp.example.com'] })
    expect(result.headers.Location).toBe('/login?error=oidc')
    expect(users()).toHaveLength(1)
  })

  it('fills a missing email from userinfo for the same subject', async () => {
    const idp = new MockIdp()
    idp.omitEmailFromIdToken = true
    const result = await runFlow(idp)
    expect(result.headers.Location).toBe('/app-center')
    expect(users().find((user) => user.email === 'alice@example.com')).toBeTruthy()
  })

  it('does not keep the ID token verified flag for a userinfo email userinfo calls unverified', async () => {
    const idp = new MockIdp()
    // No address in the ID token, but a verified flag beside where it would have been.
    idp.claimOverrides = { email: undefined, email_verified: true }
    idp.userinfoClaims = { email_verified: false }
    const result = await runFlow(idp)
    expect(result.headers.Location).toBe('/login?error=oidc')
    expect(users()).toHaveLength(1)
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM oidc_identities').get()).toEqual({ n: 0 })
  })

  it('does not keep the ID token verified flag for a userinfo email with no flag of its own', async () => {
    const idp = new MockIdp()
    idp.claimOverrides = { email: undefined, email_verified: true }
    idp.userinfoClaims = { email_verified: undefined }
    const result = await runFlow(idp)
    expect(result.headers.Location).toBe('/login?error=oidc')
    expect(users()).toHaveLength(1)
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM oidc_identities').get()).toEqual({ n: 0 })
  })

  it('refuses to create the first account, so setup stays open for the first Admin', async () => {
    getDb().prepare('DELETE FROM users').run()
    const result = await runFlow(new MockIdp())
    expect(result.headers.Location).toBe('/login?error=oidc')
    expect(users()).toHaveLength(0)
  })

  it('spends the state once: a replayed callback fails', async () => {
    const idp = new MockIdp()
    const pending = new Map()
    const login = makeRes()
    await handleOidcLogin(makeReq('/api/v1/auth/oidc/login'), login.res, { config: CONFIG, fetchFn: idp.fetch, pending })
    const authorize = new URL(String(login.captured().headers.Location))
    idp.nonce = authorize.searchParams.get('nonce') ?? ''
    idp.expectedChallenge = authorize.searchParams.get('code_challenge') ?? ''
    const state = authorize.searchParams.get('state') ?? ''
    const cookie = (login.captured().headers['Set-Cookie'] as string[])[0].split(';')[0]
    const attempt = async (): Promise<Captured> => {
      const callback = makeRes()
      await handleOidcCallback(
        makeReq(`/api/v1/auth/oidc/callback?code=auth-code-1&state=${state}`, { cookie }),
        callback.res,
        { config: CONFIG, fetchFn: idp.fetch, pending },
      )
      return callback.captured()
    }
    expect((await attempt()).headers.Location).toBe('/app-center')
    expect((await attempt()).headers.Location).toBe('/login?error=oidc')
  })

  it('refuses a callback whose state cookie does not match', async () => {
    const idp = new MockIdp()
    const pending = new Map()
    const login = makeRes()
    await handleOidcLogin(makeReq('/api/v1/auth/oidc/login'), login.res, { config: CONFIG, fetchFn: idp.fetch, pending })
    const authorize = new URL(String(login.captured().headers.Location))
    const callback = makeRes()
    await handleOidcCallback(
      makeReq(`/api/v1/auth/oidc/callback?code=auth-code-1&state=${authorize.searchParams.get('state')}`, {
        cookie: 'tapflow_oidc_state=somebody-elses-state',
      }),
      callback.res,
      { config: CONFIG, fetchFn: idp.fetch, pending },
    )
    expect(callback.captured().headers.Location).toBe('/login?error=oidc')
    expect(idp.tokenRequests).toHaveLength(0)
  })
})

describe('OIDC return destination', () => {
  it('lands on the page the person was opening, query and hash included', async () => {
    const destination = '/automation/runs/run-1?flow=2#step'
    const result = await runFlow(new MockIdp(), CONFIG, {
      loginUrl: `/api/v1/auth/oidc/login?returnTo=${encodeURIComponent(destination)}`,
    })
    expect(result.headers.Location).toBe(destination)
  })

  it('drops a destination that would leave the origin or re-enter auth', async () => {
    for (const destination of [
      'https://evil.example/phish',
      '//evil.example/phish',
      '/\\evil.example/phish',
      '/..//evil.example/phish',
      '/api/v1/auth/oidc/login',
      '/login',
    ]) {
      const result = await runFlow(new MockIdp(), CONFIG, {
        loginUrl: `/api/v1/auth/oidc/login?returnTo=${encodeURIComponent(destination)}`,
      })
      expect(result.headers.Location).toBe('/app-center')
    }
  })

  it('ignores a destination supplied to the callback itself', async () => {
    const result = await runFlow(new MockIdp(), CONFIG, {
      callbackExtra: `&returnTo=${encodeURIComponent('/automation/runs/run-1')}`,
    })
    expect(result.headers.Location).toBe('/app-center')
  })
})

describe('OIDC identity linking', () => {
  it('refuses a second subject at the same issuer for an already linked account', async () => {
    await runFlow(new MockIdp())
    const second = new MockIdp()
    second.claimOverrides = { sub: 'subject-2' }
    const result = await runFlow(second)
    expect(result.headers.Location).toBe('/login?error=oidc')
    expect(users()).toHaveLength(2)
    expect(getDb().prepare('SELECT issuer, subject FROM oidc_identities').all())
      .toEqual([{ issuer: ISSUER, subject: 'subject-1' }])
  })

  it('allows the same account to link a subject from a different issuer', async () => {
    await runFlow(new MockIdp())
    const otherIssuer = 'https://idp2.example.com'
    const second = new MockIdp()
    second.issuer = otherIssuer
    second.discoveryIssuer = otherIssuer
    second.claimOverrides = { sub: 'subject-2' }
    const result = await runFlow(second, { ...CONFIG, issuer: otherIssuer })
    expect(result.headers.Location).toBe('/app-center')
    expect(getDb().prepare('SELECT issuer, subject FROM oidc_identities ORDER BY issuer').all()).toEqual([
      { issuer: ISSUER, subject: 'subject-1' },
      { issuer: otherIssuer, subject: 'subject-2' },
    ])
  })

  it('does not take email_verified from userinfo for a different address', async () => {
    const idp = new MockIdp()
    idp.claimOverrides = { email_verified: undefined }
    idp.userinfoClaims = { email: 'bob@example.com', email_verified: true }
    const result = await runFlow(idp)
    expect(result.headers.Location).toBe('/login?error=oidc')
    expect(users()).toHaveLength(1)
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM oidc_identities').get()).toEqual({ n: 0 })
  })

  it('takes email_verified from userinfo for the same address, case aside', async () => {
    const idp = new MockIdp()
    idp.claimOverrides = { email: 'Alice@Example.com', email_verified: undefined }
    idp.userinfoClaims = { email: 'alice@example.com', email_verified: true }
    const result = await runFlow(idp)
    expect(result.headers.Location).toBe('/app-center')
    expect(users().find((user) => user.email === 'alice@example.com')).toBeTruthy()
  })
})

describe('ID token validation', () => {
  const nowSec = Math.floor(Date.now() / 1000)
  const baseClaims: OidcClaims = {
    iss: ISSUER, aud: CONFIG.clientId, sub: 'subject-1',
    email: 'alice@example.com', email_verified: true,
    iat: nowSec, exp: nowSec + 600, nonce: 'nonce-1',
  }
  const verify = (token: string) => verifyIdToken(token, {
    issuer: ISSUER, clientId: CONFIG.clientId, nonce: 'nonce-1', keys: [publicJwk()], nowSec,
  })
  const codeOf = (token: string): string => {
    try {
      verify(token)
    } catch (err) {
      if (err instanceof OidcError) return err.code
      throw err
    }
    return 'accepted'
  }

  it('accepts a well-formed token', () => {
    expect(verify(signIdToken(baseClaims))).toMatchObject({ sub: 'subject-1' })
  })

  it('rejects a token signed by another key', () => {
    expect(codeOf(signIdToken(baseClaims, otherKeys.privateKey))).toBe('id-token-bad-signature')
  })

  it('rejects an expired token, a wrong audience, a wrong issuer and a wrong nonce', () => {
    expect(codeOf(signIdToken({ ...baseClaims, exp: nowSec - 3600 }))).toBe('id-token-expired')
    expect(codeOf(signIdToken({ ...baseClaims, aud: 'another-client' }))).toBe('id-token-wrong-audience')
    expect(codeOf(signIdToken({ ...baseClaims, iss: 'https://other.example.com' }))).toBe('id-token-wrong-issuer')
    expect(codeOf(signIdToken({ ...baseClaims, nonce: 'nonce-2' }))).toBe('id-token-wrong-nonce')
  })
})

describe('auth status', () => {
  it('reports SSO off by default and on, with its label, when configured', () => {
    for (const name of ['TAPFLOW_OIDC_ISSUER', 'TAPFLOW_OIDC_CLIENT_ID', 'TAPFLOW_OIDC_CLIENT_SECRET', 'TAPFLOW_OIDC_REDIRECT_URI']) {
      vi.stubEnv(name, '')
    }
    const off = makeRes()
    handleAuthStatus(makeReq('/api/v1/auth/status', { host: 'localhost:4000' }), off.res, [])
    expect(JSON.parse(off.captured().body).oidc).toEqual({ enabled: false, providerName: null })

    vi.stubEnv('TAPFLOW_OIDC_ISSUER', ISSUER)
    vi.stubEnv('TAPFLOW_OIDC_CLIENT_ID', CONFIG.clientId)
    vi.stubEnv('TAPFLOW_OIDC_CLIENT_SECRET', CONFIG.clientSecret)
    vi.stubEnv('TAPFLOW_OIDC_REDIRECT_URI', CONFIG.redirectUri)
    vi.stubEnv('TAPFLOW_OIDC_PROVIDER_NAME', 'Example SSO')
    const on = makeRes()
    handleAuthStatus(makeReq('/api/v1/auth/status', { host: 'localhost:4000' }), on.res, [])
    expect(JSON.parse(on.captured().body).oidc).toEqual({ enabled: true, providerName: 'Example SSO' })
    vi.unstubAllEnvs()
  })
})
