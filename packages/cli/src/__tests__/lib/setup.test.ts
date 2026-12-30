import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('node:child_process')
vi.mock('node:fs')
vi.mock('@clack/prompts', () => ({
  confirm: vi.fn(),
  text: vi.fn(),
  isCancel: vi.fn(() => false),
}))
vi.mock('@tapflowio/ios-agent', () => ({
  isAudioSupported: vi.fn(() => true),
  requestAudioPermission: vi.fn(),
}))

import { execFileSync, execSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, appendFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { confirm, text } from '@clack/prompts'
import { runSetupAndroid, runSetupIos } from '../../lib/setup.js'

const mockExecSync = vi.mocked(execSync)
const mockExecFileSync = vi.mocked(execFileSync)
const NET_FILTER_VERSION = '1787675754'
/** What `systemextensionsctl list` prints for an extension macOS is actually running. */
const activatedListing = (version: string) =>
  `1 extension(s)\n--- com.apple.system_extension.network_extension\nenabled\tactive\tteamID\tbundleID (version)\tname\t[state]\n*\t*\t6FBS3QP893\tdev.tapflow.netfilter.ext (1.0/${version})\tdev.tapflow.netfilter.ext\t[activated enabled]\n`
const mockSpawnSync = vi.mocked(spawnSync)
const mockExistsSync = vi.mocked(existsSync)
const mockReadFileSync = vi.mocked(readFileSync)
const mockReaddirSync = vi.mocked(readdirSync)
const mockAppendFileSync = vi.mocked(appendFileSync)
const mockConfirm = vi.mocked(confirm)
const mockText = vi.mocked(text)
const XCODE_APP = '/Applications/Xcode.app'
/** Where the filter's provider pulses. Its freshness is the only thing that separates an installed,
 *  approved, switched-ON filter from an installed, approved, switched-off one. */
const FILTER_STATE_FILE = '/Library/Application Support/tapflow/tapflow-netfilter-state.json'

const SDK_DIR = join(homedir(), 'Library', 'Android', 'sdk')
const SDK_SDKMANAGER = join(SDK_DIR, 'cmdline-tools', 'latest', 'bin', 'sdkmanager')
const SDK_AVDMANAGER = join(SDK_DIR, 'cmdline-tools', 'latest', 'bin', 'avdmanager')
const SDK_ADB = join(SDK_DIR, 'platform-tools', 'adb')
const SDK_EMULATOR = join(SDK_DIR, 'emulator', 'emulator')
const SDK_BUILD_TOOLS_DIR = join(SDK_DIR, 'build-tools')
const SDK_AAPT = join(SDK_BUILD_TOOLS_DIR, '35.0.0', 'aapt')
const SDK_SYSTEM_IMAGE = join(
  SDK_DIR,
  'system-images',
  'android-35',
  'google_apis',
  process.arch === 'arm64' ? 'arm64-v8a' : 'x86_64',
)
const zshrc = join(homedir(), '.zshrc')

const okSpawn = { status: 0, stdout: '', stderr: '', pid: 1, output: [], signal: null }

// Generic, so the caller keeps its own element type. Written as `{ label: string }[]` this widened
// every result to just that field, and the 36 `Property 'ok' does not exist` errors #422 found here
// were all one helper narrowing away the thing under test.
function findStep<T extends { label: string }>(results: T[], keyword: string): T | undefined {
  return results.find((r) => r.label.toLowerCase().includes(keyword.toLowerCase()))
}

/**
 * A whole terminal, both ends. `setup` asks only when stdin is one as well — see `isInteractive`.
 * Setting stdout alone is what these tests did while the guards read stdout alone, and it is why a
 * run with stdin at `/dev/null` reached every prompt with the suite green.
 */
function setTTY(value: boolean | undefined) {
  Object.defineProperty(process.stdout, 'isTTY', { value, configurable: true })
  Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true })
}

/** stdout is a terminal, stdin is not — `tapflow setup ios </dev/null`, or a script under a pty. */
function setEmptyStdin() {
  Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true })
  Object.defineProperty(process.stdin, 'isTTY', { value: undefined, configurable: true })
}

/**
 * The two shapes a run has when nobody can answer. Every guard is exercised against both, because
 * they used to differ: the guards read stdout alone, so the second shape walked straight into a
 * prompt that never settles — `confirm()` drawn, never resolved, node out of the event loop at
 * exit 0 with no results list and no banner (#807).
 */
const NON_INTERACTIVE: [string, () => void][] = [
  ['no terminal', () => setTTY(false)],
  ['stdout a terminal, stdin at EOF', () => setEmptyStdin()],
]

describe('runSetupAndroid', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    // The Homebrew path is the macOS one. CI runs this suite on Linux, where `runSetupAndroid` now
    // takes the Linux path (setup-android-linux.ts, covered in its own suite).
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    vi.stubEnv('SHELL', '/bin/zsh')
    mockReadFileSync.mockReturnValue('')
    mockConfirm.mockResolvedValue(true as never)
    // 기본: 완전히 구성된 머신 (brew·JDK·자기완결 SDK·AVD 모두 존재)
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === '/usr/libexec/java_home') return '/Library/Java/.../Home\n'
      if (c === 'which sdkmanager') return '/opt/homebrew/bin/sdkmanager\n'
      return ''
    })
    mockExistsSync.mockImplementation(
      (p) => p === SDK_SDKMANAGER || p === SDK_ADB || p === SDK_AVDMANAGER || p === SDK_EMULATOR || p === SDK_SYSTEM_IMAGE || p === SDK_BUILD_TOOLS_DIR || p === SDK_AAPT,
    )
    mockReaddirSync.mockReturnValue(['35.0.0'] as never)
    mockSpawnSync.mockImplementation((cmd, args) => {
      if (cmd === SDK_EMULATOR && Array.isArray(args) && args.includes('-list-avds')) {
        return { ...okSpawn, stdout: 'tapflow-phone\n' } as never
      }
      return okSpawn as never
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    setTTY(undefined)
  })

  it.each(NON_INTERACTIVE)('Homebrew 없음 + 비대화형(%s)이면 confirm 없이 warn', async (_shape, notATerminal) => {
    notATerminal()
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') throw new Error('not found')
      if (c === '/usr/libexec/java_home') return '/x\n'
      if (c === 'which sdkmanager') return '/opt/homebrew/bin/sdkmanager\n'
      return ''
    })

    const results = await runSetupAndroid()
    expect(findStep(results, 'homebrew')?.ok).toBe(false)
    expect(mockConfirm).not.toHaveBeenCalled()
  })

  it('JDK 없음 + TTY + 수락 시 temurin 설치 시도', async () => {
    setTTY(true)
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === '/usr/libexec/java_home') throw new Error('no java')
      if (c === 'which sdkmanager') return '/opt/homebrew/bin/sdkmanager\n'
      return ''
    })

    await runSetupAndroid()
    expect(mockSpawnSync).toHaveBeenCalledWith('brew', ['install', '--cask', 'temurin'], expect.anything())
  })

  it.each(NON_INTERACTIVE)('JDK 없음 + 비대화형(%s)이면 warn (설치 안 함)', async (_shape, notATerminal) => {
    notATerminal()
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === '/usr/libexec/java_home') throw new Error('no java')
      if (c === 'which sdkmanager') return '/opt/homebrew/bin/sdkmanager\n'
      return ''
    })

    const results = await runSetupAndroid()
    expect(findStep(results, 'java')?.warn).toBe(true)
    expect(mockSpawnSync).not.toHaveBeenCalledWith('brew', ['install', '--cask', 'temurin'], expect.anything())
  })

  it('자기완결 SDK가 있으면 ok + ANDROID_HOME 등록 (설치 안 함)', async () => {
    const results = await runSetupAndroid()
    expect(findStep(results, 'android sdk')?.ok).toBe(true)
    expect(mockSpawnSync).not.toHaveBeenCalledWith(
      'brew',
      ['install', '--cask', 'android-commandlinetools'],
      expect.anything(),
    )
    expect(mockAppendFileSync).toHaveBeenCalledWith(zshrc, expect.stringContaining('ANDROID_HOME'))
  })

  it('SDK 자기완결 아니면 sdkmanager로 자기완결 부트스트랩(cmdline-tools;latest 포함)', async () => {
    setTTY(true)
    let installed = false
    mockExistsSync.mockImplementation((p) => {
      if (p === SDK_SDKMANAGER || p === SDK_ADB || p === SDK_SYSTEM_IMAGE || p === SDK_BUILD_TOOLS_DIR || p === SDK_AAPT) return installed
      if (p === SDK_AVDMANAGER || p === SDK_EMULATOR) return true
      return false
    })
    mockSpawnSync.mockImplementation((cmd, args) => {
      const a = Array.isArray(args) ? args : []
      if (typeof cmd === 'string' && cmd.includes('sdkmanager') && a.includes('cmdline-tools;latest')) {
        installed = true
        return okSpawn as never
      }
      if (cmd === SDK_EMULATOR && a.includes('-list-avds')) {
        return { ...okSpawn, stdout: 'tapflow-phone\n' } as never
      }
      return okSpawn as never
    })

    const results = await runSetupAndroid()
    expect(mockSpawnSync).toHaveBeenCalledWith(
      '/opt/homebrew/bin/sdkmanager',
      expect.arrayContaining([`--sdk_root=${SDK_DIR}`, 'cmdline-tools;latest', 'platform-tools', 'emulator', 'build-tools;35.0.0']),
      expect.anything(),
    )
    expect(findStep(results, 'android sdk')?.ok).toBe(true)
  })

  it.each(NON_INTERACTIVE)('SDK 자기완결 아님 + 비대화형(%s)이면 warn', async (_shape, notATerminal) => {
    notATerminal()
    mockExistsSync.mockImplementation((p) => p === SDK_EMULATOR)

    const results = await runSetupAndroid()
    expect(findStep(results, 'android sdk')?.warn).toBe(true)
  })

  it.each(NON_INTERACTIVE)('sdkmanager가 아예 없으면 brew 설치를 묻지 않는다 (%s)', async (_shape, notATerminal) => {
    // One guard earlier than the test above: with no `sdkmanager` in the SDK or on PATH, the step
    // offers to `brew install --cask android-commandlinetools` before it offers anything else.
    notATerminal()
    mockExistsSync.mockImplementation((p) => p === SDK_EMULATOR)
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === '/usr/libexec/java_home') return '/Library/Java/.../Home\n'
      if (c === 'which sdkmanager') throw new Error('not found')
      return ''
    })

    const results = await runSetupAndroid()
    expect(mockConfirm).not.toHaveBeenCalled()
    expect(mockSpawnSync).not.toHaveBeenCalledWith('brew', ['install', '--cask', 'android-commandlinetools'], expect.anything())
    expect(findStep(results, 'android sdk')?.ok).toBe(false)
    expect(findStep(results, 'android sdk')?.detail).toContain('android-commandlinetools')
  })

  it('partial SDK without emulator/system image is repaired instead of reported as found', async () => {
    setTTY(true)
    mockReadFileSync.mockReturnValue(
      '# >>> tapflow android sdk >>>\nexport ANDROID_HOME="x"\n# <<< tapflow android sdk <<<\n',
    )
    let installed = false
    mockExistsSync.mockImplementation((p) => {
      if (p === SDK_SDKMANAGER || p === SDK_ADB || p === SDK_AVDMANAGER || p === zshrc) return true
      if (p === SDK_EMULATOR || p === SDK_SYSTEM_IMAGE || p === SDK_BUILD_TOOLS_DIR || p === SDK_AAPT) return installed
      return false
    })
    const expectedSystemImage =
      process.arch === 'arm64'
        ? 'system-images;android-35;google_apis;arm64-v8a'
        : 'system-images;android-35;google_apis;x86_64'

    mockSpawnSync.mockImplementation((cmd, args) => {
      const a = Array.isArray(args) ? args : []
      if (
        typeof cmd === 'string' &&
        cmd.includes('sdkmanager') &&
        a.includes('cmdline-tools;latest') &&
        a.includes(expectedSystemImage)
      ) {
        installed = true
        return okSpawn as never
      }
      if (cmd === SDK_EMULATOR && a.includes('-list-avds')) {
        return { ...okSpawn, stdout: 'tapflow-phone\n' } as never
      }
      return okSpawn as never
    })

    const results = await runSetupAndroid()

    expect(mockSpawnSync).toHaveBeenCalledWith(
      SDK_SDKMANAGER,
      expect.arrayContaining([
        `--sdk_root=${SDK_DIR}`,
        'cmdline-tools;latest',
        'platform-tools',
        'emulator',
        'build-tools;35.0.0',
        expectedSystemImage,
      ]),
      expect.anything(),
    )
    expect(findStep(results, 'android sdk')?.label).toBe('Android SDK installed')
    expect(findStep(results, 'android sdk')?.state).toBe('created')
  })

  it('build-tools(aapt)만 없는 SDK는 자기완결로 보지 않고 복구한다', async () => {
    setTTY(true)
    let installed = false
    mockExistsSync.mockImplementation((p) => {
      if (p === SDK_SDKMANAGER || p === SDK_ADB || p === SDK_AVDMANAGER || p === SDK_EMULATOR || p === SDK_SYSTEM_IMAGE) return true
      if (p === SDK_BUILD_TOOLS_DIR || p === SDK_AAPT) return installed
      return false
    })
    mockSpawnSync.mockImplementation((cmd, args) => {
      const a = Array.isArray(args) ? args : []
      if (typeof cmd === 'string' && cmd.includes('sdkmanager') && a.includes('build-tools;35.0.0')) {
        installed = true
        return okSpawn as never
      }
      if (cmd === SDK_EMULATOR && a.includes('-list-avds')) {
        return { ...okSpawn, stdout: 'tapflow-phone\n' } as never
      }
      return okSpawn as never
    })

    const results = await runSetupAndroid()
    expect(mockSpawnSync).toHaveBeenCalledWith(
      expect.stringContaining('sdkmanager'),
      expect.arrayContaining(['build-tools;35.0.0']),
      expect.anything(),
    )
    expect(findStep(results, 'android sdk')?.ok).toBe(true)
    expect(findStep(results, 'android sdk')?.state).toBe('created')
  })

  it('build-tools가 35.0.0이 아닌 34.0.0만 있어도 자기완결로 인정한다 (버전 고정 판정 아님 → 재설치 없음)', async () => {
    mockExistsSync.mockImplementation((p) => {
      if (p === SDK_SDKMANAGER || p === SDK_ADB || p === SDK_AVDMANAGER || p === SDK_EMULATOR || p === SDK_SYSTEM_IMAGE || p === SDK_BUILD_TOOLS_DIR) return true
      if (p === join(SDK_DIR, 'build-tools', '34.0.0', 'aapt')) return true
      return false // no 35.0.0/aapt
    })
    mockReaddirSync.mockReturnValue(['34.0.0'] as never)

    const results = await runSetupAndroid()
    expect(findStep(results, 'android sdk')?.ok).toBe(true)
    expect(mockSpawnSync).not.toHaveBeenCalledWith(
      expect.stringContaining('sdkmanager'),
      expect.arrayContaining(['build-tools;35.0.0']),
      expect.anything(),
    )
  })

  it('AVD가 있으면 ok (생성 안 함)', async () => {
    const results = await runSetupAndroid()
    expect(findStep(results, 'avd')?.ok).toBe(true)
    expect(mockSpawnSync).not.toHaveBeenCalledWith(
      SDK_AVDMANAGER,
      expect.arrayContaining(['create']),
      expect.anything(),
    )
  })

  it('AVD 없음 + TTY + 수락 시 폼팩터별 AVD 4개 생성', async () => {
    setTTY(true)
    mockSpawnSync.mockImplementation((cmd, args) => {
      const a = Array.isArray(args) ? args : []
      if (cmd === SDK_EMULATOR && a.includes('-list-avds')) {
        return { ...okSpawn, stdout: '' } as never
      }
      if (cmd === SDK_AVDMANAGER && a.includes('device')) {
        return {
          ...okSpawn,
          stdout: 'id: 0 or "pixel_5"\nid: 1 or "pixel_7"\nid: 2 or "pixel_7_pro"\nid: 3 or "pixel_c"\n',
        } as never
      }
      return okSpawn as never
    })

    const results = await runSetupAndroid()
    const createCalls = mockSpawnSync.mock.calls.filter(
      (c) => c[0] === SDK_AVDMANAGER && Array.isArray(c[1]) && c[1].includes('create'),
    )
    expect(createCalls).toHaveLength(4)
    expect(findStep(results, 'avd')?.ok).toBe(true)
  })

  it.each(NON_INTERACTIVE)('AVD 없음 + 비대화형(%s)이면 warn (생성 안 함)', async (_shape, notATerminal) => {
    notATerminal()
    mockSpawnSync.mockImplementation((cmd, args) => {
      const a = Array.isArray(args) ? args : []
      if (cmd === SDK_EMULATOR && a.includes('-list-avds')) return { ...okSpawn, stdout: '' } as never
      return okSpawn as never
    })

    const results = await runSetupAndroid()
    expect(findStep(results, 'avd')?.ok).toBe(false)
    expect(findStep(results, 'avd')?.warn).toBe(true)
    // **The question, not only its consequence.** `createAvds()` fails on this fixture anyway, so
    // the two assertions below hold whether or not anyone was asked — mutating the guard to read
    // stdout alone survived both. Asking is the thing the guard decides, so assert it directly.
    expect(mockConfirm).not.toHaveBeenCalled()
    expect(mockSpawnSync).not.toHaveBeenCalledWith(
      SDK_AVDMANAGER,
      expect.arrayContaining(['create']),
      expect.anything(),
    )
  })

  it('미지원 셸이면 ANDROID_HOME 자동 등록 안 함 (SDK는 ready)', async () => {
    vi.stubEnv('SHELL', '/usr/bin/fish')

    const results = await runSetupAndroid()
    expect(findStep(results, 'android sdk')?.ok).toBe(true)
    expect(mockAppendFileSync).not.toHaveBeenCalled()
  })

  it('멱등 — 완전 구성 + env 등록됨이면 전부 ok, 설치/생성/append 없음', async () => {
    mockReadFileSync.mockReturnValue(
      '# >>> tapflow android sdk >>>\nexport ANDROID_HOME="x"\n# <<< tapflow android sdk <<<\n',
    )
    mockExistsSync.mockImplementation(
      (p) =>
        p === SDK_SDKMANAGER ||
        p === SDK_ADB ||
        p === SDK_AVDMANAGER ||
        p === SDK_EMULATOR ||
        p === SDK_SYSTEM_IMAGE ||
        p === SDK_BUILD_TOOLS_DIR ||
        p === SDK_AAPT ||
        p === zshrc,
    )

    const results = await runSetupAndroid()
    expect(results.every((r) => r.ok)).toBe(true)
    expect(mockAppendFileSync).not.toHaveBeenCalled()
    expect(mockSpawnSync).not.toHaveBeenCalledWith('brew', expect.anything(), expect.anything())
    expect(mockSpawnSync).not.toHaveBeenCalledWith(
      SDK_AVDMANAGER,
      expect.arrayContaining(['create']),
      expect.anything(),
    )
  })

  it('shows a new-shell hint when the rc block exists but adb is not in the live PATH', async () => {
    mockReadFileSync.mockReturnValue(
      '# >>> tapflow android sdk >>>\nexport ANDROID_HOME="x"\n# <<< tapflow android sdk <<<\n',
    )
    mockExistsSync.mockImplementation(
      (p) =>
        p === SDK_SDKMANAGER ||
        p === SDK_ADB ||
        p === SDK_AVDMANAGER ||
        p === SDK_EMULATOR ||
        p === SDK_SYSTEM_IMAGE ||
        p === SDK_BUILD_TOOLS_DIR ||
        p === SDK_AAPT ||
        p === zshrc,
    )
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === '/usr/libexec/java_home') return '/Library/Java/.../Home\n'
      if (c === 'which sdkmanager') return '/opt/homebrew/bin/sdkmanager\n'
      if (c === 'which adb') throw new Error('not found')
      return ''
    })

    const results = await runSetupAndroid()
    const sdk = findStep(results, 'android sdk')
    expect(sdk?.ok).toBe(true)
    expect(sdk?.state).toBe('found')
    expect(sdk?.detail).toContain('open a new terminal')
    expect(mockAppendFileSync).not.toHaveBeenCalled()
  })

  // issue #326: state로 "이미 있었음(found)"과 "이번에 설치함(created)"을 구분한다.
  it("state: 완전 구성 머신은 모든 단계가 'found'", async () => {
    // 완전 구성 = env(rc 마커)까지 이미 등록된 상태. 그래야 registerAndroidEnv가
    // append 없이 added:false를 반환하고 SDK 단계가 'found'로 보고된다.
    mockReadFileSync.mockReturnValue(
      '# >>> tapflow android sdk >>>\nexport ANDROID_HOME="x"\n# <<< tapflow android sdk <<<\n',
    )
    mockExistsSync.mockImplementation(
      (p) =>
        p === SDK_SDKMANAGER ||
        p === SDK_ADB ||
        p === SDK_AVDMANAGER ||
        p === SDK_EMULATOR ||
        p === SDK_SYSTEM_IMAGE ||
        p === SDK_BUILD_TOOLS_DIR ||
        p === SDK_AAPT ||
        p === zshrc,
    )

    const results = await runSetupAndroid()
    expect(results.every((r) => r.ok)).toBe(true)
    expect(findStep(results, 'homebrew')?.state).toBe('found')
    expect(findStep(results, 'java')?.state).toBe('found')
    expect(findStep(results, 'android sdk')?.state).toBe('found')
    expect(findStep(results, 'avd')?.state).toBe('found')
  })

  // issue #326: SDK 바이너리는 있지만 이번 실행에 env(rc)를 새로 등록하면 'repaired'.
  it("state: SDK는 있고 env를 이번에 등록하면 'repaired'", async () => {
    // 기본 mock은 rc가 비어 있어(readFileSync→'') registerAndroidEnv가 append하고 added:true.
    const results = await runSetupAndroid()
    expect(findStep(results, 'android sdk')?.ok).toBe(true)
    expect(findStep(results, 'android sdk')?.state).toBe('repaired')
    expect(mockAppendFileSync).toHaveBeenCalledWith(zshrc, expect.stringContaining('ANDROID_HOME'))
  })

  it("state: 이번 실행에 SDK를 부트스트랩하면 'created'", async () => {
    setTTY(true)
    let installed = false
    mockExistsSync.mockImplementation((p) => {
      if (p === SDK_SDKMANAGER || p === SDK_ADB || p === SDK_SYSTEM_IMAGE || p === SDK_BUILD_TOOLS_DIR || p === SDK_AAPT) return installed
      if (p === SDK_AVDMANAGER || p === SDK_EMULATOR) return true
      return false
    })
    mockSpawnSync.mockImplementation((cmd, args) => {
      const a = Array.isArray(args) ? args : []
      if (typeof cmd === 'string' && cmd.includes('sdkmanager') && a.includes('cmdline-tools;latest')) {
        installed = true
        return okSpawn as never
      }
      if (cmd === SDK_EMULATOR && a.includes('-list-avds')) {
        return { ...okSpawn, stdout: 'tapflow-phone\n' } as never
      }
      return okSpawn as never
    })

    const results = await runSetupAndroid()
    expect(findStep(results, 'android sdk')?.state).toBe('created')
  })

  it("state: 이번 실행에 AVD를 생성하면 'created'", async () => {
    setTTY(true)
    mockSpawnSync.mockImplementation((cmd, args) => {
      const a = Array.isArray(args) ? args : []
      if (cmd === SDK_EMULATOR && a.includes('-list-avds')) {
        return { ...okSpawn, stdout: '' } as never
      }
      if (cmd === SDK_AVDMANAGER && a.includes('device')) {
        return {
          ...okSpawn,
          stdout: 'id: 0 or "pixel_5"\nid: 1 or "pixel_7"\nid: 2 or "pixel_7_pro"\nid: 3 or "pixel_c"\n',
        } as never
      }
      return okSpawn as never
    })

    const results = await runSetupAndroid()
    expect(findStep(results, 'avd')?.state).toBe('created')
  })
})

describe('runSetupIos', () => {
  const simctlBooted = JSON.stringify({
    devices: { 'iOS-18': [{ udid: 'AAA', name: 'iPhone 16 Pro', state: 'Booted' }] },
  })
  const simctlShutdown = JSON.stringify({
    devices: { 'iOS-18': [{ udid: 'BBB', name: 'iPhone 15', state: 'Shutdown' }] },
  })
  const simctlEmpty = JSON.stringify({ devices: {} })

  beforeEach(() => {
    vi.resetAllMocks()
    // CI runs this suite on Linux, where `runSetupIos` stops before its first step.
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    mockSpawnSync.mockReturnValue(okSpawn as never)
    mockConfirm.mockResolvedValue(true as never)
    mockText.mockResolvedValue('' as never)
    // 기본: 완전히 구성된 macOS (brew·Xcode·활성화·Booted 시뮬·넷필터 설치·활성·가동 중)
    //
    // 넷필터는 경로 모양으로 매칭한다 — 패키지 안 앱의 절대 경로는 node가 패키지를 어디서 찾느냐에
    // 달려 있어 테스트가 하드코딩할 값이 아니다.
    //
    // **가동 중까지가 "완전 구성"이다.** 버전 세 개가 맞아도 필터는 꺼져 있을 수 있고, 그 상태는
    // `systemextensionsctl`에 그대로 `[activated enabled]`로 남는다. heartbeat 파일이 그 차이를
    // 말하는 유일한 자리라서, 이 픽스처가 그것을 빠뜨리면 "완전 구성"이 아니다.
    mockExistsSync.mockImplementation((p) =>
      p === XCODE_APP || p === `${XCODE_APP}/Contents/Developer` || String(p).includes('TapflowNetFilter.app') || p === FILTER_STATE_FILE)
    mockReadFileSync.mockImplementation((p) => (p === FILTER_STATE_FILE
      ? JSON.stringify({ at: Math.floor(Date.now() / 1000), pulseSeconds: 5 }) as never
      : '' as never))
    // `defaults read …/Info.plist` 와 `systemextensionsctl list`. 둘 다 읽기이므로 exec 계열이고,
    // 그래서 아래 "부작용 없음"(spawnSync 미호출) 단언이 넷필터 때문에 깨지지 않는다.
    mockExecFileSync.mockImplementation((cmd) => {
      if (String(cmd).endsWith('/defaults')) return `${NET_FILTER_VERSION}\n` as never
      if (String(cmd).endsWith('/systemextensionsctl')) return activatedListing(NET_FILTER_VERSION) as never
      return '' as never
    })
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === 'xcode-select -p') return '/Applications/Xcode.app/Contents/Developer\n'
      if (c === 'xcodebuild -version') return 'Xcode 26.5\n'
      if (c.includes('simctl list devices')) return simctlBooted
      return ''
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    setTTY(undefined)
  })

  it.each(['linux', 'win32'] as const)('says iOS needs a Mac on %s, and asks and runs nothing', async (platform) => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue(platform)
    // A bare machine and a terminal: what would otherwise be offered Homebrew and the App Store.
    setTTY(true)
    mockExistsSync.mockReturnValue(false)
    mockExecSync.mockImplementation(() => { throw new Error('not found') })

    const results = await runSetupIos()
    expect(results).toEqual([{ label: 'iOS', ok: false, warn: true, detail: 'iOS testing requires macOS.' }])
    expect(mockConfirm).not.toHaveBeenCalled()
    expect(mockText).not.toHaveBeenCalled()
    expect(mockSpawnSync).not.toHaveBeenCalled()
  })

  it('Xcode 설치돼 있으면 ok', async () => {
    const results = await runSetupIos()
    expect(findStep(results, 'xcode')?.ok).toBe(true)
  })

  it.each(NON_INTERACTIVE)('Xcode 미설치 + 비대화형(%s)이면 warn + App Store 링크', async (_shape, notATerminal) => {
    notATerminal()
    mockExistsSync.mockReturnValue(false)

    const results = await runSetupIos()
    const xcode = findStep(results, 'xcode')
    expect(xcode?.warn).toBe(true)
    expect(xcode?.detail).toContain('apps.apple.com')
    expect(mockText).not.toHaveBeenCalled()
  })

  it('Xcode 미설치 + TTY → App Store 열고 재확인 후 설치되면 ok', async () => {
    setTTY(true)
    // Xcode appears once the App Store has been opened. Keyed to that event rather than to a count
    // of existsSync calls, because finding Xcode checks the same path more than once.
    let installed = false
    mockSpawnSync.mockImplementation(((cmd: string) => {
      if (cmd === 'open') installed = true
      return okSpawn
    }) as never)
    mockExistsSync.mockImplementation((p) => installed && String(p).startsWith(XCODE_APP))

    const results = await runSetupIos()
    expect(mockText).toHaveBeenCalled()
    expect(mockSpawnSync).toHaveBeenCalledWith('open', [expect.stringContaining('apps.apple.com')], expect.anything())
    expect(findStep(results, 'xcode')?.ok).toBe(true)
  })

  it('active dir이 CommandLineTools면 활성화 단계 warn + xcode-select 안내', async () => {
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === 'xcode-select -p') return '/Library/Developer/CommandLineTools\n'
      if (c.includes('simctl list devices')) return simctlBooted
      return ''
    })

    const results = await runSetupIos()
    const act = results.find((r) => r.detail?.includes('xcode-select -s'))
    expect(act?.warn).toBe(true)
  })

  it('디바이스가 있으면 부팅하지 않고 ready', async () => {
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === 'xcode-select -p') return '/Applications/Xcode.app/Contents/Developer\n'
      if (c === 'xcodebuild -version') return 'Xcode 26.5\n'
      if (c.includes('simctl list devices')) return simctlShutdown // 미부팅 디바이스 존재
      return ''
    })

    const results = await runSetupIos()
    expect(findStep(results, 'simulator')?.ok).toBe(true)
    expect(mockSpawnSync).not.toHaveBeenCalledWith('xcrun', expect.anything(), expect.anything())
  })

  it('사용 가능한 시뮬레이터가 없으면 비대화형에서 warn', async () => {
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === 'xcode-select -p') return '/Applications/Xcode.app/Contents/Developer\n'
      if (c === 'xcodebuild -version') return 'Xcode 26.5\n'
      if (c.includes('simctl list devices')) return simctlEmpty
      return ''
    })

    const results = await runSetupIos()
    expect(findStep(results, 'simulator')?.warn).toBe(true)
  })

  it('active dir이 CommandLineTools + TTY + 수락 시 sudo xcode-select 직접 실행', async () => {
    setTTY(true)
    mockConfirm.mockResolvedValue(true as never)
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === 'xcode-select -p') return '/Library/Developer/CommandLineTools\n'
      if (c === 'xcodebuild -version') return 'Xcode 26.5\n'
      if (c.includes('simctl list devices')) return simctlBooted
      return ''
    })

    const results = await runSetupIos()
    expect(mockSpawnSync).toHaveBeenCalledWith(
      'sudo',
      ['xcode-select', '-s', '/Applications/Xcode.app/Contents/Developer'],
      expect.anything(),
    )
    expect(findStep(results, 'xcode ready')?.ok).toBe(true)
  })

  it('accepts a selected Xcode under a versioned name without asking for sudo', async () => {
    setTTY(true)
    mockExistsSync.mockImplementation((p) =>
      String(p).startsWith('/Applications/Xcode-27.0.0.app') || String(p).includes('TapflowNetFilter.app') || p === FILTER_STATE_FILE)
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === 'xcode-select -p') return '/Applications/Xcode-27.0.0.app/Contents/Developer\n'
      if (c === 'xcodebuild -version') return 'Xcode 27.0\n'
      if (c.includes('simctl list devices')) return simctlBooted
      return ''
    })

    const results = await runSetupIos()
    expect(findStep(results, 'xcode installed')?.ok).toBe(true)
    expect(findStep(results, 'xcode ready')).toMatchObject({ ok: true, state: 'found' })
    expect(mockSpawnSync).not.toHaveBeenCalledWith('sudo', expect.arrayContaining(['xcode-select']), expect.anything())
  })

  it('selects a versioned Xcode when only the Command Line Tools are selected', async () => {
    setTTY(true)
    mockConfirm.mockResolvedValue(true as never)
    mockExistsSync.mockImplementation((p) =>
      String(p).startsWith('/Applications/Xcode-27.0.0.app') || String(p).includes('TapflowNetFilter.app') || p === FILTER_STATE_FILE)
    mockReaddirSync.mockImplementation(((dir: string) => (dir === '/Applications' ? ['Xcode-27.0.0.app'] : [])) as never)
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === 'xcode-select -p') return '/Library/Developer/CommandLineTools\n'
      if (c === 'xcodebuild -version') return 'Xcode 27.0\n'
      if (c.includes('simctl list devices')) return simctlBooted
      return ''
    })

    await runSetupIos()
    expect(mockSpawnSync).toHaveBeenCalledWith(
      'sudo',
      ['xcode-select', '-s', '/Applications/Xcode-27.0.0.app/Contents/Developer'],
      expect.anything(),
    )
  })

  it('시뮬 디바이스 없음 + TTY + 수락 시 xcodebuild -downloadPlatform 실행', async () => {
    setTTY(true)
    mockConfirm.mockResolvedValue(true as never)
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === 'xcode-select -p') return '/Applications/Xcode.app/Contents/Developer\n'
      if (c === 'xcodebuild -version') return 'Xcode 26.5\n'
      if (c.includes('simctl list devices')) return simctlEmpty
      return ''
    })

    await runSetupIos()
    expect(mockSpawnSync).toHaveBeenCalledWith('xcodebuild', ['-downloadPlatform', 'iOS'], expect.anything())
  })

  it('멱등 — 완전 구성 머신은 전부 ok, 부작용 없음', async () => {
    const results = await runSetupIos()
    expect(results.filter((r) => !r.ok).map((r) => [r.label, r.detail])).toEqual([])
    expect(mockSpawnSync).not.toHaveBeenCalled()
  })

  // #807. The guards below read stdout alone, so a run with stdin at `/dev/null` walked into each
  // of these prompts and stopped there — and because the prompt never settles, the process left the
  // event loop at exit 0: no results list, no `SETUP INCOMPLETE` banner, and nothing to say which
  // step it died on.
  it.each(NON_INTERACTIVE)('오디오 권한을 묻지 않고, 뒤 단계까지 보고한다 (%s)', async (_shape, notATerminal) => {
    // **The step the issue is named for.** It prompts on every macOS 14.2+ run whose output is a
    // terminal, so a Mac that is already set up reaches it — and it runs before the network filter,
    // which is why one unanswerable question took the whole rest of the run with it.
    notATerminal()

    const results = await runSetupIos()
    expect(mockConfirm).not.toHaveBeenCalled()
    expect(findStep(results, 'audio permission')?.detail).toContain('agent start')
    // The step behind it, reported — the half a silent exit 0 swallowed.
    expect(findStep(results, 'network filter')?.ok).toBe(true)
  })

  it.each(NON_INTERACTIVE)('넷필터 미설치면 설치를 묻지 않는다 (%s)', async (_shape, notATerminal) => {
    notATerminal()
    // No `TapflowNetFilter.app` and no heartbeat: the step falls past its own no-op check.
    mockExistsSync.mockImplementation((path) => path === XCODE_APP || path === `${XCODE_APP}/Contents/Developer`)

    const results = await runSetupIos()
    expect(mockConfirm).not.toHaveBeenCalled()
    const filter = findStep(results, 'network filter')
    // **`ok`, and not only `warn`.** `netFilterSkipped()` — asked, and declined — carries the same
    // `warn: true` and the same `migrate net-filter` in its detail. `ok` is the only field that
    // separates the two, and it is the field `SETUP INCOMPLETE` is made of.
    expect(filter?.ok).toBe(false)
    expect(filter?.warn).toBe(true)
    expect(filter?.detail).toContain('migrate net-filter')
  })

  it('넷필터 설치를 거절하면 pending이 아니다 — 묻고 받은 아니오는 해결이다', async () => {
    // **The other side of the case above, and the one that had no test at all.** Declining returns
    // `warn` while still `ok`, so the run ends `SETUP COMPLETE` at exit 0, while the non-interactive
    // branch returns `ok: false` and exits 1. That asymmetry is deliberate — asked and declined is a
    // resolved question, never asked is not — but v0.23.0's release note said the opposite of it in
    // three places, and nothing here contradicted them: no decline path in this file was asserted,
    // for this install or any other. `ok` is the only field `SETUP INCOMPLETE` is made of.
    setTTY(true)
    mockConfirm.mockResolvedValue(false as never)
    mockExistsSync.mockImplementation((path) => path === XCODE_APP || path === `${XCODE_APP}/Contents/Developer`)

    const results = await runSetupIos()
    expect(mockConfirm).toHaveBeenCalled()
    const declined = findStep(results, 'network filter')
    expect(declined?.ok).toBe(true)
    expect(declined?.warn).toBe(true)
    expect(declined?.detail).toContain('migrate net-filter')
  })

  it.each(NON_INTERACTIVE)('시뮬 런타임 없으면 다운로드를 묻지 않는다 (%s)', async (_shape, notATerminal) => {
    notATerminal()
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === 'xcode-select -p') return '/Applications/Xcode.app/Contents/Developer\n'
      if (c === 'xcodebuild -version') return 'Xcode 26.5\n'
      if (c.includes('simctl list devices')) return simctlEmpty
      return ''
    })

    const results = await runSetupIos()
    expect(mockConfirm).not.toHaveBeenCalled()
    expect(mockSpawnSync).not.toHaveBeenCalledWith('xcodebuild', ['-downloadPlatform', 'iOS'], expect.anything())
    expect(findStep(results, 'simulator')?.ok).toBe(false)
    expect(findStep(results, 'simulator')?.warn).toBe(true)
  })

  // The two sudo steps had no non-interactive test of their own in either shape — the fixture is a
  // Mac whose Xcode is already selected and licensed, so nothing reached them. Both ask through
  // `runSudo`, so the question is what to assert.
  it.each(NON_INTERACTIVE)('active developer dir이 Xcode가 아니어도 sudo를 묻지 않는다 (%s)', async (_shape, notATerminal) => {
    notATerminal()
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === 'xcode-select -p') return '/Library/Developer/CommandLineTools\n'
      if (c === 'xcodebuild -version') return 'Xcode 26.5\n'
      if (c.includes('simctl list devices')) return simctlBooted
      return ''
    })

    const results = await runSetupIos()
    expect(mockConfirm).not.toHaveBeenCalled()
    expect(mockSpawnSync).not.toHaveBeenCalledWith('sudo', expect.arrayContaining(['xcode-select']), expect.anything())
    expect(findStep(results, 'command-line tools')?.ok).toBe(false)
    expect(findStep(results, 'command-line tools')?.detail).toContain('xcode-select -s')
  })

  it.each(NON_INTERACTIVE)('Xcode 라이선스가 안 끝났어도 sudo를 묻지 않는다 (%s)', async (_shape, notATerminal) => {
    notATerminal()
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === 'xcode-select -p') return '/Applications/Xcode.app/Contents/Developer\n'
      if (c === 'xcodebuild -version') throw new Error('license not accepted')
      if (c.includes('simctl list devices')) return simctlBooted
      return ''
    })

    const results = await runSetupIos()
    expect(mockConfirm).not.toHaveBeenCalled()
    expect(mockSpawnSync).not.toHaveBeenCalledWith('sudo', expect.arrayContaining(['xcodebuild']), expect.anything())
    expect(findStep(results, 'xcode setup')?.ok).toBe(false)
    expect(findStep(results, 'xcode setup')?.detail).toContain('-license accept')
  })

  it('필터가 꺼져 있으면 버전이 다 맞아도 found로 넘기지 않는다', async () => {
    // 이 단계는 설치 루틴을 부르기 전에 자기 판정으로 빠져나간다. 그 판정이 버전만 보던 동안,
    // disable 다음 install 전에 끊긴 맥은 여기서 영구히 found였다 — 그 맥을 고칠 유일한 실행이
    // 아무것도 안 하기로 결정하는 자리였다.
    setTTY(false)
    mockExistsSync.mockImplementation((p) =>
      p === XCODE_APP || p === `${XCODE_APP}/Contents/Developer` || String(p).includes('TapflowNetFilter.app'))
    const results = await runSetupIos()
    const step = results.find((r) => r.label === 'Network filter')
    expect(step?.state, '꺼진 필터를 found로 보고했다').not.toBe('found')
  })

  // issue #326: iOS 단계도 found / created / repaired를 구분한다.
  it("state: 완전 구성 macOS는 'found' (xcode/simulator)", async () => {
    const results = await runSetupIos()
    expect(findStep(results, 'xcode installed')?.state).toBe('found')
    expect(findStep(results, 'simulator')?.state).toBe('found')
  })

  it("state: 시뮬 런타임을 이번에 설치하면 'created'", async () => {
    setTTY(true)
    mockConfirm.mockResolvedValue(true as never)
    let hasDevice = false
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === 'xcode-select -p') return '/Applications/Xcode.app/Contents/Developer\n'
      if (c === 'xcodebuild -version') return 'Xcode 26.5\n'
      if (c.includes('simctl list devices')) return hasDevice ? simctlBooted : simctlEmpty
      return ''
    })
    mockSpawnSync.mockImplementation((cmd, args) => {
      const a = Array.isArray(args) ? args : []
      if (cmd === 'xcodebuild' && a.includes('-downloadPlatform')) {
        hasDevice = true
        return okSpawn as never
      }
      return okSpawn as never
    })

    const results = await runSetupIos()
    expect(findStep(results, 'simulator')?.state).toBe('created')
  })

  it("state: 활성화를 sudo로 고치면 'repaired'", async () => {
    setTTY(true)
    mockConfirm.mockResolvedValue(true as never)
    // active dir이 CommandLineTools라 xcode-select -s로 고쳐야 하는 상태
    mockExecSync.mockImplementation((cmd) => {
      const c = cmd as string
      if (c === 'which brew') return '/opt/homebrew/bin/brew\n'
      if (c === 'xcode-select -p') return '/Library/Developer/CommandLineTools\n'
      if (c === 'xcodebuild -version') return 'Xcode 26.5\n'
      if (c.includes('simctl list devices')) return simctlBooted
      return ''
    })

    const results = await runSetupIos()
    const ready = findStep(results, 'xcode ready')
    expect(ready?.ok).toBe(true)
    expect(ready?.state).toBe('repaired')
  })
})
