import http from 'http'
import fs from 'fs'
import zlib from 'zlib'
import path from 'path'
import { randomUUID } from 'crypto'
import { spawnSync } from 'child_process'
import busboy from 'busboy'
import { androidSdkCandidates, findOnPath, hostExecutableName } from '@tapflowio/agent-core/utils'
import { createLogger } from '@tapflowio/agent-core'
import { getDb } from '../db.js'
import { parseBinaryPlist } from '../lib/binaryPlist.js'
import { readZipEntries } from '../lib/zipEntries.js'
import { machoHasSimulatorSlice } from '../lib/machoPlatform.js'
import { assertCanWrite, requireAuth, requireBuildAuth } from '../middleware/auth.js'
import { json, readJson } from '../router.js'
import { pipeUpload, pipeRequest, removeAfterWrite, unlinkSafe, StorageFullError } from '../lib/uploads.js'
import { deliverWebhooks } from '../lib/webhooks.js'
import { deleteBuildsWithDependents, type BuildFileDirs } from '../lib/buildDeletion.js'
import { buildBlockers, type BuildBlocker, type BuildUsageContext } from '../lib/buildUsage.js'
import { settleOrphanedRuns, type RunHolders } from './runs.js'
import { clampLabel, cleanBuildText, overrideOf, withBinary, MAX_BUILD_TEXT } from '../lib/buildVersion.js'
import { attachIfFree, holdsUnknown, idOn, ownerOf, promote, UNKNOWN_BUNDLE_ID, type Platform } from '../lib/appBundleIds.js'

const logger = createLogger('relay:builds')

// ── archive kind ───────────────────────────────────────────────────────────

// path.extname('app.tar.gz') === '.gz', so compound extensions can't be detected
// with extname alone. Match the full suffix, longest first.
export type BuildFileKind = 'ios-zip' | 'ios-tar' | 'android' | 'ipa' | 'aab' | 'unknown'

export function buildFileKind(filename: string): BuildFileKind {
  const lower = filename.toLowerCase()
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) return 'ios-tar'
  if (lower.endsWith('.zip')) return 'ios-zip'
  if (lower.endsWith('.apk')) return 'android'
  if (lower.endsWith('.ipa')) return 'ipa'
  if (lower.endsWith('.aab')) return 'aab'
  return 'unknown'
}

/** 알려진 아카이브 확장자를 벗긴 베이스 이름(메타 부재 시 앱 이름 폴백용). */
function stripArchiveExt(filename: string): string {
  const base = path.basename(filename)
  const lower = base.toLowerCase()
  for (const ext of ['.tar.gz', '.tgz', '.app.zip', '.zip', '.apk', '.ipa', '.aab']) {
    if (lower.endsWith(ext)) return base.slice(0, base.length - ext.length)
  }
  return base.replace(/\.[^.]+$/, '')
}

// ── zip / plist helpers ────────────────────────────────────────────────────

const XML_ENTITIES = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"]])

/** An app named "R&D" is written `R&amp;D`; read it back as the binary parser does, so both hosts agree. */
function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (whole, name: string) => {
    if (name[0] !== '#') return XML_ENTITIES.get(name) ?? whole
    const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })
}

// Matches a key at any depth, and a later match wins. A nested dict repeating a top-level CFBundle* key
// after it would therefore override it here but not in the binary parser, which reads the top level
// only. No Xcode template nests one (the usual nested keys are CFBundleURLName and CFBundleTypeName).
function parseXmlPlist(xml: string): Record<string, string> {
  const result: Record<string, string> = {}
  const re = /<key>([^<]+)<\/key>\s*<string>([^<]*)<\/string>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) result[decodeXmlEntities(m[1])] = decodeXmlEntities(m[2])
  return result
}

type AppInfo = {
  bundleId: string | null
  versionName: string | null
  buildNumber: string | null
  appName: string | null
}

/**
 * The parser checks every offset itself and its tests corrupt every byte to hold that. This catch is the
 * second line, not the first: an upload whose plist slipped past both is stored without metadata
 * instead of failing the request.
 */
function parseBinaryPlistSafely(plistBuf: Buffer): Record<string, string> | null {
  try {
    return parseBinaryPlist(plistBuf)
  } catch {
    return null
  }
}

/** A binary plist converted to XML by `plutil`, or null where it is missing (Docker, Linux) or fails. */
function plutilToXml(plistBuf: Buffer): string | null {
  const plutil = spawnSync('plutil', ['-convert', 'xml1', '-o', '-', '-'], {
    input: plistBuf,
    encoding: 'utf8',
  })
  return plutil.status === 0 ? plutil.stdout : null
}

/** Info.plist Buffer(xml 또는 bplist)에서 CFBundle* 를 파싱한다. 아카이브 종류와 무관. */
export function parseInfoPlist(plistBuf: Buffer, toXml: (buf: Buffer) => string | null = plutilToXml): AppInfo {
  let parsed: Record<string, string>

  if (plistBuf.subarray(0, 6).toString() === 'bplist') {
    // plutil first, so a relay on macOS reads exactly what it always has; the parser covers hosts without it (#1257).
    const xml = toXml(plistBuf)
    const fromBinary = xml === null ? parseBinaryPlistSafely(plistBuf) : parseXmlPlist(xml)
    if (fromBinary === null) return { bundleId: null, versionName: null, buildNumber: null, appName: null }
    parsed = fromBinary
  } else {
    parsed = parseXmlPlist(plistBuf.toString('utf8'))
  }

  return {
    bundleId: parsed['CFBundleIdentifier'] ?? null,
    versionName: parsed['CFBundleShortVersionString'] ?? null,
    buildNumber: parsed['CFBundleVersion'] ?? null,
    appName: parsed['CFBundleDisplayName'] ?? parsed['CFBundleName'] ?? null,
  }
}

// 아카이브 리스트/엔트리 읽기의 stdout 상한. 기본 maxBuffer(1MB)는 파일 많은 큰 .app
// 리스트나 큰 실행 바이너리에서 넘쳐(ENOBUFS, status=null) 검증을 스킵/오탐시킬 수 있어
// 넉넉히 잡는다. 초과 시엔 각 호출부가 fail-closed(거절)로 처리한다.
const ARCHIVE_READ_MAXBUFFER = 256 * 1024 * 1024 // 256 MB

/** The `.app` folder name is read from the archive and handed to `tar`/`unzip` as an argument after the archive path.
 *  A name starting with `-` is read there as an option, and two of them run a program: macOS bsdtar's
 *  `--use-compress-program` and GNU tar's `--checkpoint-action=exec=…` (BusyBox tar has neither). Info-ZIP unzip
 *  also takes `-x`/`-d` after the archive. `--` closes that for tar; unzip has no `--`, so both finders refuse such
 *  a name too, and no real build is named that way. */
function isOptionLike(name: string): boolean {
  return name.startsWith('-')
}

/** zip 내 루트 수준 *.app 디렉토리 이름을 찾는다. 없으면 null. */
function findAppDirInZip(zipPath: string): string | null {
  const list = spawnSync('unzip', ['-l', zipPath], { encoding: 'utf8', maxBuffer: ARCHIVE_READ_MAXBUFFER })
  if (list.status !== 0) return null
  // "  12345  2024-01-01 00:00:00  MyApp.app/"  형태를 매칭 (앱 이름에 공백 포함 가능)
  // HH:MM 시간 컬럼을 기준점으로 삼아 filename 컬럼만 캡처
  const re = /\d{2}:\d{2}\s+(\S[^/\n]*\.app)\/\s*$/m
  const m = re.exec(list.stdout as string)
  if (!m) return null
  // 루트 레벨만 (슬래시 미포함)
  const candidate = m[1]
  return candidate.includes('/') || isOptionLike(candidate) ? null : candidate
}

/** .app.zip에서 앱 메타데이터를 추출한다. 구조 오류 시 null. */
export function extractAppZipInfo(zipPath: string): AppInfo | null {
  const appDir = findAppDirInZip(zipPath)
  if (!appDir) return null

  const extract = spawnSync('unzip', ['-p', zipPath, `${appDir}/Info.plist`], { maxBuffer: ARCHIVE_READ_MAXBUFFER })
  if (extract.status !== 0 || !extract.stdout) return null

  return parseInfoPlist(extract.stdout as Buffer)
}

// ── tar.gz helpers (EAS 시뮬레이터 산출물) ──────────────────────────────────
// tar 는 순차 스캔이라 zip 처럼 랜덤액세스가 어렵다. tar 바이너리가 이름을 해석하게
// 두어(-tzf/-xzOf) PAX/GNU long-name 도 안전하게 처리한다 (손으로 파싱하지 않음).

/** tar.gz 내 루트 수준 *.app 디렉토리 이름을 찾는다. 없으면 null. */
function findAppDirInTar(tarPath: string): string | null {
  const list = spawnSync('tar', ['-tzf', tarPath], { encoding: 'utf8', maxBuffer: ARCHIVE_READ_MAXBUFFER })
  if (list.status !== 0) return null
  // 최상위 "Foo.app/..." 만 — 프레임워크 내부 중첩 .app/Info.plist 오탐 방지.
  const re = /^(?:\.\/)?([^/]+\.app)\//m
  const m = re.exec(list.stdout as string)
  return m && !isOptionLike(m[1]) ? m[1] : null
}

/** tar.gz 안 특정 엔트리를 stdout Buffer 로 읽는다. 실패 시 null. Exported for tests. */
export function readTarEntry(tarPath: string, entry: string): Buffer | null {
  // 아카이브가 "./Foo.app/..." 형태일 수 있어 두 후보를 시도한다.
  for (const name of [entry, `./${entry}`]) {
    const r = spawnSync('tar', ['-xzOf', tarPath, '--', name], { maxBuffer: ARCHIVE_READ_MAXBUFFER })
    if (r.status === 0 && r.stdout && (r.stdout as Buffer).length) return r.stdout as Buffer
  }
  return null
}

/** .tar.gz 안 *.app/Info.plist 에서 앱 메타데이터를 추출한다. 구조 오류 시 null. */
export function extractAppTarInfo(tarPath: string): AppInfo | null {
  const appDir = findAppDirInTar(tarPath)
  if (!appDir) return null

  const buf = readTarEntry(tarPath, `${appDir}/Info.plist`)
  if (!buf) return null

  return parseInfoPlist(buf)
}

// ── archive-agnostic dispatch ───────────────────────────────────────────────

/** Exported for tests. */
export function findAppDir(filePath: string): string | null {
  return buildFileKind(filePath) === 'ios-tar' ? findAppDirInTar(filePath) : findAppDirInZip(filePath)
}

export function extractAppInfo(filePath: string): AppInfo | null {
  return buildFileKind(filePath) === 'ios-tar' ? extractAppTarInfo(filePath) : extractAppZipInfo(filePath)
}

/** Resolve aapt from the SDK build-tools (any version). Candidate list mirrors `tapflow doctor` so the two agree; falls back to PATH. */
export function findAapt(): string | null {
  // ANDROID_HOME, ANDROID_SDK_ROOT, then the host default (%LOCALAPPDATA%\Android\Sdk on Windows, #1100).
  const candidates = androidSdkCandidates()
  const aaptName = hostExecutableName('aapt')

  for (const androidHome of candidates) {
    const buildToolsDir = path.join(androidHome, 'build-tools')
    if (!fs.existsSync(buildToolsDir)) continue
    const versions = fs.readdirSync(buildToolsDir)
      .filter(v => /^\d+\.\d+\.\d+$/.test(v))
      .sort((a, b) => {
        const p = (s: string) => s.split('.').map(Number)
        const [am, ai, ap] = p(a); const [bm, bi, bp] = p(b)
        return bm - am || bi - ai || bp - ap
      })
    for (const v of versions) {
      const aapt = path.join(buildToolsDir, v, aaptName)
      if (fs.existsSync(aapt)) return aapt
    }
  }

  // PATH fallback — relay 프로세스가 ANDROID_HOME을 상속받지 못한 경우
  // Windows has no `which`.
  if (process.platform === 'win32') return findOnPath('aapt')
  const which = spawnSync('which', ['aapt'], { encoding: 'utf8' })
  if (which.status === 0) return (which.stdout as string).trim()

  return null
}

/** Extract APK metadata via `aapt dump badging`. aaptFound=false means build-tools (aapt) is missing — extraction is impossible. */
export function extractApkInfo(apkPath: string): {
  bundleId: string | null; versionName: string | null
  buildNumber: string | null; appName: string | null
  aaptFound: boolean
} {
  const aapt = findAapt()
  const empty = { bundleId: null, versionName: null, buildNumber: null, appName: null, aaptFound: aapt !== null }
  if (!aapt) return empty
  const r = spawnSync(aapt, ['dump', 'badging', apkPath], { encoding: 'utf8' })
  if (r.status !== 0) return empty
  const out = r.stdout as string
  return {
    bundleId:    out.match(/package: name='([^']+)'/)?.[1] ?? null,
    versionName: out.match(/versionName='([^']+)'/)?.[1] ?? null,
    buildNumber: out.match(/versionCode='([^']+)'/)?.[1] ?? null,
    appName:     out.match(/application-label(?:-\w+)?:'([^']+)'/)?.[1] ?? null,
    aaptFound: true,
  }
}

export type UploadRoute =
  | { kind: 'ok'; appId: number }
  | { kind: 'app-not-found' }
  | { kind: 'reject-null-bundle' }

/**
 * Decide which app row a build belongs to.
 * An unidentifiable build (no bundleId — e.g. aapt missing / corrupt archive) is never used
 * as evidence of app identity: it must not be absorbed into a caller-named app nor promote it
 * to platform 'both'. With app_id → reject; without → isolate under `__unknown__`.
 * The reject keys off `isAndroidArtifact` (derived from the uploaded file, not the caller-supplied
 * `platform` field) so an APK sent with `platform=ios` can't bypass the guard. iOS degrades
 * gracefully instead, mirroring the lipo/findAapt Linux-relay precedent.
 *
 * With a bundle ID, the ID decides (#1086, rules in `lib/appBundleIds.ts`): `app_id` only adds the ID to that app when
 * the app has none on this platform and no other app holds it. An `app_id` naming no app — one a merge removed — is
 * routed by the ID instead of refused, so CI that pinned it keeps uploading.
 */
export function routeUploadToApp(
  db: ReturnType<typeof getDb>,
  opts: { appId: number | null; bundleId: string | null; appName: string; platform: Platform; isAndroidArtifact: boolean },
): UploadRoute {
  const { appId, bundleId, appName, platform, isAndroidArtifact } = opts

  if (appId != null) {
    const app = db.prepare('SELECT id FROM apps WHERE id = ?').get(appId)
    if (!app) {
      if (bundleId === null) return { kind: 'app-not-found' }
      return { kind: 'ok', appId: upsertApp(appName, bundleId, platform) }
    }
    if (bundleId === null && isAndroidArtifact) return { kind: 'reject-null-bundle' }
    if (bundleId !== null) {
      // The app that collects unreadable builds never takes a real ID, which would also leave that ID unmergeable.
      if (holdsUnknown(db, appId)) return { kind: 'ok', appId: upsertApp(appName, bundleId, platform) }
      const owner = ownerOf(db, bundleId)
      const taken = owner !== null && owner !== appId
      const otherIdHere = owner === null && idOn(db, appId, platform) !== null
      if (taken || otherIdHere) return { kind: 'ok', appId: upsertApp(appName, bundleId, platform) }
      attachIfFree(db, appId, platform, bundleId)
    }
    promote(db, appId, platform)
    return { kind: 'ok', appId }
  }

  return { kind: 'ok', appId: upsertApp(appName, bundleId ?? UNKNOWN_BUNDLE_ID, platform) }
}

/** Rejection message for an app_id-targeted APK upload whose metadata (bundleId) couldn't be read. Calls out a missing build-tools install specifically. */
function nullBundleMessage(aaptFound: boolean): string {
  if (!aaptFound) {
    return 'Android build-tools (aapt) not found on the relay host, so the APK package name could not be read. Install build-tools (run `tapflow setup android`) and retry, or upload without app_id to file it under a separate app.'
  }
  return 'Could not read the package name from the APK — it may be corrupt or not a valid APK.'
}

/** .app.zip / .tar.gz 의 .app 실행 바이너리에 시뮬레이터 슬라이스가 있는지 확인. */
function hasSimulatorSlice(filePath: string, appDir: string): boolean | null {
  const binaryName = path.basename(appDir, '.app')
  let binaryBuf: Buffer | null = null

  if (buildFileKind(filePath) === 'ios-tar') {
    binaryBuf = readTarEntry(filePath, `${appDir}/${binaryName}`)
  } else {
    const extract = spawnSync('unzip', ['-p', filePath, `${appDir}/${binaryName}`], { maxBuffer: ARCHIVE_READ_MAXBUFFER })
    if (extract.status === 0 && extract.stdout?.length) binaryBuf = extract.stdout as Buffer
  }

  if (!binaryBuf?.length) return null
  return machoHasSimulatorSlice(binaryBuf)
}

// ── app 자동 생성 / 조회 ──────────────────────────────────────────────────

export function upsertApp(name: string, bundleId: string, platform: Platform): number {
  const db = getDb()
  const owner = ownerOf(db, bundleId)
  if (owner !== null) {
    // The same ID on another platform joins the app, as it always has. An app that already has a different ID here
    // keeps it; the build still lands in the app that owns this one.
    attachIfFree(db, owner, platform, bundleId)
    promote(db, owner, platform)
    return owner
  }
  const id = db.prepare('INSERT INTO apps (name, platform) VALUES (?, ?)').run(name, platform).lastInsertRowid as number
  attachIfFree(db, id, platform, bundleId)
  return id
}

// ── handlers ──────────────────────────────────────────────────────────────

type BuildRowWithBinary = { binary_version_name: string | null; binary_build_number: string | null } & Record<string, unknown>

export function handleListBuilds(req: http.IncomingMessage, res: http.ServerResponse): void {
  const auth = requireBuildAuth(req, res)
  if (!auth) return

  const u = new URL(req.url ?? '/', 'http://x')
  const page    = Math.max(0, Number(u.searchParams.get('page') ?? 0))
  const limit   = Math.min(100, Math.max(1, Number(u.searchParams.get('limit') ?? 20)))
  const q       = u.searchParams.get('q') ?? ''
  const platform = u.searchParams.get('platform') ?? ''
  const status  = u.searchParams.get('status') ?? ''
  const appId   = u.searchParams.get('app_id') ?? ''
  const sortKey = ['uploaded_at', 'version_name', 'status_label'].includes(u.searchParams.get('sort') ?? '')
    ? u.searchParams.get('sort')! : 'uploaded_at'
  const sortDir = u.searchParams.get('dir') === 'asc' ? 'ASC' : 'DESC'

  const db = getDb()
  const conds: string[] = []
  const params: unknown[] = []

  // A substring search: `%`, `_` and the escape character itself are text to find, not wildcards. The version in use
  // and the label, now that the label is shown (#1084).
  if (q) {
    const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`
    conds.push(`(b.version_name LIKE ? ESCAPE '\\' OR b.version_label LIKE ? ESCAPE '\\')`)
    params.push(pattern, pattern)
  }
  if (platform) { conds.push('b.platform = ?'); params.push(platform) }
  if (status)   { conds.push('b.status_label = ?'); params.push(status) }
  if (appId)    { conds.push('b.app_id = ?'); params.push(Number(appId)) }

  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
  const baseFrom = `
    FROM builds_effective b
    LEFT JOIN apps ap ON ap.id = b.app_id
    LEFT JOIN users u  ON u.id  = b.uploader_id
  `

  const total = (db.prepare(
    `SELECT COUNT(*) as n ${baseFrom} ${where}`
  ).get(...params) as { n: number }).n

  const items = (db.prepare(`
    SELECT b.id, b.app_id, ap.name, b.version_name, b.build_number, b.binary_version_name, b.binary_build_number,
           b.version_label, b.status_label, b.platform,
           b.bundle_id, b.uploaded_at, b.completed_at, b.delete_after,
           COALESCE(u.display_name, substr(u.email, 1, instr(u.email, '@') - 1)) as uploader
    ${baseFrom}
    ${where}
    ORDER BY b.${sortKey} ${sortDir}
    LIMIT ? OFFSET ?
  `).all(...params, limit, page * limit) as BuildRowWithBinary[]).map(withBinary)

  json(res, 200, { items, total })
}

export function handleGetBuild(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  params: Record<string, string>
): void {
  if (!requireBuildAuth(req, res)) return

  const build = getDb().prepare(`
    SELECT b.id, b.app_id, ap.name, b.version_name, b.build_number, b.binary_version_name, b.binary_build_number,
           b.version_label, b.status_label, b.platform, b.bundle_id, b.uploaded_at, b.completed_at, b.delete_after
    FROM builds_effective b
    LEFT JOIN apps ap ON ap.id = b.app_id
    WHERE b.id = ?
  `).get(params.id) as BuildRowWithBinary | undefined

  if (!build) return json(res, 404, { error: 'Build not found' })
  json(res, 200, withBinary(build))
}

export async function handleUpdateBuild(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  params: Record<string, string>
): Promise<void> {
  const auth = requireAuth(req, res)
  if (!auth || !assertCanWrite(res, auth.userId)) return

  // Parse the body before reading current state, so the SELECT and UPDATE below run
  // with no await between them. Closes a TOCTOU window where two concurrent PATCHes
  // could both observe the old status_label and both fire the webhook.
  const body = await readJson<{
    status_label?: string | null; version_label?: unknown; version_name?: unknown; build_number?: unknown
  } | null>(req)
  if (!body || typeof body !== 'object') return json(res, 400, { error: 'Nothing to update' })

  const db = getDb()
  const existing = db.prepare('SELECT status_label, version_name, build_number FROM builds WHERE id = ?').get(params.id) as
    | { status_label: string | null; version_name: string | null; build_number: string | null }
    | undefined
  if (!existing) return json(res, 404, { error: 'Build not found' })

  const VALID_STATUS = ['Backlog', 'In Progress', 'Done', 'Rejected']
  const updates: string[] = []
  const values: unknown[] = []

  if ('status_label' in body) {
    if (body.status_label !== null && !VALID_STATUS.includes(body.status_label ?? '')) {
      return json(res, 400, { error: 'Invalid status_label' })
    }
    updates.push('status_label = ?')
    values.push(body.status_label ?? null)
    if (body.status_label === 'Done' && existing.status_label !== 'Done') {
      updates.push("completed_at = datetime('now')")
    } else if (body.status_label !== 'Done' && existing.status_label === 'Done') {
      updates.push('completed_at = NULL')
    }
  }
  // Each text field: trimmed, empty means none, at most MAX_BUILD_TEXT. An empty version or build number goes back to
  // what the build file says (#1084).
  const text: Array<[key: 'version_label' | 'version_name' | 'build_number', column: string, fromFile?: string | null]> = [
    ['version_label', 'version_label'],
    ['version_name', 'version_name_override', existing.version_name],
    ['build_number', 'build_number_override', existing.build_number],
  ]
  for (const [key, column, fromFile] of text) {
    if (!(key in body)) continue
    const value = cleanBuildText(body[key])
    if (value === false) return json(res, 400, { error: `${key} must be text of at most ${MAX_BUILD_TEXT} characters` })
    updates.push(`${column} = ?`)
    values.push(fromFile === undefined ? value : overrideOf(value, fromFile))
  }

  if (updates.length === 0) return json(res, 400, { error: 'Nothing to update' })

  const result = db.prepare(`UPDATE builds SET ${updates.join(', ')} WHERE id = ?`).run(...values, params.id)
  if (result.changes === 0) return json(res, 404, { error: 'Build not found' })
  json(res, 200, { ok: true })

  // Fire webhooks on a review-status transition into Done/Rejected. Fire-and-forget and
  // best-effort: neither the synchronous lookup nor delivery may reject the handler
  // after the response above has already been sent.
  const next = body.status_label
  if ('status_label' in body && (next === 'Done' || next === 'Rejected') && existing.status_label !== next) {
    try {
      const info = db
        .prepare('SELECT version_name, platform FROM builds_effective WHERE id = ?')
        .get(params.id) as { version_name: string | null; platform: string | null } | undefined
      void deliverWebhooks({
        event: 'build.status_changed',
        build: {
          id: String(params.id),
          platform: info?.platform ?? null,
          appVersion: info?.version_name ?? null,
          status: next,
        },
        changedAt: new Date().toISOString(),
      }).catch(() => {})
    } catch {
      // best-effort: never let webhook wiring reject the already-sent response
    }
  }
}

// Schedule deletion: an explicit, manual action that puts the build on the purge
// clock (delete_after = now + TTL). Orthogonal to status_label (issue #258).
export function handleScheduleBuildDeletion(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  params: Record<string, string>
): void {
  const auth = requireAuth(req, res)
  if (!auth || !assertCanWrite(res, auth.userId)) return
  const db = getDb()
  const result = db
    .prepare(`UPDATE builds SET delete_after = datetime('now', '+' || ? || ' days') WHERE id = ?`)
    .run(BUILD_TTL_DAYS, params.id)
  if (result.changes === 0) return json(res, 404, { error: 'Build not found' })
  // Return the authoritative timestamp so the client doesn't re-derive the TTL.
  const row = db.prepare('SELECT delete_after FROM builds WHERE id = ?').get(params.id) as { delete_after: string }
  json(res, 200, { ok: true, delete_after: row.delete_after })
}

// Cancel a scheduled deletion: take the build back off the purge clock.
export function handleCancelBuildDeletion(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  params: Record<string, string>
): void {
  const auth = requireAuth(req, res)
  if (!auth || !assertCanWrite(res, auth.userId)) return
  const result = getDb().prepare('UPDATE builds SET delete_after = NULL WHERE id = ?').run(params.id)
  if (result.changes === 0) return json(res, 404, { error: 'Build not found' })
  json(res, 200, { ok: true })
}

export interface DeleteBuildDeps {
  dirs: BuildFileDirs
  runHolders: RunHolders
  usageContext: () => BuildUsageContext
  onDeleted: (buildId: number, info: { actorId: number; force: boolean; blockers: BuildBlocker[] }) => void
}

/**
 * Immediate single-build deletion (#435). Cookie-only write access, synchronous check-and-delete so no
 * concurrent request in this process can interleave between blocker checks and the delete transaction.
 */
export function handleDeleteBuild(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  params: Record<string, string>,
  deps: DeleteBuildDeps,
): void {
  const auth = requireAuth(req, res)
  if (!auth || !assertCanWrite(res, auth.userId)) return

  if (!/^\d+$/.test(params.id)) return json(res, 400, { error: 'Invalid build id' })
  const buildId = Number(params.id)
  if (!Number.isSafeInteger(buildId) || buildId <= 0) return json(res, 400, { error: 'Invalid build id' })

  const u = new URL(req.url ?? '/', 'http://x')
  const forceParams = u.searchParams.getAll('force')
  if (forceParams.length > 1) return json(res, 400, { error: 'force must be true or false' })
  const forceRaw = forceParams[0]
  if (forceRaw !== undefined && forceRaw !== 'true' && forceRaw !== 'false') {
    return json(res, 400, { error: 'force must be true or false' })
  }
  const force = forceRaw === 'true'

  settleOrphanedRuns(deps.runHolders)
  const existing = getDb().prepare('SELECT id FROM builds WHERE id = ?').get(buildId) as { id: number } | undefined
  if (!existing) return json(res, 404, { error: 'Build not found' })

  const blockers = buildBlockers(buildId, deps.usageContext())
  if (blockers.length > 0 && !force) {
    return json(res, 409, { error: 'Build is in use', reason: 'build-in-use', blockers })
  }

  deleteBuildsWithDependents([buildId], deps.dirs)
  // The delete has committed. A throw in the follow-up work must not answer 500 for a build that is already gone.
  try {
    deps.onDeleted(buildId, { actorId: auth.userId, force, blockers })
  } catch (err) {
    logger.error(`build ${buildId} deleted, but its follow-up work failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  res.writeHead(204)
  res.end()
}

// 업로드 크기 상한(바이트). 기본 500 MB, TAPFLOW_MAX_BUILD_BYTES로 조정 가능.
function maxBuildUploadBytes(): number {
  const v = Number(process.env.TAPFLOW_MAX_BUILD_BYTES)
  return Number.isFinite(v) && v > 0 ? v : 500 * 1024 * 1024
}

// 해제 후 크기 상한(gzip bomb 방어). 압축 전 상한과 별개. 기본 업로드 상한×4.
function maxUnpackedBytes(): number {
  const v = Number(process.env.TAPFLOW_MAX_UNPACKED_BYTES)
  return Number.isFinite(v) && v > 0 ? v : maxBuildUploadBytes() * 4
}

/**
 * The name checks both archive validators share. A backslash counts as a separator and a drive letter as absolute,
 * because Info-ZIP reads a name from a DOS-host zip that way; no `.tar.gz` build has either, so tar is held to it too.
 */
function archiveEntryNameError(name: string): string | null {
  if (name.startsWith('/') || name.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(name)
    || name.split(/[\\/]/).some((seg) => seg === '..')) {
    return 'Archive contains an unsafe path (absolute or ".." escape) and was rejected.'
  }
  if (isOptionLike(name)) {
    return 'Archive contains a top-level entry whose name starts with "-" and was rejected.'
  }
  return null
}

/**
 * 업로드된 .tar.gz 를 설치 전에 검증한다 (R7). tar 바이너리가 이름을 해석하므로
 * PAX/GNU long-name 우회가 없다. 문제 시 에러 문구, 정상 시 null.
 * - 손상/비-gzip: tar -tzf 실패
 * - path traversal: 절대경로 또는 `..` 세그먼트
 * - symlink/hardlink 탈출: -tzvf 의 타입 문자(l/h)
 * - gzip bomb: 해제 스트림 바이트가 상한 초과 (전체 버퍼링 없이 조기 중단)
 */
export async function validateTarGz(tarPath: string): Promise<string | null> {
  // fail-closed: 버퍼 초과(ENOBUFS, status=null)나 tar 부재(ENOENT)면 stdout이 잘려
  // 검증이 우회될 수 있으므로 거절한다. maxBuffer 를 넉넉히 잡아 정상 아카이브는 통과.
  const list = spawnSync('tar', ['-tzf', tarPath], { encoding: 'utf8', maxBuffer: ARCHIVE_READ_MAXBUFFER })
  if (list.error || list.status !== 0) return 'Corrupt or invalid .tar.gz archive.'

  const names = (list.stdout as string).split('\n').filter(Boolean)
  for (const raw of names) {
    const nameError = archiveEntryNameError(raw.replace(/^\.\//, ''))
    if (nameError) return nameError
  }

  // 엔트리 타입 검사: ls -l 스타일 첫 문자 l(symlink)/h(hardlink) 거부.
  // 목록을 못 얻으면(에러/잘림) symlink 검사를 건너뛰지 말고 fail-closed 로 거절한다.
  const verbose = spawnSync('tar', ['-tzvf', tarPath], { encoding: 'utf8', maxBuffer: ARCHIVE_READ_MAXBUFFER })
  if (verbose.error || verbose.status !== 0) return 'Corrupt or invalid .tar.gz archive.'
  for (const line of (verbose.stdout as string).split('\n')) {
    const c = line[0]
    if (c === 'l' || c === 'h') {
      return 'Archive contains a symbolic or hard link and was rejected.'
    }
  }

  // gzip bomb: 스트리밍 해제 바이트를 세며 상한 초과 시 즉시 중단 (t3.small 메모리 보호).
  const cap = maxUnpackedBytes()
  return await new Promise<string | null>((resolve) => {
    let total = 0
    let done = false
    const input = fs.createReadStream(tarPath)
    const gunzip = zlib.createGunzip()
    const finish = (r: string | null) => {
      if (done) return
      done = true
      input.destroy()
      gunzip.destroy()
      resolve(r)
    }
    gunzip.on('data', (chunk: Buffer) => {
      total += chunk.length
      if (total > cap) finish('Archive exceeds the maximum unpacked size limit.')
    })
    gunzip.on('end', () => finish(null))
    gunzip.on('error', () => finish('Corrupt or invalid .tar.gz archive.'))
    input.on('error', () => finish('Corrupt or invalid .tar.gz archive.'))
    input.pipe(gunzip)
  })
}

const S_IFMT = 0o170000
const S_IFREG = 0o100000
const S_IFDIR = 0o040000

/**
 * The `.app.zip` counterpart of `validateTarGz`: the same refusals, read from the central directory (`zipEntries.ts`
 * says why not through `unzip`). Error text on failure, null when the archive is fine.
 *
 * - **Links and special files.** Only a file type of regular, directory or none (Python's `zipfile` writes a bare
 *   permission) passes, whatever host the entry names. Refusing every link costs no real build: on 2026-12-23 four
 *   real `.app.zip` uploads (two React Native, Apple's FoodTruck, Ice Cubes zipped by `ditto`) held 0 symlinks.
 * - **Size is the declared one.** The relay never inflates a whole zip (its `unzip -p` reads are capped), so this is
 *   here to refuse an oversized build at upload rather than on the agent Mac, not to stop a bomb aimed at the relay.
 */
export function validateZip(zipPath: string): string | null {
  let entries
  try {
    entries = readZipEntries(zipPath)
  } catch {
    return 'Corrupt or invalid .app.zip archive.'
  }

  const cap = maxUnpackedBytes()
  let total = 0
  for (const entry of entries) {
    for (const name of entry.names) {
      const nameError = archiveEntryNameError(name)
      if (nameError) return nameError
    }
    const type = entry.mode & S_IFMT
    if (type !== 0 && type !== S_IFREG && type !== S_IFDIR) {
      return 'Archive contains a symbolic link or special file and was rejected. '
        + 'Remove it from the .app, or zip with `zip -r` (without -y), which stores the file a link points to.'
    }
    total += entry.uncompressedSize
    if (total > cap) return 'Archive exceeds the maximum unpacked size limit.'
  }
  return null
}

export function handleUploadBuild(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  uploadsDir: string
): void {
  const auth = requireBuildAuth(req, res)
  if (!auth || !assertCanWrite(res, auth.userId)) return

  const bb = busboy({ headers: req.headers, limits: { fileSize: maxBuildUploadBytes() } })
  const fields: Record<string, string> = {}
  let savedPath = ''
  let originalName = ''
  let fileError = ''
  let writePromise: Promise<void> = Promise.resolve()

  bb.on('field', (name, val) => { fields[name] = val })

  // Set at the parser's error. A file part that starts after it is never fed its end, so it is not written.
  let failed = false
  bb.on('file', (_field, stream, info) => {
    // busboy destroys a file's stream with an error when the body ends inside it, and a stream with no
    // `'error'` listener throws. The response is `bb`'s own `'error'` handler's job.
    stream.on('error', () => {})
    // Answered already: busboy reports a malformed part header and parses on, so a part after it can start.
    if (failed) { stream.resume(); return }
    // One file a build. A second part replaced the first in this state, so the first stayed on disk with no row.
    if (savedPath || fileError) { stream.resume(); return }
    // No filename when busboy took the part for a file only by its `application/octet-stream` type. An empty
    // name is an unknown kind, so it is refused below like any other unsupported file.
    originalName = info.filename ?? ''
    const kind = buildFileKind(originalName)

    if (kind === 'ipa') {
      fileError = 'iOS simulator builds must be in .app.zip or .tar.gz format. Zip (or tar.gz, e.g. an EAS simulator build) the .app directory built for iphonesimulator and upload it.'
      stream.resume()
      return
    }
    if (kind === 'aab') {
      fileError = 'Android emulator installs require an .apk. Build an .apk (not .aab) and upload it.'
      stream.resume()
      return
    }
    if (kind === 'unknown') {
      fileError = 'Only .app.zip / .tar.gz (iOS) or .apk (Android) files allowed'
      stream.resume()
      return
    }

    // 충돌 방지: 같은 ms + 같은 파일명 동시 업로드(특히 CI 자동화) 시 file_path 공유를 막는다.
    const fileName = `${Date.now()}-${randomUUID().slice(0, 8)}_${path.basename(originalName)}`
    savedPath = path.join(uploadsDir, 'builds', fileName)
    fs.mkdirSync(path.dirname(savedPath), { recursive: true })
    // 크기 상한 초과 시 busboy가 스트림을 잘라('limit') 보내므로, 잘린 파일을 유효 빌드로 저장하면 안 된다.
    stream.on('limit', () => { fileError = 'File exceeds the upload size limit' })
    writePromise = pipeUpload(stream, savedPath, 'failed build upload')
  })

  bb.on('finish', async () => {
    if (failed) return // answered by 'error'; see pipeRequest
    // A failed write rejects this, and an uncaught rejection in this async listener would end the relay.
    // `pipeUpload` has already removed the file.
    try {
      await writePromise
    } catch (err) {
      if (err instanceof StorageFullError) return json(res, 507, { error: err.message })
      return json(res, 500, { error: 'Upload failed' })
    }
    if (fileError) {
      if (savedPath) unlinkSafe(savedPath, 'rejected upload')
      return json(res, 400, { error: fileError })
    }
    if (!savedPath) return json(res, 400, { error: 'File required' })
    // Before any archive work, so a refused request does not pay for validating it.
    const label = clampLabel(fields.label)
    const versionInput = cleanBuildText(fields.version_name)
    const buildInput = cleanBuildText(fields.build_number)
    if (versionInput === false || buildInput === false) {
      unlinkSafe(savedPath, 'rejected upload')
      return json(res, 400, { error: `version_name and build_number are at most ${MAX_BUILD_TEXT} characters` })
    }

    const kind = buildFileKind(originalName)
    const isIos = kind === 'ios-zip' || kind === 'ios-tar'
    // What the file is, not the caller's `platform` field: it decides which of the app's IDs the build's becomes.
    const platform: Platform = isIos ? 'ios' : 'android'
    const status = ['Backlog', 'In Progress', 'Done', 'Rejected'].includes(fields.status)
      ? fields.status : null

    let bundleId: string | null = null
    let versionName: string | null = null
    let buildNumber: string | null = null
    let resolvedAppName: string | null = null
    let aaptFound = true // only updated in the android branch — ios doesn't use aapt

    if (isIos) {
      // Both archive kinds are checked for traversal, links and size before anything reads them (R7, GHSA-qf34).
      const archiveError = kind === 'ios-tar' ? await validateTarGz(savedPath) : validateZip(savedPath)
      if (archiveError) {
        unlinkSafe(savedPath, 'rejected upload')
        return json(res, 400, { error: archiveError })
      }

      const info = extractAppInfo(savedPath)
      if (info === null) {
        fs.unlinkSync(savedPath)
        return json(res, 400, { error: 'No .app directory found in the archive. Upload a .app.zip or .tar.gz that contains a .app directory.' })
      }

      // Reject a build with no simulator slice, read from the Mach-O header so it runs on every OS (#1338).
      const appDir = findAppDir(savedPath)
      if (appDir) {
        const sliceOk = hasSimulatorSlice(savedPath, appDir)
        if (sliceOk === false) {
          fs.unlinkSync(savedPath)
          return json(res, 400, { error: 'This build contains device-only slices. Build for iphonesimulator to include a simulator slice.' })
        }
      }

      bundleId     = info.bundleId
      versionName  = info.versionName
      buildNumber  = info.buildNumber
      resolvedAppName = info.appName
    } else {
      const info = extractApkInfo(savedPath)
      bundleId        = info.bundleId
      versionName     = info.versionName
      buildNumber     = info.buildNumber
      resolvedAppName = info.appName
      aaptFound       = info.aaptFound
    }

    // Not the label: it is a note on the build, and naming an app after "staging" is how the two used to mix (#1084).
    const appName = resolvedAppName ?? stripArchiveExt(originalName)

    const db = getDb()
    const filePath = savedPath
    // Routing can add an ID and widen the app's platform before the build row goes in; one transaction, so a failed
    // insert leaves no ID behind on an app that never got the build.
    // This listener is async, so a throw here is an unhandled rejection and the CLI exits the relay on one. The
    // insert can throw: uploader_id is a FK, and an Admin may remove the uploader while a long upload is still
    // arriving, which #1327 made possible for anyone who has uploaded before. Same answer as comments.ts.
    let outcome
    try {
      outcome = db.transaction(() => {
        const route = routeUploadToApp(db, {
          appId: fields.app_id ? Number(fields.app_id) : null,
          bundleId, appName, platform,
          isAndroidArtifact: !isIos, // from the uploaded file kind, not the caller-supplied platform field
        })
        if (route.kind !== 'ok') return route
        // Allocate id explicitly from build_id_high_water inside this transaction so deleted build ids
        // are never reused (enforced by migration 026's AFTER INSERT trigger).
        const result = db.prepare(`
          INSERT INTO builds (id, app_id, version_name, build_number, version_name_override, build_number_override,
                              bundle_id, status_label, file_path, label, version_label, uploader_id, platform)
          VALUES ((SELECT high_water FROM build_id_high_water WHERE only = 1) + 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(route.appId, versionName, buildNumber, overrideOf(versionInput, versionName), overrideOf(buildInput, buildNumber),
          bundleId, status, filePath, label, label, auth.userId, platform)
        return { kind: 'inserted' as const, buildId: result.lastInsertRowid }
      })()
    } catch (err) {
      // Logged: the catch also takes a routing or SQLite failure, which the 500 alone would hide.
      console.warn('[tapflow] build insert failed', (err as Error).message)
      unlinkSafe(savedPath, 'failed build insert')
      return json(res, 500, { error: 'Could not save the build' })
    }
    if (outcome.kind === 'app-not-found') {
      unlinkSafe(savedPath, 'app not found')
      return json(res, 404, { error: 'App not found' })
    }
    if (outcome.kind === 'reject-null-bundle') {
      unlinkSafe(savedPath, 'rejected upload')
      return json(res, 400, { error: nullBundleMessage(aaptFound) })
    }
    const result = { lastInsertRowid: outcome.buildId }

    const build = db.prepare(`
      SELECT b.id, b.app_id, ap.name, b.version_name, b.build_number, b.binary_version_name, b.binary_build_number,
             b.version_label, b.bundle_id, b.status_label, b.platform, b.uploaded_at
      FROM builds_effective b LEFT JOIN apps ap ON ap.id = b.app_id
      WHERE b.id = ?
    `).get(result.lastInsertRowid) as BuildRowWithBinary

    json(res, 201, withBinary(build))
  })

  bb.once('error', () => {
    failed = true
    removeAfterWrite(writePromise, savedPath, 'abandoned build upload')
    if (!res.headersSent) json(res, 500, { error: 'Upload failed' })
  })
  pipeRequest(req, bb)
}

// Fall back to 7 when the env var is missing or malformed; a NaN here would make
// SQLite store delete_after as NULL and silently skip scheduling.
const ttlEnv = Number(process.env['TAPFLOW_BUILD_TTL_DAYS'])
const BUILD_TTL_DAYS = Number.isFinite(ttlEnv) && ttlEnv > 0 ? ttlEnv : 7

// `uploadsDir` is this install's, because the stored `file_path` names wherever the data directory
// was at upload time — see `resolveBuildFile`. Without it a moved install's expired builds kept
// their files for good, and the purge deleted only the rows.
export function purgeExpiredBuilds(dirs: BuildFileDirs): void {
  const expired = getDb().prepare(
    `SELECT id FROM builds WHERE delete_after IS NOT NULL AND delete_after < datetime('now')`
  ).all() as { id: number }[]
  if (expired.length === 0) return
  deleteBuildsWithDependents(expired.map((r) => r.id), dirs)
}
