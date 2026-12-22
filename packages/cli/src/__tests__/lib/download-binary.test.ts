import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'events'

vi.mock('fs', () => ({
  default: {
    existsSync: vi.fn(),
    mkdirSync: vi.fn(),
    chmodSync: vi.fn(),
    renameSync: vi.fn(),
    unlinkSync: vi.fn(),
    createWriteStream: vi.fn(),
  },
}))
vi.mock('child_process', () => ({ spawn: vi.fn() }))
vi.mock('os', () => ({ default: { homedir: () => '/home/user' } }))

import fs from 'fs'
import { spawn } from 'child_process'
import { cachedBinaryPath, downloadBinary, extractZip, RATHOLE_VERSION, releaseUrl, resolveRatholeTarget } from '../../lib/download-binary.js'

const mockSpawnProc = (exitCode = 0) => {
  const proc = new EventEmitter()
  Object.assign(proc, { stderr: new EventEmitter() })
  setTimeout(() => proc.emit('exit', exitCode), 0)
  return proc
}

describe('resolveRatholeTarget', () => {
  it.each([
    ['darwin', 'arm64', { platform: 'darwin', arch: 'arm64' }],
    ['darwin', 'x64', { platform: 'darwin', arch: 'x64' }],
    ['linux', 'x64', { platform: 'linux', arch: 'x64' }],
    ['linux', 'x86_64', { platform: 'linux', arch: 'x64' }],
    ['linux', 'amd64', { platform: 'linux', arch: 'x64' }],
    ['linux', 'arm64', { platform: 'linux', arch: 'arm64' }],
    ['linux', 'aarch64', { platform: 'linux', arch: 'arm64' }],
  ] as const)('normalizes %s/%s', (platform, arch, expected) => {
    expect(resolveRatholeTarget(platform, arch)).toEqual(expected)
  })

  it.each(['win32', 'freebsd'])('rejects unsupported platform %s', (platform) => {
    expect(() => resolveRatholeTarget(platform, 'x64')).toThrow(/only supported on macOS and Linux/)
  })

  it.each([
    ['linux', 'ia32'],
    ['linux', 'armv7l'],
    ['linux', 'riscv64'],
    ['darwin', 'ia32'],
  ] as const)('rejects unsupported arch %s/%s', (platform, arch) => {
    expect(() => resolveRatholeTarget(platform, arch)).toThrow(/Unsupported architecture/)
  })
})

describe('cachedBinaryPath', () => {
  it('darwin arm64', () => {
    expect(cachedBinaryPath('darwin', 'arm64')).toBe('/home/user/.tapflow/bin/rathole-darwin-arm64')
  })
  it('darwin x64', () => {
    expect(cachedBinaryPath('darwin', 'x64')).toBe('/home/user/.tapflow/bin/rathole-darwin-x64')
  })
  it('linux x86_64 and x64 share the same cached path', () => {
    expect(cachedBinaryPath('linux', 'x86_64')).toBe('/home/user/.tapflow/bin/rathole-linux-x86_64')
    expect(cachedBinaryPath('linux', 'x64')).toBe('/home/user/.tapflow/bin/rathole-linux-x86_64')
  })
  it('linux aarch64 and arm64 share the same cached path', () => {
    expect(cachedBinaryPath('linux', 'aarch64')).toBe('/home/user/.tapflow/bin/rathole-linux-aarch64')
    expect(cachedBinaryPath('linux', 'arm64')).toBe('/home/user/.tapflow/bin/rathole-linux-aarch64')
  })
  it('throws on unsupported platform or architecture', () => {
    expect(() => cachedBinaryPath('win32', 'x64')).toThrow(/only supported on macOS and Linux/)
    expect(() => cachedBinaryPath('linux', 'riscv64')).toThrow(/Unsupported architecture/)
  })
})

describe('releaseUrl', () => {
  const base = `https://github.com/rathole-org/rathole/releases/download/${RATHOLE_VERSION}`

  it.each([
    ['darwin', 'arm64', `${base}/rathole-x86_64-apple-darwin.zip`],
    ['darwin', 'x64', `${base}/rathole-x86_64-apple-darwin.zip`],
    ['linux', 'x64', `${base}/rathole-x86_64-unknown-linux-gnu.zip`],
    ['linux', 'x86_64', `${base}/rathole-x86_64-unknown-linux-gnu.zip`],
    ['linux', 'arm64', `${base}/rathole-aarch64-unknown-linux-musl.zip`],
    ['linux', 'aarch64', `${base}/rathole-aarch64-unknown-linux-musl.zip`],
  ] as const)('selects the v0.5.0 release asset for %s/%s', (platform, arch, expected) => {
    expect(releaseUrl(platform, arch)).toBe(expected)
  })

  it('rejects unsupported platform or architecture', () => {
    expect(() => releaseUrl('win32', 'x64')).toThrow(/only supported on macOS and Linux/)
    expect(() => releaseUrl('linux', 'armv7l')).toThrow(/Unsupported architecture/)
  })
})

describe('RATHOLE_VERSION', () => {
  it('버전 상수가 정의됨', () => {
    expect(RATHOLE_VERSION).toMatch(/^v\d+\.\d+\.\d+$/)
  })
})

describe('downloadBinary', () => {
  beforeEach(() => vi.resetAllMocks())
  afterEach(() => vi.restoreAllMocks())

  it.each([
    ['darwin', 'arm64', '/home/user/.tapflow/bin/rathole-darwin-arm64'],
    ['linux', 'x64', '/home/user/.tapflow/bin/rathole-linux-x86_64'],
    ['linux', 'arm64', '/home/user/.tapflow/bin/rathole-linux-aarch64'],
  ] as const)('캐시 있으면 다운로드 없이 경로 반환 (%s/%s)', async (platform, arch, expected) => {
    vi.mocked(fs.existsSync).mockReturnValue(true)
    const p = await downloadBinary(platform, arch)
    expect(p).toBe(expected)
    expect(spawn).not.toHaveBeenCalled()
  })

  it('rejects unsupported platform or architecture before touching the filesystem', async () => {
    vi.mocked(fs.existsSync).mockReturnValue(true)
    await expect(downloadBinary('win32', 'x64')).rejects.toThrow(/only supported on macOS and Linux/)
    await expect(downloadBinary('linux', 'riscv64')).rejects.toThrow(/Unsupported architecture/)
    expect(fs.existsSync).not.toHaveBeenCalled()
  })
})

describe('extractZip', () => {
  beforeEach(() => vi.resetAllMocks())
  afterEach(() => vi.restoreAllMocks())

  it('unzip spawn 호출 후 경로 반환', async () => {
    vi.mocked(spawn).mockReturnValue(mockSpawnProc(0) as never)
    const result = await extractZip('/tmp/rathole.zip', '/home/user/.tapflow/bin/rathole-darwin-arm64')
    expect(spawn).toHaveBeenCalledWith('unzip', ['-o', '-j', '/tmp/rathole.zip', 'rathole', '-d', '/home/user/.tapflow/bin'])
    expect(result).toBe('/home/user/.tapflow/bin/rathole-darwin-arm64')
  })

  it('unzip 성공 후 rename + chmod 호출', async () => {
    vi.mocked(spawn).mockReturnValue(mockSpawnProc(0) as never)
    await extractZip('/tmp/rathole.zip', '/home/user/.tapflow/bin/rathole-darwin-arm64')
    expect(fs.renameSync).toHaveBeenCalledWith(
      '/home/user/.tapflow/bin/rathole',
      '/home/user/.tapflow/bin/rathole-darwin-arm64'
    )
    expect(fs.chmodSync).toHaveBeenCalledWith('/home/user/.tapflow/bin/rathole-darwin-arm64', 0o755)
  })

  it('unzip 실패 시 에러', async () => {
    vi.mocked(spawn).mockReturnValue(mockSpawnProc(1) as never)
    await expect(extractZip('/tmp/rathole.zip', '/tmp/out')).rejects.toThrow(/unzip/)
  })

  it('rejects with an actionable message when unzip is not installed', async () => {
    const proc = new EventEmitter()
    Object.assign(proc, { stderr: new EventEmitter() })
    setTimeout(() => {
      const err = Object.assign(new Error('spawn unzip ENOENT'), { code: 'ENOENT' })
      proc.emit('error', err)
    }, 0)
    vi.mocked(spawn).mockReturnValue(proc as never)
    await expect(extractZip('/tmp/rathole.zip', '/tmp/out')).rejects.toThrow(/unzip is required/)
  })
})
