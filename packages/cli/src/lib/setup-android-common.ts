// Pieces `tapflow setup android` shares between hosts: the steps that touch the machine are injected
// (AndroidSetupDeps), while the package names, JDK floor and the parsers for Google's and
// Adoptium's answers are the same everywhere.

export interface RunResult {
  status: number | null
  stdout: string
  stderr: string
}

export interface RunOptions {
  env?: NodeJS.ProcessEnv
  input?: string
  /** Stream the tool's output to the terminal (installs); otherwise capture it. */
  inherit?: boolean
}

/** Everything that touches the machine, so the flow can be tested on any host. */
export interface AndroidSetupDeps {
  env: NodeJS.ProcessEnv
  arch: string
  home: string
  /** The per-machine home for downloaded tools: `~/.tapflow`, as the tunnel binaries' cache. */
  toolsHome: () => string
  exists: (p: string) => boolean
  readdir: (p: string) => string[]
  mkdirp: (p: string) => void
  rename: (from: string, to: string) => void
  remove: (p: string) => void
  tempDir: () => string
  run: (file: string, args: string[], opts?: RunOptions) => RunResult
  which: (name: string) => string | null
  fetchText: (url: string) => Promise<string>
  download: (url: string, dest: string) => Promise<void>
  fileHash: (file: string, algorithm: 'sha1' | 'sha256') => Promise<string>
  interactive: () => boolean
  confirm: (message: string) => Promise<boolean>
  log: (line: string) => void
}

export interface JdkFound {
  javaHome: string | null
  javaExe: string
  major: number
}

export interface AdoptiumPackage {
  link: string
  checksum: string
  name: string
}

export interface RepoArchive {
  url: string
  sha1: string
  size: number
  revision: string
}

/** The JDK floor for the Android SDK command-line tools (class-file 61). */
export const ANDROID_JDK_MIN_MAJOR = 17
/** The LTS tapped when tapflow installs a JDK itself. */
export const ANDROID_JDK_MAJOR = 21

export const ANDROID_REPOSITORY_XML = 'https://dl.google.com/android/repository/repository2-3.xml'
const ANDROID_REPOSITORY_BASE = 'https://dl.google.com/android/repository/'

/** Same packages as the macOS path (setup.ts), plus the platform the system image targets. */
export const ANDROID_AVD_IMAGE_API = 'android-35'
export const ANDROID_BUILD_TOOLS = '35.0.0'

/** The macOS path's AVD set, reused so a team sees the same device names on every host. */
export const ANDROID_AVD_SPECS: { name: string; deviceCandidates: string[] }[] = [
  { name: 'tapflow-compact', deviceCandidates: ['pixel_5', 'pixel_4a', 'pixel_4'] },
  { name: 'tapflow-phone', deviceCandidates: ['pixel_7', 'pixel_6', 'pixel'] },
  { name: 'tapflow-large', deviceCandidates: ['pixel_7_pro', 'pixel_6_pro', 'pixel_4_xl'] },
  { name: 'tapflow-tablet', deviceCandidates: ['pixel_tablet', 'pixel_c', 'Nexus 10'] },
]

/** A dropped sdkmanager download (common on a large system image) is retried this many times. */
export const SDKMANAGER_INSTALL_ATTEMPTS = 3

export const LICENSE_INPUT = 'y\n'.repeat(50)

export const ANDROID_ENV_MARKER_START = '# >>> tapflow android sdk >>>'
export const ANDROID_ENV_MARKER_END = '# <<< tapflow android sdk <<<'

/** How to pick up an rc-file change in the current terminal, or open a new one. */
export function newShellHint(file: string): string {
  const shell = file.endsWith('.zshrc') ? 'zsh' : file.endsWith('.bashrc') ? 'bash' : '$SHELL'
  return `ANDROID_HOME/PATH is configured in ${file} — open a new terminal (or run: exec ${shell}) to use them.`
}

export function androidSystemImage(arch: string): string {
  return `system-images;${ANDROID_AVD_IMAGE_API};google_apis;${arch === 'arm64' ? 'arm64-v8a' : 'x86_64'}`
}

/** The major version `java -version` reports (`"17.0.18"` → 17, `"1.8.0_402"` → 8), or null. */
export function parseJavaMajor(versionOutput: string): number | null {
  const m = versionOutput.match(/version "(\d+)(?:\.(\d+))?/)
  if (!m) return null
  const first = Number(m[1])
  return first === 1 && m[2] ? Number(m[2]) : first
}

export function adoptiumApiUrl(arch: string, os: 'windows' | 'linux' = 'windows'): string {
  const a = arch === 'arm64' ? 'aarch64' : 'x64'
  return `https://api.adoptium.net/v3/assets/latest/${ANDROID_JDK_MAJOR}/hotspot?architecture=${a}&image_type=jdk&os=${os}&vendor=eclipse`
}

/** The package with the given archive suffix in an Adoptium `assets/latest` answer. */
export function parseAdoptiumAssets(json: string, suffix = '.zip'): AdoptiumPackage | null {
  let data: unknown
  try { data = JSON.parse(json) } catch { return null }
  if (!Array.isArray(data)) return null
  for (const asset of data as { binary?: { package?: Partial<AdoptiumPackage> } }[]) {
    const p = asset.binary?.package
    if (p?.link && p.checksum && p.name?.endsWith(suffix)) return { link: p.link, checksum: p.checksum, name: p.name }
  }
  return null
}

/** The `cmdline-tools;latest` archive for `hostOs` in Google's repository2 manifest. */
export function parseCmdlineToolsArchive(xml: string, hostOs = 'windows'): RepoArchive | null {
  const start = xml.indexOf('<remotePackage path="cmdline-tools;latest"')
  if (start < 0) return null
  const end = xml.indexOf('</remotePackage>', start)
  const pkg = xml.slice(start, end < 0 ? undefined : end)
  const major = pkg.match(/<major>(\d+)<\/major>/)?.[1]
  const minor = pkg.match(/<minor>(\d+)<\/minor>/)?.[1]
  const hostOsTag = new RegExp(`<host-os>${hostOs}</host-os>`)
  for (const a of pkg.split('<archive>').slice(1)) {
    if (!hostOsTag.test(a)) continue
    const url = a.match(/<url>([^<]+)<\/url>/)?.[1]
    const sha1 = a.match(/<checksum type="sha1">([0-9a-f]{40})<\/checksum>/)?.[1]
    const size = a.match(/<size>(\d+)<\/size>/)?.[1]
    if (url && sha1) {
      return {
        url: /^https?:/.test(url) ? url : ANDROID_REPOSITORY_BASE + url,
        sha1,
        size: Number(size ?? 0),
        revision: major ? `${major}.${minor ?? 0}` : 'latest',
      }
    }
  }
  return null
}

export function parseDeviceIds(out: string): string[] {
  return [...out.matchAll(/id:\s*\d+\s+or\s+"([^"]+)"/g)].map((m) => m[1]).filter((id): id is string => Boolean(id))
}
