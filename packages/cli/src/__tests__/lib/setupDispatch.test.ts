import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@tapflowio/ios-agent', () => ({ isAudioSupported: vi.fn(() => false), requestAudioPermission: vi.fn() }))
vi.mock('../../lib/setup-android-windows.js', () => ({
  runSetupAndroidWindows: vi.fn(async () => [{ label: 'windows path', ok: true }]),
  realWindowsDeps: vi.fn(() => ({ fake: true })),
}))
vi.mock('../../lib/setup-android-linux.js', () => ({
  runSetupAndroidLinux: vi.fn(async () => [{ label: 'linux path', ok: true }]),
  realLinuxDeps: vi.fn(() => ({ fake: true })),
}))

import { runSetupAndroid } from '../../lib/setup.js'
import { runSetupAndroidWindows, realWindowsDeps } from '../../lib/setup-android-windows.js'
import { runSetupAndroidLinux, realLinuxDeps } from '../../lib/setup-android-linux.js'

describe('runSetupAndroid on Windows', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.restoreAllMocks())

  it('takes the Windows path instead of Homebrew', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    expect(await runSetupAndroid()).toEqual([{ label: 'windows path', ok: true }])
    expect(runSetupAndroidWindows).toHaveBeenCalledOnce()
    expect(realWindowsDeps).toHaveBeenLastCalledWith()
    expect(runSetupAndroidLinux).not.toHaveBeenCalled()
  })
})

describe('runSetupAndroid on Linux', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.restoreAllMocks())

  it('takes the Linux path instead of Homebrew', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    expect(await runSetupAndroid()).toEqual([{ label: 'linux path', ok: true }])
    expect(runSetupAndroidLinux).toHaveBeenCalledOnce()
    expect(realLinuxDeps).toHaveBeenLastCalledWith()
    expect(runSetupAndroidWindows).not.toHaveBeenCalled()
  })
})
