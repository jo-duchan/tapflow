import fs from 'fs'
import path from 'path'
import { describeConnectError, fetchWithToken, resolveToken, runningInCI, tokenRefusal, withoutRelayAddress, type TokenSource } from '@tapflowio/flow-runner'

/**
 * `tapflow build upload` / `tapflow build latest` (#1211): put a build on the relay, or find one that is there, and
 * print its id for `flow run --build`.
 *
 * **stdout is the id and nothing else**, so `BUILD_ID=$(tapflow build upload app.apk)` works; the rest goes to stderr.
 *
 * **The relay is `flow run`'s default, `ws://localhost:4000`**, not `TAPFLOW_RELAY_URL`: an id means something on one
 * relay only, so the command that finds it and the one that runs it must not disagree about where they connect.
 */
export interface BuildOptions {
  relay?: string
  token?: string
  label?: string
  status?: string
  /** `latest` only. */
  platform?: string
  app?: string
}

export interface BuildDeps {
  fetch: typeof fetch
  env: NodeJS.ProcessEnv
  out: (line: string) => void
  err: (line: string) => void
}

export function defaultBuildDeps(): BuildDeps {
  return {
    fetch: globalThis.fetch,
    env: process.env,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  }
}

/** What a run that could not start exits with, too: neither is the app's failure. */
const EXIT_ERROR = 2
const STATUSES = ['Backlog', 'In Progress', 'Done', 'Rejected']
/** The relay's `MAX_BUILD_TEXT` (`lib/buildVersion.ts`). */
const MAX_LABEL = 100
/** The most `GET /api/v1/builds` gives in one page. */
const PAGE = 100
const LIST_TIMEOUT_MS = 30_000

class BuildError extends Error {}

interface BuildRow {
  id: number
  name: string | null
  version_name: string | null
  build_number: string | null
  version_label: string | null
  platform: string | null
  bundle_id: string | null
}

/** The label as the relay stores it: a long branch name is cut on upload, so `latest` has to look for the cut one. */
function storedLabel(label: string): string {
  return label.trim().slice(0, MAX_LABEL).trim()
}

/** Runs one subcommand, turning what went wrong into a line on stderr and exit code 2. */
async function guarded(deps: BuildDeps, run: () => Promise<number>): Promise<number> {
  try {
    deps.out(String(await run()))
    return 0
  } catch (e) {
    if (!(e instanceof BuildError)) throw e
    deps.err(`✗ ${e.message}`)
    return EXIT_ERROR
  }
}

/** Refused rather than ignored: the relay takes an unknown status as none, and one it does not know matches nothing. */
function checkOptions(opts: BuildOptions): void {
  for (const [key, flag] of [['relay', '--relay'], ['token', '--token'], ['label', '--label'], ['status', '--status'], ['platform', '--platform'], ['app', '--app']] as const) {
    // What CI expands an unset variable to. Dropping the filter would answer with another branch's build.
    if (opts[key] !== undefined && opts[key].trim() === '') throw new BuildError(`${flag} is empty`)
  }
  if (opts.status !== undefined && !STATUSES.includes(opts.status)) {
    throw new BuildError(`--status must be one of ${STATUSES.map((s) => JSON.stringify(s)).join(', ')} (got ${JSON.stringify(opts.status)})`)
  }
  if (opts.platform !== undefined && opts.platform !== 'ios' && opts.platform !== 'android') {
    throw new BuildError(`--platform must be ios or android (got ${JSON.stringify(opts.platform)})`)
  }
}

/** `url` is the address as it was given, for messages: CI masks a secret as typed, and `https://` for `wss://` would show it. */
interface Relay { url: string; base: string; tokens: TokenSource; fetch: typeof fetch }

function relayOf(opts: BuildOptions, deps: BuildDeps): Relay {
  const url = opts.relay ?? 'ws://localhost:4000'
  let protocol: string
  try { protocol = new URL(url).protocol } catch { protocol = '' }
  if (!['ws:', 'wss:', 'http:', 'https:'].includes(protocol)) {
    throw new BuildError(`--relay is not a relay URL (${JSON.stringify(url)}): use e.g. ws://localhost:4000`)
  }
  const tokens = resolveToken({ relayUrl: url, env: deps.env, warn: deps.err, ...(opts.token !== undefined ? { explicit: opts.token } : {}) })
  // The builds API takes no request without one, not even from this machine.
  if (!tokens.token) throw new BuildError(tokenRefusal(tokens))
  // `fetch` refuses it in an error that quotes the whole header. A secret pasted with a line break in it is one.
  if (/[^\x21-\x7e]/.test(tokens.token)) throw new BuildError('the token has a space, a line break or another character no token has: copy it again')
  return { url, base: url.replace(/^ws/i, 'http'), tokens, fetch: deps.fetch }
}

async function call(relay: Relay, route: string, init: RequestInit = {}): Promise<unknown> {
  let res: Response
  let body: unknown
  try {
    res = await fetchWithToken(relay.tokens, new URL(route, relay.base).toString(), init as RequestInit & { headers?: Record<string, string> }, relay.fetch)
    // Inside the same try: the connection can go while the body is read.
    const text = await res.text()
    try { body = JSON.parse(text) } catch { body = undefined }
  } catch (e) {
    throw new BuildError(`could not reach the relay at ${relay.url}: ${runningInCI() ? withoutRelayAddress(describeConnectError(e), relay.url) : describeConnectError(e)}`)
  }
  if (res.ok) return body
  if (res.status === 401) throw new BuildError(tokenRefusal(relay.tokens))
  const said = (body as { error?: unknown } | undefined)?.error
  const detail = typeof said === 'string' ? said : ''
  if (res.status === 403) {
    throw new BuildError(`the relay refused the token${detail ? ` (${detail})` : ''}: builds need the builds:write scope, and uploading one an owner who is not a Viewer`)
  }
  throw new BuildError(`the relay answered ${res.status}${detail ? `: ${detail}` : ''}`)
}

/** An answer that is no build: a proxy's sign-in page, or something else listening there, says 200 too. */
const notARelay = (relay: Relay) => new BuildError(`${relay.url} answered with something other than a build: is it the relay's address?`)

function describeBuild(b: BuildRow): string {
  const version = [b.version_name, b.build_number && `(${b.build_number})`].filter(Boolean).join(' ')
  return [b.name ?? b.bundle_id ?? 'unknown app', version, b.platform && `[${b.platform}]`, b.version_label && `"${b.version_label}"`].filter(Boolean).join(' ')
}

export async function cmdBuildUpload(files: string[], opts: BuildOptions, deps: BuildDeps = defaultBuildDeps()): Promise<number> {
  return guarded(deps, async () => {
    checkOptions(opts)
    // A glob that matched two would otherwise upload whichever sorted first.
    if (files.length !== 1) {
      throw new BuildError(files.length === 0
        ? 'no build file given: tapflow build upload <file>'
        : `one build file at a time (got ${files.length}: ${files.join(', ')})`)
    }
    const file = files[0]!
    let size: number
    let blob: Blob
    try {
      const stat = fs.statSync(file)
      if (stat.isDirectory()) throw new BuildError(`${file} is a directory: zip the .app folder and upload the .app.zip`)
      size = stat.size
      // Read from disk as it is sent, so a 500 MB build is never held in memory.
      blob = await fs.openAsBlob(file)
    } catch (e) {
      if (e instanceof BuildError) throw e
      throw new BuildError(`cannot read ${file}: ${(e as Error).message}`)
    }
    const relay = relayOf(opts, deps)
    const form = new FormData()
    // Fields first: the relay reads them as they come, and they are in hand before the long part.
    if (opts.label !== undefined) form.append('label', opts.label)
    if (opts.status !== undefined) form.append('status', opts.status)
    form.append('file', blob, path.basename(file))
    deps.err(`uploading ${path.basename(file)} (${(size / 1024 / 1024).toFixed(1)} MB)...`)
    const build = await call(relay, '/api/v1/builds', { method: 'POST', body: form }) as BuildRow | undefined
    if (!Number.isInteger(build?.id)) throw notARelay(relay)
    deps.err(`uploaded ${describeBuild(build!)}`)
    return build!.id
  })
}

/** What `flow run --build` can tell apart: the same app on two platforms is two builds under test. */
const appKey = (b: BuildRow) => `${b.platform} ${b.bundle_id ?? b.name}`

export async function cmdBuildLatest(files: string[], opts: BuildOptions, deps: BuildDeps = defaultBuildDeps()): Promise<number> {
  return guarded(deps, async () => {
    checkOptions(opts)
    if (files.length > 0) throw new BuildError(`build latest takes no file (got ${files.join(', ')})`)
    const relay = relayOf(opts, deps)
    const label = opts.label === undefined ? undefined : storedLabel(opts.label)
    const query = new URLSearchParams({ limit: String(PAGE), sort: 'uploaded_at', dir: 'desc' })
    if (opts.platform !== undefined) query.set('platform', opts.platform)
    if (opts.status !== undefined) query.set('status', opts.status)
    // `q` finds the label anywhere in the label or the version: fewer pages to read, and the exact match is made here.
    if (label !== undefined) query.set('q', label)

    const found: BuildRow[] = []
    for (let page = 0; ; page++) {
      query.set('page', String(page))
      const body = await call(relay, `/api/v1/builds?${query.toString()}`, { signal: AbortSignal.timeout(LIST_TIMEOUT_MS) }) as { items?: unknown } | undefined
      if (!Array.isArray(body?.items)) throw notARelay(relay)
      const items = body.items as BuildRow[]
      found.push(...items.filter((b) => (label === undefined || b.version_label === label) && (opts.app === undefined || b.bundle_id === opts.app)))
      // One app on one platform: nothing further on can be newer, or make the answer ambiguous.
      if (items.length < PAGE || (found.length > 0 && opts.app !== undefined && opts.platform !== undefined)) break
    }
    const asked = [
      ...(opts.platform !== undefined ? [`--platform ${opts.platform}`] : []),
      ...(opts.app !== undefined ? [`--app ${opts.app}`] : []),
      ...(label !== undefined ? [`--label ${JSON.stringify(label)}`] : []),
      ...(opts.status !== undefined ? [`--status ${JSON.stringify(opts.status)}`] : []),
    ].join(' ')
    if (found.length === 0) throw new BuildError(asked ? `no build matches ${asked}` : 'no builds on the relay')
    const apps = [...new Map(found.map((b) => [appKey(b), b])).values()]
    if (apps.length > 1) {
      throw new BuildError(`builds of more than one app match${asked ? ` ${asked}` : ''}; name one with --platform and --app:\n`
        + apps.map((b) => `  --platform ${b.platform}${b.bundle_id ? ` --app ${b.bundle_id}` : ''}  ${b.name ?? ''}`.trimEnd()).join('\n'))
    }
    // By id, which only goes up: the list sorts by upload time, which is in whole seconds.
    const latest = found.reduce((a, b) => (b.id > a.id ? b : a))
    deps.err(`found ${describeBuild(latest)}`)
    return latest.id
  })
}
