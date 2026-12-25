import { describe, it, expect, vi } from 'vitest'
import { posix as p } from 'node:path'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'

let failNextTempWrite: ((file: string) => void) | null = null
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    writeFileSync: ((file: Parameters<typeof actual.writeFileSync>[0], data: Parameters<typeof actual.writeFileSync>[1], options?: Parameters<typeof actual.writeFileSync>[2]) => {
      if (failNextTempWrite && typeof file === 'string' && file.includes('.tapflow-')) {
        const hook = failNextTempWrite
        failNextTempWrite = null
        actual.writeFileSync(file, 'partial', options)
        hook(file)
      }
      return actual.writeFileSync(file, data, options)
    }) as typeof actual.writeFileSync,
  }
})
import {
  KVM_GUIDANCE,
  applyLinuxShellEnv, checkAccelLinux, checkAndFixAndroidSdkLinux, checkAndFixAvdLinux, checkAndFixJdkLinux,
  findUsableJdkLinux, linuxSdkDir, linuxSystemImage, missingSdkPackagesLinux, realLinuxDeps,
  runSetupAndroidLinux, sdkToolEnvLinux, shellQuoteSingle, writeFileAtomic,
  type LinuxSetupDeps,
} from '../../lib/setup-android-linux.js'
import {
  ANDROID_ENV_MARKER_END, ANDROID_ENV_MARKER_START, SDKMANAGER_INSTALL_ATTEMPTS, adoptiumApiUrl, newShellHint, parseAdoptiumAssets,
  parseCmdlineToolsArchive, parseJavaMajor,
  type JdkFound, type RunOptions, type RunResult,
} from '../../lib/setup-android-common.js'

const HOME = '/home/isaac'
const SDK = `${HOME}/Android/Sdk`
const JAVA17 = '/usr/lib/jvm/jdk-17/bin/java'
const SDKMANAGER = p.join(SDK, 'cmdline-tools', 'latest', 'bin', 'sdkmanager')
const AVDMANAGER = p.join(SDK, 'cmdline-tools', 'latest', 'bin', 'avdmanager')
const EMULATOR = p.join(SDK, 'emulator', 'emulator')
const IMAGE_DIR = p.join(SDK, 'system-images', 'android-35', 'google_apis', 'x86_64')
const BASHRC = `${HOME}/.bashrc`
const CLT_SHA1 = 'e025545c62a8e64c7559119566a569fb1dec5f60'
const JDK_TAR = 'OpenJDK21U-jdk_x64_linux_hotspot_21.0.13.1_2.tar.gz'

const REPO_XML = `<sdk:sdk-repository>
  <remotePackage path="cmdline-tools;latest">
    <revision><major>23</major><minor>0</minor></revision>
    <archives>
      <archive><complete><size>181052239</size><checksum type="sha1">${CLT_SHA1}</checksum>
        <url>commandlinetools-linux-16111833_latest.zip</url></complete><host-os>linux</host-os></archive>
      <archive><complete><size>154957218</size><checksum type="sha1">${'f'.repeat(40)}</checksum>
        <url>commandlinetools-win-16111833_latest.zip</url></complete><host-os>windows</host-os></archive>
    </archives>
  </remotePackage>
</sdk:sdk-repository>`

const DEVICE_LIST = `id: 0 or "pixel"\n    Name: Pixel\n---------\nid: 1 or "pixel_5"\n---------\nid: 2 or "pixel_7"\n---------\nid: 3 or "pixel_7_pro"\n---------\nid: 4 or "pixel_tablet"\n`

interface Call { file: string; args: string[]; opts: RunOptions }

/** An in-memory Linux machine. `files` are paths that exist; `run` answers per command. */
function fakePc(opts: {
  files?: string[]
  env?: NodeJS.ProcessEnv
  interactive?: boolean
  answers?: boolean[]
  hashes?: Record<string, string>
  which?: (name: string) => string | null
  respond?: (c: Call, pc: { files: Set<string>; avds: string[]; contents: Map<string, string> }) => RunResult | undefined
} = {}) {
  const files = new Set(opts.files ?? [])
  const contents = new Map<string, string>()
  const avds: string[] = []
  const calls: Call[] = []
  const downloads: string[] = []
  const prompts: string[] = []
  const answers = [...(opts.answers ?? [])]
  const env: NodeJS.ProcessEnv = { SHELL: '/bin/bash', HOME, PATH: '/usr/bin:/bin', ...opts.env }
  const ok = (stdout = '', stderr = ''): RunResult => ({ status: 0, stdout, stderr })
  const under = (f: string, dir: string) => f === dir || f.startsWith(`${dir}/`)
  const deps: LinuxSetupDeps = {
    env,
    arch: 'x64',
    home: HOME,
    toolsHome: () => p.join(HOME, '.tapflow'),
    exists: (f) => files.has(f) || [...files].some((x) => x.startsWith(`${f}/`)),
    readdir: (dir) => [...new Set([...files].filter((x) => x.startsWith(`${dir}/`)).map((x) => x.slice(dir.length + 1).split('/')[0]!))],
    mkdirp: () => {},
    rename: (from, to) => {
      for (const f of [...files]) {
        if (under(f, from)) {
          files.delete(f)
          files.add(to + f.slice(from.length))
        }
      }
    },
    remove: (dir) => { for (const f of [...files]) if (under(f, dir)) files.delete(f) },
    tempDir: () => '/tmp/tf',
    run: (file, args, o = {}) => {
      const call = { file, args, opts: o }
      calls.push(call)
      const custom = opts.respond?.(call, { files, avds, contents })
      if (custom) return custom
      const line = args.join(' ')
      if (file.endsWith('/java') && args[0] === '-version') return ok('', 'openjdk version "17.0.18" 2026-01-20\n')
      if (file === 'tar') {
        const dest = args[args.indexOf('-C') + 1]!
        files.add(p.join(dest, 'jdk-21.0.13', 'bin', 'java'))
        return ok()
      }
      if (file === 'unzip') {
        const dest = args[args.indexOf('-d') + 1]!
        files.add(p.join(dest, 'cmdline-tools', 'bin', 'sdkmanager'))
        files.add(p.join(dest, 'cmdline-tools', 'bin', 'avdmanager'))
        return ok()
      }
      if (file === SDKMANAGER || file.endsWith('/sdkmanager')) {
        if (!args.includes('--licenses')) {
          if (args.includes('platform-tools')) files.add(p.join(SDK, 'platform-tools', 'adb'))
          if (args.includes('emulator')) files.add(EMULATOR)
          if (args.includes('build-tools;35.0.0')) files.add(p.join(SDK, 'build-tools', '35.0.0', 'aapt'))
          if (args.includes('platforms;android-35')) files.add(p.join(SDK, 'platforms', 'android-35', 'android.jar'))
          if (line.includes('system-images;android-35;google_apis;x86_64')) files.add(p.join(IMAGE_DIR, 'system.img'))
          if (line.includes('system-images;android-35;google_apis;arm64-v8a')) files.add(p.join(SDK, 'system-images', 'android-35', 'google_apis', 'arm64-v8a', 'system.img'))
        }
        return ok()
      }
      if (file === AVDMANAGER || file.endsWith('/avdmanager')) {
        if (args.includes('device')) return ok(DEVICE_LIST)
        const n = args[args.indexOf('-n') + 1]
        if (args.includes('create') && n) avds.push(n)
        return ok()
      }
      if (file === EMULATOR || file.endsWith('/emulator')) {
        if (args[0] === '-list-avds') return ok(avds.map((a) => `${a}\n`).join(''))
        if (args[0] === '-accel-check') return ok('accel:\n0\nKVM (version 12) is installed and usable.\naccel\n')
      }
      return ok()
    },
    which: (name) => opts.which?.(name) ?? (name === 'java' && files.has(JAVA17) ? JAVA17 : null),
    fetchText: async (url) => {
      if (url.includes('repository2-3.xml')) return REPO_XML
      if (url.includes('api.adoptium.net')) {
        return JSON.stringify([{ binary: { package: { name: JDK_TAR, link: 'https://example.invalid/jdk.tar.gz', checksum: 'abc123' } } }])
      }
      throw new Error(`unexpected fetch ${url}`)
    },
    download: async (url, dest) => { downloads.push(url); files.add(dest) },
    fileHash: async (file) => opts.hashes?.[p.basename(file)] ?? (file.endsWith('cmdline-tools.zip') ? CLT_SHA1 : 'abc123'),
    interactive: () => opts.interactive ?? true,
    confirm: async (m) => { prompts.push(m); return answers.length ? answers.shift()! : true },
    log: () => {},
    readText: (f) => contents.get(f) ?? '',
    write: (f, text) => { contents.set(f, text); files.add(f) },
  }
  return { deps, files, contents, calls, downloads, prompts, avds }
}

/** A Linux box with JDK 17 on PATH and an SDK left by Android Studio: platform-tools, emulator,
 *  build-tools and platforms, but no cmdline-tools, no system image and no AVD. */
const PARTIAL_SDK = [
  JAVA17,
  p.join(SDK, 'platform-tools', 'adb'),
  EMULATOR,
  p.join(SDK, 'build-tools', '35.0.0', 'aapt'),
  p.join(SDK, 'platforms', 'android-35', 'android.jar'),
]

describe('Linux setup android: a partial SDK without Android Studio pieces', () => {
  it('reuses the JDK and SDK, adds cmdline-tools, the system image and the AVD set', async () => {
    const pc = fakePc({ files: PARTIAL_SDK })
    const results = await runSetupAndroidLinux(pc.deps)

    expect(results.map((r) => [r.label.split(':')[0], r.ok])).toEqual([
      ['Java (JDK 17)', true],
      ['Android SDK installed', true],
      ['AVDs created', true],
      ['Hardware acceleration', true],
    ])
    // Downloaded from the manifest's Linux archive, nothing else.
    expect(pc.downloads).toEqual(['https://dl.google.com/android/repository/commandlinetools-linux-16111833_latest.zip'])
    expect(pc.files.has(SDKMANAGER)).toBe(true)
    // Only what was missing is installed, through the SDK's own sdkmanager.
    const installs = pc.calls.filter((c) => c.file === SDKMANAGER && !c.args.includes('--licenses'))
    expect(installs).toHaveLength(1)
    expect(installs[0]!.args).toEqual([`--sdk_root=${SDK}`, 'system-images;android-35;google_apis;x86_64'])
    expect(installs[0]!.opts.env?.['ANDROID_HOME']).toBe(SDK)
    // Licences are accepted with piped answers, not a prompt.
    const lic = pc.calls.find((c) => c.args.includes('--licenses'))
    expect(lic?.opts.input?.startsWith('y\n')).toBe(true)
    // The same four AVDs as macOS, verified with -list-avds.
    expect(pc.avds).toEqual(['tapflow-compact', 'tapflow-phone', 'tapflow-large', 'tapflow-tablet'])
    // Shell rc gets the marker block, and the result says to open a new terminal.
    expect(pc.contents.get(BASHRC)).toContain(ANDROID_ENV_MARKER_START)
    expect(pc.contents.get(BASHRC)).toContain(`export ANDROID_HOME='${SDK}'`)
    expect(results[1]!.detail).toContain('open a new terminal')
  })

  it('does nothing but check when everything is already there', async () => {
    const pc = fakePc({
      files: [...PARTIAL_SDK, SDKMANAGER, AVDMANAGER, p.join(IMAGE_DIR, 'system.img')],
      which: (name) => (name === 'java' ? JAVA17 : name === 'adb' ? p.join(SDK, 'platform-tools', 'adb') : null),
    })
    pc.avds.push('Pixel_8')
    const results = await runSetupAndroidLinux(pc.deps)

    // The rc was empty, so the env block is added (after asking) and the SDK step reports repaired, not found.
    expect(results[1]).toMatchObject({ ok: true, state: 'repaired' })
    expect(pc.prompts).toEqual([`Add ANDROID_HOME and PATH to ${BASHRC}?`])
    expect(results.every((r) => r.ok)).toBe(true)
    expect(pc.downloads).toEqual([])
    expect(pc.calls.some((c) => c.file === SDKMANAGER || c.file === AVDMANAGER)).toBe(false)
  })

  it('asks before downloading, and installs nothing when declined', async () => {
    const pc = fakePc({ files: PARTIAL_SDK, answers: [false] })
    const results = await runSetupAndroidLinux(pc.deps)

    expect(pc.prompts[0]).toContain('cmdline-tools, system-images;android-35;google_apis;x86_64')
    expect(results[1]).toMatchObject({ ok: false, warn: true })
    expect(results[2]).toMatchObject({ label: 'AVD', ok: false })
    expect(pc.downloads).toEqual([])
  })

  it('only reports what is missing when it cannot ask', async () => {
    const pc = fakePc({ files: PARTIAL_SDK, interactive: false })
    const results = await runSetupAndroidLinux(pc.deps)

    expect(results[1]!.detail).toContain('non-interactive')
    expect(pc.downloads).toEqual([])
  })

  it('refuses a cmdline-tools download whose SHA-1 does not match the manifest', async () => {
    const pc = fakePc({ files: PARTIAL_SDK, hashes: { 'cmdline-tools.zip': 'f'.repeat(40) } })
    const results = await runSetupAndroidLinux(pc.deps)

    expect(results[1]).toMatchObject({ ok: false })
    expect(results[1]!.detail).toContain('checksum mismatch')
    expect(pc.files.has(SDKMANAGER)).toBe(false)
  })

  it('installs the whole SDK on a machine with none', async () => {
    const pc = fakePc({ files: [JAVA17] })
    const results = await runSetupAndroidLinux(pc.deps)

    expect(results.every((r) => r.ok)).toBe(true)
    const install = pc.calls.find((c) => c.file === SDKMANAGER && !c.args.includes('--licenses'))!
    expect(install.args).toEqual([
      `--sdk_root=${SDK}`,
      'platform-tools',
      'emulator',
      'build-tools;35.0.0',
      'platforms;android-35',
      'system-images;android-35;google_apis;x86_64',
    ])
  })

  it('retries sdkmanager when a package download drops, then finishes the install', async () => {
    let attempts = 0
    const pc = fakePc({
      files: PARTIAL_SDK,
      respond: (c) => {
        if (c.file === SDKMANAGER && !c.args.includes('--licenses')) {
          attempts += 1
          if (attempts === 1) return { status: 1, stdout: '', stderr: 'Failed to download package archive: closed.' }
        }
        return undefined
      },
    })
    const results = await runSetupAndroidLinux(pc.deps)

    expect(results.every((r) => r.ok)).toBe(true)
    const installs = pc.calls.filter((c) => c.file === SDKMANAGER && !c.args.includes('--licenses'))
    expect(installs).toHaveLength(2)
  })

  it('gives up after the last sdkmanager attempt and reports the leftover packages', async () => {
    const pc = fakePc({
      files: PARTIAL_SDK,
      respond: (c) => (c.file === SDKMANAGER && !c.args.includes('--licenses')
        ? { status: 1, stdout: '', stderr: 'Failed to download package archive: closed.' }
        : undefined),
    })
    const results = await runSetupAndroidLinux(pc.deps)

    expect(results[1]).toMatchObject({ ok: false })
    expect(results[1]!.detail).toContain('sdkmanager failed installing: system-images;android-35;google_apis;x86_64')
    const installs = pc.calls.filter((c) => c.file === SDKMANAGER && !c.args.includes('--licenses'))
    expect(installs).toHaveLength(SDKMANAGER_INSTALL_ATTEMPTS)
  })
})

describe('Linux setup android: the JDK', () => {
  it('downloads and unpacks Temurin into the tapflow folder when no JDK is found', async () => {
    const managed = `${HOME}/.tapflow/tools/jdk`
    const pc = fakePc({
      files: [],
      respond: (c) => {
        if (c.file.endsWith('/java') && c.args[0] === '-version') return { status: 0, stdout: '', stderr: 'openjdk version "21.0.13"\n' }
        return undefined
      },
    })
    const { result } = await checkAndFixJdkLinux(pc.deps)

    expect(result).toMatchObject({ ok: true, state: 'created' })
    expect(pc.downloads[0]).toBe('https://example.invalid/jdk.tar.gz')
    const tarCall = pc.calls.find((c) => c.file === 'tar')!
    expect(tarCall.args).toEqual(['-xzf', `/tmp/tf/${JDK_TAR}`, '-C', managed])
    expect(result.detail).toContain(managed)
  })

  it('rejects a Temurin archive whose SHA-256 does not match', async () => {
    const pc = fakePc({ files: [], hashes: { [JDK_TAR]: 'bad' } })
    const results = await runSetupAndroidLinux({
      ...pc.deps,
      // Only the JDK step runs here; the rest just reports what it cannot do without a JDK.
    })
    expect(results[0]).toMatchObject({ ok: false })
    expect(results[0]!.detail).toContain('checksum mismatch')
    expect(results[1]).toMatchObject({ ok: false, detail: 'Install a JDK first (Android SDK tools need Java).' })
  })

  it('ignores a JDK older than 17', async () => {
    const pc = fakePc({
      files: [JAVA17],
      interactive: false,
      respond: (c) => (c.file.endsWith('/java') ? { status: 0, stdout: '', stderr: 'java version "1.8.0_402"\n' } : undefined),
    })
    const results = await runSetupAndroidLinux(pc.deps)
    expect(results[0]).toMatchObject({ ok: false, warn: true })
  })

  it('finds a managed JDK tapflow downloaded earlier', () => {
    const managedJava = `${HOME}/.tapflow/tools/jdk/jdk-21.0.13/bin/java`
    const pc = fakePc({
      files: [managedJava],
      respond: (c) => (c.file === managedJava ? { status: 0, stdout: '', stderr: 'openjdk version "21.0.13"\n' } : undefined),
    })
    expect(findUsableJdkLinux(pc.deps)).toEqual({ javaHome: `${HOME}/.tapflow/tools/jdk/jdk-21.0.13`, javaExe: managedJava, major: 21 })
  })

  it('drops an older inherited JAVA_HOME when the accepted JDK came from PATH', () => {
    const pathJdk: JdkFound = { javaHome: null, javaExe: JAVA17, major: 17 }
    const pc = fakePc({ files: PARTIAL_SDK, env: { JAVA_HOME: '/usr/lib/jvm/jdk-8' } })
    const env = sdkToolEnvLinux(pc.deps, SDK, pathJdk)
    expect(env['JAVA_HOME']).toBeUndefined()
    const homeJdk: JdkFound = { javaHome: '/usr/lib/jvm/jdk-21', javaExe: '/usr/lib/jvm/jdk-21/bin/java', major: 21 }
    const env2 = sdkToolEnvLinux(pc.deps, SDK, homeJdk)
    expect(env2['JAVA_HOME']).toBe('/usr/lib/jvm/jdk-21')
    expect(env2['PATH']?.startsWith('/usr/lib/jvm/jdk-21/bin:')).toBe(true)
  })
})

describe('Linux setup android: shell environment', () => {
  it('writes the same marker block once, and is idempotent', async () => {
    const pc = fakePc()
    expect(await applyLinuxShellEnv(pc.deps, SDK)).toEqual({ added: true, file: BASHRC, skipped: false })
    const block = pc.contents.get(BASHRC)!
    expect(block).toContain(ANDROID_ENV_MARKER_START)
    expect(block).toContain('export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"')
    expect(await applyLinuxShellEnv(pc.deps, SDK)).toEqual({ added: false, file: BASHRC, skipped: false })
    expect(pc.contents.get(BASHRC)).toBe(block)
  })

  it('uses ~/.zshrc for zsh and writes nothing for another shell', async () => {
    const zsh = fakePc({ env: { SHELL: '/bin/zsh' } })
    expect(await applyLinuxShellEnv(zsh.deps, SDK)).toEqual({ added: true, file: `${HOME}/.zshrc`, skipped: false })
    const fish = fakePc({ env: { SHELL: '/usr/bin/fish' } })
    expect(await applyLinuxShellEnv(fish.deps, SDK)).toBeNull()
    expect(fish.contents.size).toBe(0)
  })

  it('leaves the rc untouched when a complete SDK is found in a non-interactive run', async () => {
    const pc = fakePc({
      files: [...PARTIAL_SDK, SDKMANAGER, AVDMANAGER, p.join(IMAGE_DIR, 'system.img')],
      interactive: false,
      which: (name) => (name === 'java' ? JAVA17 : name === 'adb' ? p.join(SDK, 'platform-tools', 'adb') : null),
    })
    pc.contents.set(BASHRC, 'export FOO=bar\n')
    const { result } = await checkAndFixAndroidSdkLinux(pc.deps, { javaHome: null, javaExe: JAVA17, major: 17 })
    expect(result).toMatchObject({ ok: true, state: 'found' })
    expect(pc.contents.get(BASHRC)).toBe('export FOO=bar\n')
    expect(pc.prompts).toEqual([])
    expect(result.detail).toContain('not configured')
  })

  it('quotes paths as POSIX single-quoted literals so $ and backticks are not expanded', async () => {
    const tricky = `/home/$USER/Android/` + '`sdk`' + `'s/Sdk`
    const pc = fakePc()
    expect(await applyLinuxShellEnv(pc.deps, tricky)).toEqual({ added: true, file: BASHRC, skipped: false })
    const text = pc.contents.get(BASHRC)!
    expect(text).toContain(`export ANDROID_HOME='/home/$USER/Android/` + '`sdk`' + `'\\''s/Sdk'`)
    expect(shellQuoteSingle("a'b")).toBe(`'a'\\''b'`)
  })

  it('replaces a marker block pointing at another SDK path and keeps surrounding lines', async () => {
    const pc = fakePc()
    const before = 'export BEFORE=1\n'
    const after = 'export AFTER=1\n'
    pc.contents.set(
      `/home/isaac/.bashrc`,
      `${before}${ANDROID_ENV_MARKER_START}\nexport ANDROID_HOME="/old/sdk"\nexport PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"\n${ANDROID_ENV_MARKER_END}\n${after}`,
    )
    expect(await applyLinuxShellEnv(pc.deps, SDK)).toEqual({ added: true, file: BASHRC, skipped: false })
    const text = pc.contents.get(BASHRC)!
    expect(text).toContain(before)
    expect(text).toContain(after)
    expect(text).toContain(`export ANDROID_HOME='${SDK}'`)
    expect(text).not.toContain('/old/sdk')
    // Running again with the same path is a no-op.
    expect(await applyLinuxShellEnv(pc.deps, SDK)).toEqual({ added: false, file: BASHRC, skipped: false })
  })

  it('shows a new-shell hint when the rc block exists but adb is not in the live PATH', async () => {
    const pc = fakePc({ files: [...PARTIAL_SDK, SDKMANAGER, AVDMANAGER, p.join(IMAGE_DIR, 'system.img'), BASHRC] })
    pc.contents.set(BASHRC, `${ANDROID_ENV_MARKER_START}\nexport ANDROID_HOME='${SDK}'\nexport PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"\n${ANDROID_ENV_MARKER_END}\n`)
    const { result } = await checkAndFixAndroidSdkLinux(pc.deps, { javaHome: null, javaExe: JAVA17, major: 17 })
    expect(result).toMatchObject({ ok: true, state: 'found' })
    expect(result.detail).toContain(newShellHint(BASHRC))
  })

  it('leaves an rc with a start marker but no end marker untouched and reports it', async () => {
    const pc = fakePc({ files: [BASHRC] })
    const broken = `${ANDROID_ENV_MARKER_START}\nexport ANDROID_HOME="/old/sdk"\n`
    pc.contents.set(BASHRC, broken)
    const applied = await applyLinuxShellEnv(pc.deps, SDK)
    expect(applied).toMatchObject({ added: false, skipped: true, error: expect.stringContaining('without its closing') })
    expect(pc.contents.get(BASHRC)).toBe(broken)
    expect(pc.prompts).toEqual([])
  })

  it('reports the manual lines when the shell rc is not one tapflow manages', async () => {
    const pc = fakePc({ files: [...PARTIAL_SDK, SDKMANAGER, AVDMANAGER, p.join(IMAGE_DIR, 'system.img')], env: { SHELL: '/usr/bin/fish' } })
    const results = await runSetupAndroidLinux(pc.deps)
    expect(results[1]).toMatchObject({ ok: true })
    expect(results[1]!.detail).toContain('bash/zsh lines')
    expect(results[1]!.detail).toContain('translate them')
    expect(results[1]!.detail).toContain(`ANDROID_HOME='${SDK}'`)
  })

  it('refuses to overwrite a managed block changed concurrently during confirmation', async () => {
    const pc = fakePc({ files: [BASHRC] })
    const initial = `${ANDROID_ENV_MARKER_START}\nexport ANDROID_HOME='/old/sdk'\nexport PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"\n${ANDROID_ENV_MARKER_END}\n`
    const other = `${ANDROID_ENV_MARKER_START}\nexport ANDROID_HOME='/other/sdk'\nexport PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"\n${ANDROID_ENV_MARKER_END}\n`
    pc.contents.set(BASHRC, initial)
    let firstRead = true
    pc.deps.readText = (f) => {
      if (f === BASHRC && firstRead) {
        firstRead = false
        return initial
      }
      return pc.contents.get(f) ?? ''
    }
    pc.deps.confirm = async () => {
      pc.contents.set(BASHRC, other)
      return true
    }
    const reg = await applyLinuxShellEnv(pc.deps, SDK)
    expect(reg).toMatchObject({ added: false, file: BASHRC, skipped: true })
    expect(reg?.error).toContain('changed its tapflow Android SDK block')
    expect(pc.contents.get(BASHRC)).toBe(other)
  })

  it('re-reads the rc after the confirm prompt and preserves an edit made meanwhile', async () => {
    const pc = fakePc({ files: [BASHRC] })
    pc.contents.set(BASHRC, 'export BEFORE=1\n')
    let firstRead = true
    pc.deps.readText = (f) => {
      // The first read happens before the prompt; the edit only exists from the second read on.
      if (f === BASHRC && firstRead) {
        firstRead = false
        return 'export BEFORE=1\n'
      }
      return pc.contents.get(f) ?? ''
    }
    pc.deps.confirm = async () => {
      // An edit that lands while the question is on screen.
      pc.contents.set(BASHRC, 'export BEFORE=1\nexport EDITED_WHILE_PROMPTED=1\n')
      return true
    }
    const reg = await applyLinuxShellEnv(pc.deps, SDK)
    expect(reg).toEqual({ added: true, file: BASHRC, skipped: false })
    const text = pc.contents.get(BASHRC)!
    expect(text).toContain('export EDITED_WHILE_PROMPTED=1')
    expect(text).toContain(`export ANDROID_HOME='${SDK}'`)
  })
})

describe('Linux setup android: AVDs', () => {
  it('finishes a tapflow AVD set an earlier run left half made, leaving the existing ones alone', async () => {
    const pc = fakePc({ files: [...PARTIAL_SDK, SDKMANAGER, AVDMANAGER, p.join(IMAGE_DIR, 'system.img'), BASHRC] })
    pc.contents.set(BASHRC, `${ANDROID_ENV_MARKER_START}\nexport ANDROID_HOME='${SDK}'\nexport PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"\n${ANDROID_ENV_MARKER_END}\n`)
    pc.avds.push('tapflow-compact', 'tapflow-phone')
    const results = await runSetupAndroidLinux(pc.deps)

    expect(pc.prompts).toEqual(['An earlier run did not create every tapflow AVD. Create tapflow-large, tapflow-tablet now?'])
    const made = pc.calls.filter((c) => c.file === AVDMANAGER && c.args.includes('create')).map((c) => c.args[c.args.indexOf('-n') + 1])
    expect(made).toEqual(['tapflow-large', 'tapflow-tablet'])
    expect(results[2]).toMatchObject({ label: 'AVDs created: tapflow-large, tapflow-tablet', ok: true })
  })

  it('reports the AVDs it could not create, and does not call the set done', async () => {
    const pc = fakePc({
      files: PARTIAL_SDK,
      respond: (c) => (c.file === AVDMANAGER && c.args.includes('tapflow-tablet') ? { status: 1, stdout: '', stderr: 'boom' } : undefined),
    })
    const results = await runSetupAndroidLinux(pc.deps)

    expect(results[2]).toMatchObject({ label: 'AVD', ok: false, warn: true })
    expect(results[2]!.detail).toContain('Could not create: tapflow-tablet.')
    expect(results[2]!.detail).toContain('Created: tapflow-compact, tapflow-phone, tapflow-large.')
    expect(results[2]!.detail).toContain('Re-run tapflow setup android to try it again')
  })

  it('creates AVDs without --force, so an AVD of the same name is never overwritten', async () => {
    const pc = fakePc({ files: PARTIAL_SDK })
    await runSetupAndroidLinux(pc.deps)
    const creates = pc.calls.filter((c) => c.file === AVDMANAGER && c.args.includes('create'))
    expect(creates).toHaveLength(4)
    expect(creates.some((c) => c.args.includes('--force'))).toBe(false)
  })

  it('stops before any prompt when `emulator -list-avds` fails', async () => {
    const pc = fakePc({
      files: [...PARTIAL_SDK, SDKMANAGER, AVDMANAGER, p.join(IMAGE_DIR, 'system.img')],
      respond: (c) => (c.file === EMULATOR && c.args[0] === '-list-avds' ? { status: 1, stdout: '', stderr: 'crashed' } : undefined),
    })
    const r = await checkAndFixAvdLinux(pc.deps, SDK, true, { javaHome: null, javaExe: JAVA17, major: 17 })
    expect(r).toMatchObject({ label: 'AVD', ok: false })
    expect(r.detail).toContain('`emulator -list-avds` failed')
    expect(pc.prompts).toEqual([])
    expect(pc.calls.some((c) => c.file === AVDMANAGER)).toBe(false)
  })

  it('does not run avdmanager without a JDK, and says to install one', async () => {
    const pc = fakePc({ files: [...PARTIAL_SDK, SDKMANAGER, AVDMANAGER, p.join(IMAGE_DIR, 'system.img')] })
    const r = await checkAndFixAvdLinux(pc.deps, SDK, true, null)
    expect(r).toMatchObject({ label: 'AVD', ok: false })
    expect(r.detail).toContain('Install a JDK 17+ first')
    expect(pc.calls.some((c) => c.file === AVDMANAGER)).toBe(false)
  })

  it('offers cmdline-tools again when sdkmanager is there but avdmanager is not', async () => {
    const pc = fakePc({ files: [...PARTIAL_SDK, SDKMANAGER, p.join(IMAGE_DIR, 'system.img')] })
    const results = await runSetupAndroidLinux(pc.deps)
    expect(pc.prompts[0]).toContain('cmdline-tools')
    expect(pc.files.has(AVDMANAGER)).toBe(true)
    expect(results[1]).toMatchObject({ ok: true })
  })
})

describe('Linux setup android: hardware acceleration (KVM)', () => {
  it('passes when emulator -accel-check succeeds', () => {
    const pc = fakePc({ files: [EMULATOR] })
    const r = checkAccelLinux(pc.deps, SDK)
    expect(r).toMatchObject({ ok: true, state: 'found' })
    expect(r.label).toContain('KVM')
  })

  it('reports a missing hypervisor with guidance, and changes nothing', () => {
    const pc = fakePc({
      files: [EMULATOR],
      respond: (c) => (c.args[0] === '-accel-check'
        ? { status: 1, stdout: 'accel:\n10\nKVM is not installed or usable\naccel\n', stderr: '' }
        : undefined),
    })
    const r = checkAccelLinux(pc.deps, SDK)
    expect(r).toMatchObject({ ok: false, warn: true })
    expect(r.detail).toContain('KVM is not installed or usable')
    expect(r.detail).toContain(KVM_GUIDANCE)
    expect(pc.calls.map((c) => c.file)).toEqual([EMULATOR])
  })
})

describe('Linux setup android: helpers', () => {
  it('reads the Linux cmdline-tools archive from the manifest', () => {
    expect(parseCmdlineToolsArchive(REPO_XML, 'linux')).toEqual({
      url: 'https://dl.google.com/android/repository/commandlinetools-linux-16111833_latest.zip',
      sha1: CLT_SHA1,
      size: 181052239,
      revision: '23.0',
    })
    expect(parseCmdlineToolsArchive(REPO_XML, 'windows')?.url).toContain('commandlinetools-win-')
  })

  it('parses java -version for modern and legacy numbering', () => {
    expect(parseJavaMajor('openjdk version "17.0.18" 2026-01-20')).toBe(17)
    expect(parseJavaMajor('openjdk version "21" 2023-09-19')).toBe(21)
    expect(parseJavaMajor('java version "1.8.0_402"')).toBe(8)
    expect(parseJavaMajor('nothing here')).toBeNull()
  })

  it('reads a tar.gz package from the Adoptium API and builds the Linux URL per architecture', () => {
    expect(parseAdoptiumAssets(`[{"binary":{"package":{"name":"${JDK_TAR}","link":"https://x/jdk","checksum":"c"}}}]`, '.tar.gz')).toEqual({ name: JDK_TAR, link: 'https://x/jdk', checksum: 'c' })
    expect(parseAdoptiumAssets('[{"binary":{"package":{"name":"a.zip","link":"https://x/a.zip","checksum":"c"}}}]', '.tar.gz')).toBeNull()
    expect(adoptiumApiUrl('arm64', 'linux')).toContain('architecture=aarch64')
    expect(adoptiumApiUrl('x64', 'linux')).toContain('/latest/21/hotspot?architecture=x64&image_type=jdk&os=linux')
  })

  it('uses ANDROID_HOME, then ANDROID_SDK_ROOT, else ~/Android/Sdk', () => {
    expect(linuxSdkDir({ env: { ANDROID_HOME: '/opt/sdk' }, home: HOME })).toBe('/opt/sdk')
    expect(linuxSdkDir({ env: { ANDROID_SDK_ROOT: '/opt/sdk-root' }, home: HOME })).toBe('/opt/sdk-root')
    expect(linuxSdkDir({ env: {}, home: HOME })).toBe(`${HOME}/Android/Sdk`)
  })

  it('picks the system image ABI from the host architecture', () => {
    expect(linuxSystemImage('x64')).toBe('system-images;android-35;google_apis;x86_64')
    expect(linuxSystemImage('arm64')).toBe('system-images;android-35;google_apis;arm64-v8a')
  })

  it('keeps a half-extracted system image in the missing set until system.img is there', () => {
    const image = p.join(SDK, 'system-images', 'android-35', 'google_apis', 'x86_64')
    const partial = fakePc({ files: [...PARTIAL_SDK, SDKMANAGER, p.join(image, 'source.properties')] })
    expect(missingSdkPackagesLinux(partial.deps, SDK)).toContain('system-images;android-35;google_apis;x86_64')
    const complete = fakePc({ files: [...PARTIAL_SDK, SDKMANAGER, p.join(image, 'system.img')] })
    expect(missingSdkPackagesLinux(complete.deps, SDK)).not.toContain('system-images;android-35;google_apis;x86_64')
  })
})

describe('Linux setup android: atomic rc writes', () => {
  it('replaces a file via a temp file on the same filesystem, with no leftovers', () => {
    const dir = mkdtempSync(p.join(tmpdir(), 'tapflow-atomic-'))
    try {
      const file = p.join(dir, '.bashrc')
      writeFileSync(file, 'export BEFORE=1\n')
      writeFileAtomic(file, `export BEFORE=1\nexport ANDROID_HOME='${SDK}'\n`)
      expect(readFileSync(file, 'utf8')).toBe(`export BEFORE=1\nexport ANDROID_HOME='${SDK}'\n`)
      // The temp file was renamed over the target, not copied: the inode changed and nothing is left behind.
      expect(readdirSync(dir)).toEqual(['.bashrc'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('keeps the mode of an existing file and leaves a new file to the umask', () => {
    const dir = mkdtempSync(p.join(tmpdir(), 'tapflow-atomic-'))
    try {
      const file = p.join(dir, '.zshrc')
      writeFileSync(file, 'old', { mode: 0o600 })
      writeFileAtomic(file, 'new')
      expect(readFileSync(file, 'utf8')).toBe('new')
      if (process.platform !== 'win32') {
        expect(statSync(file).mode & 0o777).toBe(0o600)
      }

      const fresh = p.join(dir, '.bashrc')
      writeFileAtomic(fresh, 'new')
      expect(readFileSync(fresh, 'utf8')).toBe('new')
      // The temp file was created with default permissions before the rename.
      if (process.platform !== 'win32') {
        expect(statSync(fresh).mode & 0o777).toBe(0o666 & ~process.umask())
      }
      expect(readdirSync(dir).sort()).toEqual(['.bashrc', '.zshrc'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('cleans up its temp file when the write fails, and the target keeps its old content', () => {
    const dir = mkdtempSync(p.join(tmpdir(), 'tapflow-atomic-'))
    try {
      const file = p.join(dir, '.bashrc')
      writeFileSync(file, 'old content\n')
      // Fail after partial bytes have been written to the temp file for the existing target.
      failNextTempWrite = () => {
        throw new Error('simulated disk full')
      }
      expect(() => writeFileAtomic(file, 'new content\n')).toThrow('simulated disk full')
      expect(readdirSync(dir)).toEqual(['.bashrc'])
      expect(readFileSync(file, 'utf8')).toBe('old content\n')
    } finally {
      failNextTempWrite = null
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('writes the real rc through the atomic path', async () => {
    const dir = mkdtempSync(p.join(tmpdir(), 'tapflow-atomic-'))
    try {
      const file = p.join(dir, '.bashrc')
      writeFileSync(file, '')
      const pc = fakePc()
      pc.deps.home = dir
      pc.deps.readText = (f) => (f === file ? readFileSync(file, 'utf8') : '')
      pc.deps.write = (f, text) => writeFileAtomic(f, text)
      expect(await applyLinuxShellEnv(pc.deps, SDK)).toEqual({ added: true, file: file, skipped: false })
      expect(readFileSync(file, 'utf8')).toContain(ANDROID_ENV_MARKER_START)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('follows a symlinked rc to its target, keeping the symlink in place', () => {
    const dir = mkdtempSync(p.join(tmpdir(), 'tapflow-atomic-'))
    try {
      const dotfiles = p.join(dir, 'dotfiles')
      const target = p.join(dotfiles, '.bashrc')
      const link = p.join(dir, '.bashrc')
      mkdirSync(dotfiles)
      writeFileSync(target, 'export BEFORE=1\n', { mode: 0o640 })
      symlinkSync(target, link)
      writeFileAtomic(link, 'export AFTER=1\n')
      expect(lstatSync(link).isSymbolicLink()).toBe(true)
      expect(readFileSync(link, 'utf8')).toBe('export AFTER=1\n')
      expect(readFileSync(target, 'utf8')).toBe('export AFTER=1\n')
      if (process.platform !== 'win32') {
        expect(statSync(target).mode & 0o777).toBe(0o640)
      }
      expect(readdirSync(dotfiles)).toEqual(['.bashrc'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('is what the real deps write the rc with', () => {
    expect(realLinuxDeps().write).toBe(writeFileAtomic)
  })
})

describe('arm64 and temp directory handling', () => {
  it('stops the entry point on arm64 without a pre-supplied JDK, before any JDK prompt or download', async () => {
    const pc = fakePc({ files: [], interactive: true })
    pc.deps.arch = 'arm64'
    const results = await runSetupAndroidLinux(pc.deps)
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ label: 'Android SDK', ok: false })
    expect(results[0]!.detail).toContain('arm64')
    expect(results[0]!.detail).toContain(`Use an x64 Linux host. On arm64, setup continues only when an emulator is already installed at ${SDK}/emulator/emulator.`)
    expect(results[0]!.detail).not.toMatch(/physical|adb/)
    expect(pc.prompts).toEqual([])
    expect(pc.downloads).toEqual([])
    expect(pc.calls).toEqual([])
  })

  it('continues on arm64 when an emulator is already installed', async () => {
    const pc = fakePc({ files: [...PARTIAL_SDK] })
    pc.deps.arch = 'arm64'
    const results = await runSetupAndroidLinux(pc.deps)
    expect(results.every((r) => r.ok)).toBe(true)
    const install = pc.calls.find((c) => c.file === SDKMANAGER && !c.args.includes('--licenses'))!
    expect(install.args).toContain('system-images;android-35;google_apis;arm64-v8a')
    expect(pc.avds).toEqual(['tapflow-compact', 'tapflow-phone', 'tapflow-large', 'tapflow-tablet'])
  })

  it('stops checkAndFixAndroidSdkLinux up front on Linux arm64 when the emulator is missing, without prompting or installing', async () => {
    const pc = fakePc()
    pc.deps.arch = 'arm64'
    let confirmed = false
    pc.deps.confirm = async () => {
      confirmed = true
      return true
    }
    const { result, ok } = await checkAndFixAndroidSdkLinux(pc.deps, { javaHome: '/jdk', javaExe: '/jdk/bin/java', major: 21 })
    expect(ok).toBe(false)
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('arm64')
    expect(result.detail).toContain('linux_x64')
    expect(confirmed).toBe(false)
    expect(pc.calls).toEqual([])
  })

  it('creates unique temp directories via mkdtempSync in realLinuxDeps', () => {
    const deps = realLinuxDeps()
    const a = deps.tempDir()
    const b = deps.tempDir()
    try {
      expect(a).not.toBe(b)
      expect(a).toContain('tapflow-setup-')
      expect(b).toContain('tapflow-setup-')
      expect(existsSync(a)).toBe(true)
      expect(existsSync(b)).toBe(true)
    } finally {
      rmSync(a, { recursive: true, force: true })
      rmSync(b, { recursive: true, force: true })
    }
  })
})
