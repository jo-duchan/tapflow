import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { posix as posixPath } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { confirm, isCancel } from '@clack/prompts'
import { findOnPath } from '@tapflowio/agent-core/utils'
import { isInteractive } from './interactive.js'
import type { SetupStepResult } from './setup.js'
import {
  ANDROID_AVD_IMAGE_API, ANDROID_AVD_SPECS, ANDROID_BUILD_TOOLS, ANDROID_ENV_MARKER_END,
  ANDROID_ENV_MARKER_START, ANDROID_JDK_MAJOR, ANDROID_JDK_MIN_MAJOR, ANDROID_REPOSITORY_XML,
  LICENSE_INPUT, SDKMANAGER_INSTALL_ATTEMPTS, adoptiumApiUrl, androidSystemImage, newShellHint,
  parseAdoptiumAssets, parseCmdlineToolsArchive, parseDeviceIds, parseJavaMajor,
  type AndroidSetupDeps, type JdkFound,
} from './setup-android-common.js'

// `tapflow setup android` on Linux, without Homebrew or Android Studio.
//
// Mirrors the Windows flow (setup-android-windows.ts) — JDK → SDK → AVD, each step skipped when
// already satisfied, every download asked for first — with Linux-native pieces:
//
// - **JDK**: one already usable (JAVA_HOME, then `java` on PATH, then a JDK tapflow downloaded earlier)
//   is reused if it is 17+, which is what cmdline-tools 23 needs. Otherwise Temurin 21 is unpacked
//   from Adoptium's tar.gz under the per-machine tapflow home, without root.
// - **cmdline-tools**: the Linux archive and SHA-1 come from Google's repository manifest, the same
//   source sdkmanager reads, so there is no pinned URL to go stale. `unzip` extracts it.
// - **SDK**: ANDROID_HOME / ANDROID_SDK_ROOT if set, else `~/Android/Sdk`, matching the agent and
//   doctor. An existing SDK is extended, not replaced; only missing packages are asked for.
// - **Environment**: ANDROID_HOME and the SDK's tool folders go into `~/.zshrc` or `~/.bashrc`,
//   behind the same marker block the macOS path writes.
//
// KVM is reported, never changed: it needs BIOS/UEFI and group membership.

export const LINUX_JDK_MIN_MAJOR = ANDROID_JDK_MIN_MAJOR
export const LINUX_JDK_MAJOR = ANDROID_JDK_MAJOR

/** Everything that touches the machine, plus the shell rc helpers the Linux path needs. */
export interface LinuxSetupDeps extends AndroidSetupDeps {
  readText: (file: string) => string
  write: (file: string, text: string) => void
}

// ── locations ──────────────────────────────────────────────────────────────

/** ANDROID_HOME / ANDROID_SDK_ROOT if set, else Android Studio's default `~/Android/Sdk`. */
export function linuxSdkDir(deps: Pick<LinuxSetupDeps, 'env' | 'home'>): string {
  const set = deps.env['ANDROID_HOME'] || deps.env['ANDROID_SDK_ROOT']
  if (set) return set
  return posixPath.join(deps.home, 'Android', 'Sdk')
}

/** Where a JDK tapflow downloads itself lives: `~/.tapflow/tools/jdk`, as on Windows. */
export function managedJdkRoot(deps: Pick<LinuxSetupDeps, 'toolsHome'>): string {
  return posixPath.join(deps.toolsHome(), 'tools', 'jdk')
}

export function linuxSystemImage(arch: string): string {
  return androidSystemImage(arch)
}

const sdkmanagerOf = (sdk: string) => posixPath.join(sdk, 'cmdline-tools', 'latest', 'bin', 'sdkmanager')
const avdmanagerOf = (sdk: string) => posixPath.join(sdk, 'cmdline-tools', 'latest', 'bin', 'avdmanager')
/** Both manager scripts, since the AVD step needs avdmanager: a lone sdkmanager would pass the SDK step and fail every run after. */
const cmdlineToolsReady = (deps: Pick<LinuxSetupDeps, 'exists'>, sdk: string) => deps.exists(sdkmanagerOf(sdk)) && deps.exists(avdmanagerOf(sdk))
const emulatorOf = (sdk: string) => posixPath.join(sdk, 'emulator', 'emulator')

// ── JDK ────────────────────────────────────────────────────────────────────

function javaMajorAt(deps: LinuxSetupDeps, javaExe: string): number | null {
  const r = deps.run(javaExe, ['-version'])
  // `java -version` writes to stderr.
  return parseJavaMajor(`${r.stderr}\n${r.stdout}`)
}

/** A usable JDK (17+): JAVA_HOME first, then `java` on PATH, then one tapflow downloaded earlier. */
export function findUsableJdkLinux(deps: LinuxSetupDeps): JdkFound | null {
  const candidates: { javaHome: string | null; javaExe: string }[] = []
  const javaHome = deps.env['JAVA_HOME']
  if (javaHome) candidates.push({ javaHome, javaExe: posixPath.join(javaHome, 'bin', 'java') })
  const onPath = deps.which('java')
  if (onPath) candidates.push({ javaHome: null, javaExe: onPath })
  for (const home of managedJdkHomes(deps)) candidates.push({ javaHome: home, javaExe: posixPath.join(home, 'bin', 'java') })
  for (const c of candidates) {
    if (!deps.exists(c.javaExe)) continue
    const major = javaMajorAt(deps, c.javaExe)
    if (major !== null && major >= LINUX_JDK_MIN_MAJOR) return { ...c, major }
  }
  return null
}

function managedJdkHomes(deps: LinuxSetupDeps): string[] {
  const root = managedJdkRoot(deps)
  if (!deps.exists(root)) return []
  try {
    return deps.readdir(root).filter((d) => d.startsWith('jdk-')).sort().reverse().map((d) => posixPath.join(root, d))
  } catch {
    return []
  }
}

async function installJdkFromArchive(deps: LinuxSetupDeps): Promise<JdkFound | null> {
  const pkg = parseAdoptiumAssets(await deps.fetchText(adoptiumApiUrl(deps.arch, 'linux')), '.tar.gz')
  if (!pkg) return null
  const work = deps.tempDir()
  // One cleanup for the workspace's whole life: a rejected download or hash leaves no partial archive behind.
  try {
    const archive = posixPath.join(work, pkg.name)
    deps.log(`Downloading ${pkg.name}…`)
    await deps.download(pkg.link, archive)
    if ((await deps.fileHash(archive, 'sha256')).toLowerCase() !== pkg.checksum.toLowerCase()) {
      throw new Error(`checksum mismatch for ${pkg.name}`)
    }
    const root = managedJdkRoot(deps)
    deps.mkdirp(root)
    if (deps.run('tar', ['-xzf', archive, '-C', root]).status !== 0) return null
  } finally {
    deps.remove(work)
  }
  return findUsableJdkLinux(deps)
}

function jdkFailure(detail: string): SetupStepResult {
  return { label: 'Java (JDK)', ok: false, detail }
}

const JDK_MANUAL = `Install a JDK ${LINUX_JDK_MIN_MAJOR}+ with your package manager (e.g. sudo apt install openjdk-${LINUX_JDK_MAJOR}-jdk) and re-run tapflow setup android.`

export async function checkAndFixJdkLinux(deps: LinuxSetupDeps): Promise<{ result: SetupStepResult; jdk: JdkFound | null }> {
  const found = findUsableJdkLinux(deps)
  if (found) return { result: { label: `Java (JDK ${found.major})`, ok: true, state: 'found' }, jdk: found }
  if (!deps.interactive()) {
    return { result: { ...jdkFailure(`${JDK_MANUAL} (skipped in non-interactive mode)`), warn: true }, jdk: null }
  }
  if (!(await deps.confirm(`A JDK ${LINUX_JDK_MIN_MAJOR}+ is required for the Android SDK tools. Install Temurin ${LINUX_JDK_MAJOR} from adoptium.net into the tapflow folder?`))) {
    return { result: { ...jdkFailure(`Skipped. ${JDK_MANUAL}`), warn: true }, jdk: null }
  }
  try {
    const jdk = await installJdkFromArchive(deps)
    if (jdk) {
      return { result: { label: `Java (JDK ${jdk.major}) installed`, ok: true, state: 'created', detail: `JDK at ${jdk.javaHome ?? jdk.javaExe}.` }, jdk }
    }
  } catch (e) {
    return { result: jdkFailure(`JDK download failed: ${(e as Error).message}. ${JDK_MANUAL}`), jdk: null }
  }
  return { result: jdkFailure(`JDK install failed. ${JDK_MANUAL}`), jdk: null }
}

// ── archives ───────────────────────────────────────────────────────────────

/** Unpack a zip with `unzip` (installed on most Linux hosts; required by the Android path). */
export function extractZipLinux(deps: LinuxSetupDeps, zip: string, destDir: string): boolean {
  return deps.run('unzip', ['-q', zip, '-d', destDir]).status === 0
}

// ── cmdline-tools ──────────────────────────────────────────────────────────

async function installCmdlineTools(deps: LinuxSetupDeps, sdk: string): Promise<string | null> {
  const archive = parseCmdlineToolsArchive(await deps.fetchText(ANDROID_REPOSITORY_XML), 'linux')
  if (!archive) throw new Error('cmdline-tools for Linux not found in the Android repository manifest')
  // Downloaded and unpacked beside its destination, so the final move is a rename on one volume.
  const work = posixPath.join(sdk, 'cmdline-tools', '.tapflow-download')
  if (deps.exists(work)) deps.remove(work)
  deps.mkdirp(work)
  // One cleanup for the workspace's whole life: a rejected download or hash leaves no partial archive behind.
  try {
    const zip = posixPath.join(work, 'cmdline-tools.zip')
    deps.log(`Downloading Android command-line tools ${archive.revision} (${Math.round(archive.size / 1_000_000)} MB)…`)
    await deps.download(archive.url, zip)
    if ((await deps.fileHash(zip, 'sha1')).toLowerCase() !== archive.sha1) {
      throw new Error('checksum mismatch for the Android command-line tools')
    }
    const unpacked = posixPath.join(work, 'unpacked')
    deps.mkdirp(unpacked)
    if (!extractZipLinux(deps, zip, unpacked)) return null
    // The zip holds `cmdline-tools/{bin,lib,…}`; sdkmanager expects it at `<sdk>/cmdline-tools/latest`.
    const target = posixPath.join(sdk, 'cmdline-tools', 'latest')
    deps.mkdirp(posixPath.join(sdk, 'cmdline-tools'))
    if (deps.exists(target)) deps.remove(target)
    deps.rename(posixPath.join(unpacked, 'cmdline-tools'), target)
  } finally {
    deps.remove(work)
  }
  return cmdlineToolsReady(deps, sdk) ? sdkmanagerOf(sdk) : null
}

// ── SDK packages ───────────────────────────────────────────────────────────

function hasAapt(deps: LinuxSetupDeps, sdk: string): boolean {
  const dir = posixPath.join(sdk, 'build-tools')
  if (!deps.exists(dir)) return false
  try {
    return deps.readdir(dir).some((v) => deps.exists(posixPath.join(dir, v, 'aapt')))
  } catch {
    return false
  }
}

/** The SDK packages still missing, in install order. Present ones are left alone. */
export function missingSdkPackagesLinux(deps: LinuxSetupDeps, sdk: string): string[] {
  const image = linuxSystemImage(deps.arch)
  const missing: string[] = []
  if (!deps.exists(posixPath.join(sdk, 'platform-tools', 'adb'))) missing.push('platform-tools')
  if (!deps.exists(emulatorOf(sdk))) missing.push('emulator')
  if (!hasAapt(deps, sdk)) missing.push(`build-tools;${ANDROID_BUILD_TOOLS}`)
  if (!deps.exists(posixPath.join(sdk, 'platforms', ANDROID_AVD_IMAGE_API, 'android.jar'))) missing.push(`platforms;${ANDROID_AVD_IMAGE_API}`)
  if (!isSystemImageInstalled(deps, sdk, image)) missing.push(image)
  return missing
}

/**
 * A system image counts as installed only when `system.img` itself is there — the large download can
 * drop partway and leave the package directory behind (the very failure the retry loop exists for).
 */
function isSystemImageInstalled(deps: LinuxSetupDeps, sdk: string, image: string): boolean {
  return deps.exists(posixPath.join(sdk, ...image.split(';'), 'system.img'))
}

/** sdkmanager/avdmanager need the JDK and the SDK root; PATH gets the JDK first so `java` resolves. */
export function sdkToolEnvLinux(deps: LinuxSetupDeps, sdk: string, jdk: JdkFound | null): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...deps.env, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk }
  if (jdk?.javaHome) {
    env['JAVA_HOME'] = jdk.javaHome
    env['PATH'] = `${posixPath.join(jdk.javaHome, 'bin')}:${env['PATH'] ?? ''}`
  } else if (jdk) {
    // The accepted JDK came from `java` on PATH (17+). sdkmanager/avdmanager prefer JAVA_HOME when
    // set, so an inherited JAVA_HOME pointing at an older JDK would run the SDK tools on the wrong
    // Java and fail their version check. Drop it so they use the PATH `java` already vetted.
    delete env['JAVA_HOME']
  }
  return env
}

/** Shown before any JDK prompt on an arm64 host without an emulator: Google ships no Linux arm64 emulator package.
 *  It names only what the docs cover (an x64 host, or an emulator already in the SDK): a physical device over adb
 *  is not a documented path on Linux. */
function arm64EmulatorUnavailableResult(sdk: string): SetupStepResult {
  return {
    label: 'Android SDK',
    ok: false,
    detail:
      "Google's Android SDK repository does not ship an emulator package for Linux arm64 (only linux_x64, macOS, and Windows), so `tapflow setup android` cannot install the emulator on this architecture. " +
      `Use an x64 Linux host. On arm64, setup continues only when an emulator is already installed at ${emulatorOf(sdk)}.`,
  }
}

export async function checkAndFixAndroidSdkLinux(
  deps: LinuxSetupDeps,
  jdk: JdkFound | null,
): Promise<{ result: SetupStepResult; sdk: string; ok: boolean }> {
  const sdk = linuxSdkDir(deps)
  // Not ready unless avdmanager is there too; then cmdline-tools is offered again, which replaces only
  // `<sdk>/cmdline-tools/latest`.
  let sdkmanager = cmdlineToolsReady(deps, sdk) ? sdkmanagerOf(sdk) : null
  const missing = missingSdkPackagesLinux(deps, sdk)
  if (sdkmanager && missing.length === 0) {
    const reg = await applyLinuxShellEnv(deps, sdk)
    const detail = shellEnvDetailFor(deps, reg, sdk)
    return {
      result: {
        label: `Android SDK ready: ${sdk}`,
        ok: true,
        state: reg?.added ? 'repaired' : 'found',
        // Spread keeps `detail` absent when there is no hint (exactOptionalPropertyTypes-friendly).
        ...(detail ? { detail } : {}),
      },
      sdk,
      ok: true,
    }
  }
  if (deps.arch === 'arm64' && missing.includes('emulator')) {
    return { result: arm64EmulatorUnavailableResult(sdk), sdk, ok: false }
  }
  if (!jdk) {
    return { result: { label: 'Android SDK', ok: false, detail: 'Install a JDK first (Android SDK tools need Java).' }, sdk, ok: false }
  }
  const todo = [...(sdkmanager ? [] : ['cmdline-tools']), ...missing]
  if (!deps.interactive()) {
    return { result: { label: 'Android SDK', ok: false, warn: true, detail: `Missing: ${todo.join(', ')} (skipped in non-interactive mode).` }, sdk, ok: false }
  }
  if (!(await deps.confirm(`Install into ${sdk}: ${todo.join(', ')}? (downloads from dl.google.com)`))) {
    return { result: { label: 'Android SDK', ok: false, warn: true, detail: `Skipped. Missing: ${todo.join(', ')}` }, sdk, ok: false }
  }
  deps.mkdirp(sdk)
  if (!sdkmanager) {
    try {
      sdkmanager = await installCmdlineTools(deps, sdk)
    } catch (e) {
      return { result: { label: 'Android SDK', ok: false, detail: `Could not install the command-line tools: ${(e as Error).message}` }, sdk, ok: false }
    }
    if (!sdkmanager) {
      return { result: { label: 'Android SDK', ok: false, detail: 'Could not unpack the Android command-line tools (unzip is needed to extract them).' }, sdk, ok: false }
    }
  }
  const env = sdkToolEnvLinux(deps, sdk, jdk)
  const root = `--sdk_root=${sdk}`
  deps.run(sdkmanager, [root, '--licenses'], { env, input: LICENSE_INPUT, inherit: true })
  // sdkmanager downloads are large and a dropped connection fails the whole run. Retry only
  // packages still missing, up to SDKMANAGER_INSTALL_ATTEMPTS times.
  let leftover = missing
  for (let attempt = 1; leftover.length > 0 && attempt <= SDKMANAGER_INSTALL_ATTEMPTS; attempt++) {
    const inst = deps.run(sdkmanager, [root, ...leftover], { env, input: LICENSE_INPUT, inherit: true })
    leftover = missingSdkPackagesLinux(deps, sdk)
    if (leftover.length === 0) break
    if (attempt < SDKMANAGER_INSTALL_ATTEMPTS) {
      deps.log(`sdkmanager failed installing ${leftover.join(', ')} (attempt ${attempt}/${SDKMANAGER_INSTALL_ATTEMPTS}, exit ${inst.status}); retrying`)
      continue
    }
    const detail = inst.status !== 0
      ? `sdkmanager failed installing: ${leftover.join(', ')}`
      : `Still missing after install: ${leftover.join(', ')}`
    return { result: { label: 'Android SDK', ok: false, detail }, sdk, ok: false }
  }
  const reg = await applyLinuxShellEnv(deps, sdk)
  const envNote = shellEnvNoteFor(reg, sdk)
  return {
    result: {
      label: 'Android SDK installed',
      ok: true,
      state: 'created',
      detail: `SDK at ${sdk}.${envNote}`,
    },
    sdk,
    ok: true,
  }
}

// ── user environment ───────────────────────────────────────────────────────

function linuxShellRcFile(deps: LinuxSetupDeps): string | null {
  const shell = deps.env['SHELL'] ?? ''
  return shell.includes('zsh')
    ? posixPath.join(deps.home, '.zshrc')
    : shell.includes('bash')
      ? posixPath.join(deps.home, '.bashrc')
      : null
}

/** POSIX single-quote a value so `$`, backticks and whitespace are inert in bash and zsh. */
export function shellQuoteSingle(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/** The two export lines the rc block (or a hand-edited startup file) needs. */
function linuxShellEnvLines(sdk: string): string {
  return `export ANDROID_HOME=${shellQuoteSingle(sdk)}\n` +
    `export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"`
}

function linuxShellEnvBlock(sdk: string): string {
  return `${ANDROID_ENV_MARKER_START}\n${linuxShellEnvLines(sdk)}\n${ANDROID_ENV_MARKER_END}\n`
}

/** What to tell the person when their shell's rc is not one tapflow manages (only .bashrc and .zshrc are). */
function manualShellEnvDetail(sdk: string): string {
  return `No supported shell rc file found (only ~/.bashrc and ~/.zshrc are managed) — add these bash/zsh lines to your shell's startup file (translate them if your shell uses different syntax, e.g. csh or fish):\n${linuxShellEnvLines(sdk)}`
}

/** The warning for an rc whose tapflow block has a start marker but no end: rewriting it would drop the user's lines. */
function incompleteBlockDetail(file: string): string {
  return `${file} has ${ANDROID_ENV_MARKER_START} without its closing ${ANDROID_ENV_MARKER_END} — add the end marker or remove both marker lines by hand, then re-run tapflow setup android. The file was left unchanged.`
}

/** Return the existing managed marker block text, or null when absent or incomplete. */
function linuxShellEnvBlockIn(existing: string): string | null {
  const start = existing.indexOf(ANDROID_ENV_MARKER_START)
  if (start === -1) return null
  const endMarker = existing.indexOf(ANDROID_ENV_MARKER_END, start)
  if (endMarker === -1) return null
  const nl = existing.indexOf('\n', endMarker)
  const end = nl === -1 ? existing.length : nl + 1
  return existing.slice(start, end)
}

/** Insert the marker block, or replace the existing block when it names a different SDK path.
 *  Returns null when the start marker is there without its end: no safe span to replace, so the rc is left alone. */
function withLinuxShellEnvBlock(existing: string, sdk: string): string | null {
  const block = linuxShellEnvBlock(sdk)
  const start = existing.indexOf(ANDROID_ENV_MARKER_START)
  if (start === -1) {
    const sep = existing.length === 0 ? '' : existing.endsWith('\n') ? '\n' : '\n\n'
    return `${existing}${sep}${block}`
  }
  const endMarker = existing.indexOf(ANDROID_ENV_MARKER_END, start)
  if (endMarker === -1) return null
  const nl = existing.indexOf('\n', endMarker)
  const end = nl === -1 ? existing.length : nl + 1
  return `${existing.slice(0, start)}${block}${existing.slice(end)}`
}

export interface LinuxShellEnvOutcome {
  added: boolean
  file: string
  skipped: boolean
  /** Set when the rc was left untouched: its marker block is incomplete and needs fixing by hand. */
  error?: string
}

/** What the SDK result tells the person about the rc: added, left alone, or the lines to add by hand. */
function shellEnvDetailFor(deps: LinuxSetupDeps, reg: LinuxShellEnvOutcome | null, sdk: string): string | undefined {
  if (!reg) return manualShellEnvDetail(sdk)
  if (reg.added) return newShellHint(reg.file)
  if (reg.error) return reg.error
  if (reg.skipped) return `ANDROID_HOME/PATH is not configured in ${reg.file} — add it, or re-run tapflow setup android in a terminal.`
  // The block is already correct; only a live shell that predates it needs the refresh hint.
  return deps.which('adb') === null ? newShellHint(reg.file) : undefined
}

/** The same, as a note appended to the installed-SDK result. */
function shellEnvNoteFor(reg: LinuxShellEnvOutcome | null, sdk: string): string {
  if (!reg) return ` ${manualShellEnvDetail(sdk)}`
  if (reg.added) return ` ${newShellHint(reg.file)}`
  if (reg.error) return ` ${reg.error}`
  if (reg.skipped) return ` ANDROID_HOME/PATH was not added to ${reg.file}.`
  return ''
}

/** Asks before editing the rc file, and leaves it alone in non-interactive runs. */
export async function applyLinuxShellEnv(deps: LinuxSetupDeps, sdk: string): Promise<LinuxShellEnvOutcome | null> {
  const file = linuxShellRcFile(deps)
  if (!file) return null
  const existing = deps.readText(file)
  const next = withLinuxShellEnvBlock(existing, sdk)
  if (next === null) return { added: false, file, skipped: true, error: incompleteBlockDetail(file) }
  if (next === existing) return { added: false, file, skipped: false }
  if (!deps.interactive()) return { added: false, file, skipped: true }
  const beforeBlock = linuxShellEnvBlockIn(existing)
  const question = existing.includes(ANDROID_ENV_MARKER_START)
    ? `Update ANDROID_HOME in ${file} to ${sdk}?`
    : `Add ANDROID_HOME and PATH to ${file}?`
  if (!(await deps.confirm(question))) return { added: false, file, skipped: true }
  // Re-read after the prompt: the rc may have been edited while the question was open.
  const current = deps.readText(file)
  const updated = withLinuxShellEnvBlock(current, sdk)
  if (updated === null) return { added: false, file, skipped: true, error: incompleteBlockDetail(file) }
  if (updated === current) return { added: false, file, skipped: false }
  if (linuxShellEnvBlockIn(current) !== beforeBlock) {
    return {
      added: false,
      file,
      skipped: true,
      error: `${file} changed its tapflow Android SDK block while waiting for confirmation — the file was left unchanged. Re-run tapflow setup android to apply the update.`,
    }
  }
  deps.write(file, updated)
  return { added: true, file, skipped: false }
}

// ── AVDs ───────────────────────────────────────────────────────────────────

/**
 * The AVD names `emulator -list-avds` reports, or `null` when that listing failed. A failed listing is
 * "unknown", never "no AVDs": read as empty, the AVD step would offer to create the whole set over AVDs that exist.
 */
export function listAvdsLinux(deps: LinuxSetupDeps, sdk: string): string[] | null {
  const emulator = emulatorOf(sdk)
  if (!deps.exists(emulator)) return []
  const r = deps.run(emulator, ['-list-avds'], { env: sdkToolEnvLinux(deps, sdk, null) })
  if (r.status !== 0) return null
  return r.stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('INFO') && !l.startsWith('WARNING'))
}

export async function checkAndFixAvdLinux(
  deps: LinuxSetupDeps,
  sdk: string,
  sdkOk: boolean,
  jdk: JdkFound | null,
): Promise<SetupStepResult> {
  if (!sdkOk) return { label: 'AVD', ok: false, detail: 'Set up the Android SDK first.' }
  const avds = listAvdsLinux(deps, sdk)
  // Before any prompt: with the listing unknown, nothing here can tell which AVDs exist.
  if (avds === null) {
    return { label: 'AVD', ok: false, detail: '`emulator -list-avds` failed, so the existing AVDs are unknown and none were created. Run it to see why, then re-run tapflow setup android.' }
  }
  const ready: SetupStepResult = { label: `AVD ready: ${avds.length} device(s)`, ok: true, state: 'found' }
  // AVDs of the person's own, with no tapflow-* set started, are enough. A tapflow-* set an earlier
  // run left incomplete is offered to be finished: only the names still missing are made, so the
  // AVDs that exist are never overwritten. The AVDs already there make the step pass either way.
  const missingOurs = ANDROID_AVD_SPECS.filter((s) => !avds.includes(s.name))
  const finishing = avds.length > 0
  if (finishing && (missingOurs.length === 0 || missingOurs.length === ANDROID_AVD_SPECS.length)) return ready
  const todo = finishing ? missingOurs : ANDROID_AVD_SPECS
  const stop = (fail: SetupStepResult): SetupStepResult => (finishing ? { ...ready, detail: fail.detail } : fail)
  const situation = finishing ? `Not created yet: ${todo.map((s) => s.name).join(', ')}.` : 'No AVD found.'
  const manualHint = 'Create an AVD with avdmanager (see Android docs).'
  // avdmanager is a Java tool: without a JDK it fails, and the result would blame the AVDs.
  if (!jdk) return stop({ label: 'AVD', ok: false, detail: `${situation} Install a JDK 17+ first (avdmanager needs Java), then re-run tapflow setup android.` })
  if (!deps.interactive()) return stop({ label: 'AVD', ok: false, warn: true, detail: `${situation} ${manualHint}` })
  const avdmanager = avdmanagerOf(sdk)
  if (!deps.exists(avdmanager)) return stop({ label: 'AVD', ok: false, warn: true, detail: 'Android cmdline-tools not found in the SDK.' })
  const env = sdkToolEnvLinux(deps, sdk, jdk)
  // Read before asking: a spec whose device ids this avdmanager does not offer cannot be made on any run.
  const available = parseDeviceIds(deps.run(avdmanager, ['list', 'device'], { env }).stdout)
  const creatable: { spec: (typeof ANDROID_AVD_SPECS)[number]; device: string }[] = []
  const unavailable: (typeof ANDROID_AVD_SPECS)[number][] = []
  for (const spec of todo) {
    const device = spec.deviceCandidates.find((d) => available.includes(d))
    if (device) creatable.push({ spec, device })
    else unavailable.push(spec)
  }
  const unavailableNote = unavailable.length > 0
    ? ` This avdmanager offers no device for ${unavailable.map((s) => `${s.name} (${s.deviceCandidates.join(', ')})`).join('; ')}, so ${unavailable.length === 1 ? 'it cannot' : 'they cannot'} be created here.`
    : ''
  if (creatable.length === 0) return stop({ label: 'AVD', ok: false, warn: true, detail: `${situation}${unavailableNote} ${manualHint}` })
  const names = creatable.map((c) => c.spec.name).join(', ')
  const question = finishing
    ? `An earlier run did not create every tapflow AVD. Create ${names} now?`
    : 'No Android Virtual Device found. Create a set of AVDs now?'
  if (!(await deps.confirm(question))) {
    return stop({ label: 'AVD', ok: false, warn: true, detail: `Skipped. ${situation} ${manualHint}` })
  }
  const image = linuxSystemImage(deps.arch)
  const created: string[] = []
  const failed: string[] = []
  for (const { spec, device } of creatable) {
    // No `--force`: it would overwrite an AVD of the same name that appeared while the prompt was open.
    const r = deps.run(avdmanager, ['create', 'avd', '-n', spec.name, '-k', image, '-d', device], { env, input: 'no\n', inherit: true })
    if (r.status === 0) created.push(spec.name)
    else failed.push(spec.name)
  }
  const relisted = listAvdsLinux(deps, sdk)
  // A listing that fails now says nothing about what avdmanager made: report the creates as unchecked, not failed.
  if (relisted === null) {
    return {
      label: 'AVD',
      ok: false,
      warn: true,
      detail: `${created.length > 0 ? `Created: ${created.join(', ')}, but ` : ''}\`emulator -list-avds\` then failed, so the AVDs could not be checked.${failed.length > 0 ? ` Could not create: ${failed.join(', ')}.` : ''} Re-run tapflow setup android once it works.`,
    }
  }
  const listed = relisted
  // What was agreed to and did not happen fails the step; a re-run offers exactly these names again.
  const notReady = [...failed, ...created.filter((n) => !listed.includes(n))]
  if (notReady.length > 0) {
    const made = created.filter((n) => listed.includes(n))
    return {
      label: 'AVD',
      ok: false,
      warn: true,
      detail: `Could not create: ${notReady.join(', ')}.${made.length > 0 ? ` Created: ${made.join(', ')}.` : ''} Re-run tapflow setup android to try ${notReady.length === 1 ? 'it' : 'them'} again; if avdmanager says one already exists, remove it first with \`avdmanager delete avd -n <name>\`.${unavailableNote}`,
    }
  }
  return { label: `AVDs created: ${created.join(', ')}`, ok: true, state: 'created', ...(unavailableNote ? { detail: unavailableNote.trim() } : {}) }
}

// ── hardware acceleration ──────────────────────────────────────────────────

export const KVM_GUIDANCE =
  'The Android Emulator needs KVM for hardware acceleration. Check that virtualization (VT-x or AMD-V) is on in ' +
  'the BIOS/UEFI, that the kvm_intel or kvm_amd module is loaded, and that /dev/kvm is readable and writable by ' +
  'your user (add yourself to the kvm group with `sudo usermod -aG kvm $USER`, then log out and back in). ' +
  'tapflow does not change these itself.'

/** `emulator -accel-check`: exit 0 means KVM is usable. Reported, never fixed — that needs BIOS or group changes. */
export function checkAccelLinux(deps: LinuxSetupDeps, sdk: string): SetupStepResult {
  const emulator = emulatorOf(sdk)
  if (!deps.exists(emulator)) return { label: 'Hardware acceleration', ok: false, detail: 'Android emulator not installed.' }
  const r = deps.run(emulator, ['-accel-check'], { env: sdkToolEnvLinux(deps, sdk, null) })
  const text = `${r.stdout}\n${r.stderr}`
  const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => /KVM|HAXM|GVM|hypervisor/i.test(l))
  if (r.status === 0) return { label: `Hardware acceleration${line ? `: ${line}` : ''}`, ok: true, state: 'found' }
  return { label: 'Hardware acceleration', ok: false, warn: true, detail: `${line ? `${line}. ` : ''}${KVM_GUIDANCE}` }
}

// ── atomic file replacement ────────────────────────────────────────────────

/** Follow a symlinked rc to its target so the link itself is preserved; a new path is used as-is. */
function resolveWriteTarget(file: string): string {
  try {
    return realpathSync(file)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
  let link = false
  try {
    link = lstatSync(file).isSymbolicLink()
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
  if (link) throw new Error(`refusing to replace the dangling symlink ${file}`)
  return file
}

/** Replace `file` with `text` atomically: a temp file beside the resolved target (same filesystem)
 *  renamed over it, so a crash mid-write cannot leave the user's rc truncated. A symlink is followed
 *  to its target, so the link itself stays in place, and an existing target keeps its mode. */
export function writeFileAtomic(file: string, text: string): void {
  const target = resolveWriteTarget(file)
  const tmp = posixPath.join(posixPath.dirname(target), `.${posixPath.basename(target)}.tapflow-${process.pid}`)
  let mode: number | null = null
  try {
    mode = statSync(target).mode & 0o777
  } catch {
    // A file that does not exist yet gets the process umask's mode.
  }
  try {
    writeFileSync(tmp, text, mode === null ? undefined : { mode })
    renameSync(tmp, target)
  } catch (e) {
    try {
      rmSync(tmp, { force: true })
    } catch {
      // Nothing to clean up.
    }
    throw e
  }
}

// ── entry point ────────────────────────────────────────────────────────────

export async function runSetupAndroidLinux(deps: LinuxSetupDeps = realLinuxDeps()): Promise<SetupStepResult[]> {
  const results: SetupStepResult[] = []
  // Stop before the JDK prompt on an arm64 host that would need the emulator package Google does not ship.
  if (deps.arch === 'arm64' && !deps.exists(emulatorOf(linuxSdkDir(deps)))) {
    return [arm64EmulatorUnavailableResult(linuxSdkDir(deps))]
  }
  const { result: jdkResult, jdk } = await checkAndFixJdkLinux(deps)
  results.push(jdkResult)
  const sdkStep = await checkAndFixAndroidSdkLinux(deps, jdk)
  results.push(sdkStep.result)
  results.push(await checkAndFixAvdLinux(deps, sdkStep.sdk, sdkStep.ok, jdk))
  if (sdkStep.ok) results.push(checkAccelLinux(deps, sdkStep.sdk))
  return results
}

export function realLinuxDeps(): LinuxSetupDeps {
  return {
    env: process.env,
    arch: process.arch,
    home: homedir(),
    toolsHome: () => posixPath.join(homedir(), '.tapflow'),
    exists: existsSync,
    readdir: (p) => readdirSync(p),
    mkdirp: (p) => { mkdirSync(p, { recursive: true }) },
    rename: renameSync,
    remove: (p) => { rmSync(p, { recursive: true, force: true }) },
    tempDir: () => mkdtempSync(posixPath.join(tmpdir(), 'tapflow-setup-')),
    run: (file, args, opts = {}) => {
      const r = spawnSync(file, args, {
        env: opts.env ?? process.env,
        input: opts.input,
        encoding: 'utf8',
        stdio: opts.inherit ? [opts.input === undefined ? 'inherit' : 'pipe', 'inherit', 'inherit'] : 'pipe',
        maxBuffer: 64 * 1024 * 1024,
      })
      return { status: r.error ? null : r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
    },
    which: (name) => findOnPath(name),
    fetchText: async (url) => {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`GET ${url} → HTTP ${res.status}`)
      return res.text()
    },
    download: async (url, dest) => {
      const res = await fetch(url)
      if (!res.ok || !res.body) throw new Error(`GET ${url} → HTTP ${res.status}`)
      await pipeline(Readable.fromWeb(res.body as WebReadableStream<Uint8Array>), createWriteStream(dest))
    },
    fileHash: (file, algorithm) => new Promise((resolve, reject) => {
      const h = createHash(algorithm)
      createReadStream(file).on('error', reject).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex')))
    }),
    // Interactive only, as packages/cli/AGENTS.md requires: no terminal, no installs.
    interactive: () => isInteractive(),
    confirm: async (message) => {
      const answer = await confirm({ message })
      return !isCancel(answer) && answer === true
    },
    log: (line) => console.log(line),
    readText: (file) => (existsSync(file) ? readFileSync(file, 'utf8') : ''),
    // Atomic, so a crash mid-write cannot truncate the user's rc.
    write: writeFileAtomic,
  }
}
