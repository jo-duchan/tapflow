import fs from 'fs'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadBuild } from '@tapflowio/agent-core'
import { StorageFullError } from '../AdbWrapper'
import { BuildInstaller } from '../BuildInstaller'
import { LEAN_PACKAGES } from '../LeanPackages'

vi.mock('@tapflowio/agent-core', async (importOriginal) => ({ ...(await importOriginal<typeof import('@tapflowio/agent-core')>()), downloadBuild: vi.fn() }))

// What a build goes through on its way to a device, on a made-up adb. Over the relay: `AndroidAgent.test.ts`; the retries and
// what is rolled back: `StorageReclaim.test.ts`; the download itself: agent-core.

const SERIAL = 'emulator-5554'
const PATH = '/relay/uploads/1789-abc'
const TICKET = { buildTicket: 't1', buildName: 'App.apk', buildBytes: 5 }

function setup() {
  const log: string[] = []
  const state = { relayUrl: 'ws://relay' as string | null, owned: true, seq: 0 }
  const installs: Array<() => void> = []
  const adb = {
    clearAppData: vi.fn(async (_serial: string, pkg: string) => { log.push(`clear ${pkg}`) }),
    installApp: vi.fn(async (_serial: string, apk: string) => { log.push(`install ${path.basename(apk)}`); installs.shift()?.() }),
    packageStates: vi.fn(async (_serial: string) => ({ enabled: new Set([LEAN_PACKAGES[0]!]), disabled: new Set([LEAN_PACKAGES[1]!]) })),
    hasSystemUpdates: vi.fn(async (_serial: string, _pkg: string) => true),
    uninstallSystemUpdates: vi.fn(async (_serial: string, pkg: string) => { log.push(`roll back ${pkg}`) }),
  }
  const device = { deviceId: 'avd:Pixel', boots: { staleAfterRestart: () => { const at = state.seq; return () => state.seq !== at } } }
  const builds = new BuildInstaller({ adb: adb as never, relayUrl: () => state.relayUrl, owns: (id) => state.owned && id === 'avd:Pixel' })
  const install = (build: Partial<Parameters<BuildInstaller['install']>[2]> = {}) => builds.install(device, SERIAL, { filePath: PATH, bundleId: null, ...build })
  return { log, state, installs, adb, device, builds, install }
}
const full = () => { throw new StorageFullError() }

describe('BuildInstaller', () => {
  /** Where the download was put, and what it held when the install ran. */
  let dest: string | undefined
  beforeEach(() => {
    dest = undefined
    vi.mocked(downloadBuild).mockReset().mockImplementation(async ({ destPath }) => { dest = destPath; fs.writeFileSync(destPath, 'bytes') })
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })
  afterEach(() => { vi.restoreAllMocks() })

  it.each([
    ['no ticket came', {}, 'ws://relay'],
    ['there is no relay to redeem it at', TICKET, null],
  ])("opens the relay's own path when %s", async (_why, build, relayUrl) => {
    const s = setup()
    s.state.relayUrl = relayUrl
    await s.install({ ...build, bundleId: 'com.a' })
    expect(downloadBuild).not.toHaveBeenCalled()
    expect(s.adb.clearAppData).toHaveBeenCalledWith(SERIAL, 'com.a')
    expect(s.adb.installApp).toHaveBeenCalledWith(SERIAL, PATH)
    expect(s.log).toEqual(['clear com.a', 'install 1789-abc'])
  })

  it('fetches a ticketed build under its own name, installs that, and leaves no copy', async () => {
    const s = setup()
    let held: string | undefined
    s.installs.push(() => { held = fs.readFileSync(dest!, 'utf8') })
    await s.install(TICKET)
    expect(downloadBuild).toHaveBeenCalledWith({ relayUrl: 'ws://relay', ticket: 't1', destPath: dest, expectedBytes: 5 })
    expect(path.basename(dest!)).toBe('App.apk')
    expect(s.adb.installApp).toHaveBeenCalledWith(SERIAL, dest)
    expect(held).toBe('bytes')
    expect(fs.existsSync(path.dirname(dest!))).toBe(false)
    expect(s.adb.clearAppData).not.toHaveBeenCalled()
  })

  it('takes the name from the path when none came, and no folder a name asks for', async () => {
    const s = setup()
    await s.install({ buildTicket: 't1' })
    expect(path.basename(dest!)).toBe('1789-abc')
    expect(downloadBuild).toHaveBeenLastCalledWith(expect.objectContaining({ expectedBytes: 0 }))
    await s.install({ ...TICKET, buildName: '../../evil.apk' })
    expect(path.basename(dest!)).toBe('evil.apk')
    expect(path.basename(path.dirname(dest!))).toMatch(/^tapflow-install-/)
  })

  it('keeps the data of the app there until the build is here', async () => {
    const s = setup()
    vi.mocked(downloadBuild).mockImplementation(async ({ destPath }) => { dest = destPath; throw new Error('ticket expired') })
    await expect(s.install({ ...TICKET, bundleId: 'com.a' })).rejects.toThrow('ticket expired')
    expect(s.log).toEqual([])
    expect(fs.existsSync(path.dirname(dest!))).toBe(false)
  })

  it.each([['its own path', {}], ['a download', TICKET]])('installs over an app whose data would not clear (%s)', async (_what, build) => {
    const s = setup()
    s.adb.clearAppData.mockRejectedValue(new Error('not installed'))
    await s.install({ ...build, bundleId: 'com.a' })
    expect(s.adb.clearAppData).toHaveBeenCalledWith(SERIAL, 'com.a')
    expect(s.adb.installApp).toHaveBeenCalledTimes(1)
  })

  it('leaves no copy of a build the device refused', async () => {
    const s = setup()
    s.installs.push(() => { throw new Error('INSTALL_FAILED') })
    await expect(s.install(TICKET)).rejects.toThrow('INSTALL_FAILED')
    expect(fs.existsSync(path.dirname(dest!))).toBe(false)
  })

  describe('a full device', () => {
    it('of its own has the updates of apps no test needs rolled back, disabled ones too', async () => {
      const s = setup()
      s.installs.push(full)
      await s.builds.place(s.device, SERIAL, '/tmp/App.apk')
      expect(s.log).toEqual(['install App.apk', `roll back ${LEAN_PACKAGES[0]}`, `roll back ${LEAN_PACKAGES[1]}`, 'install App.apk'])
      expect(s.adb.packageStates).toHaveBeenCalledWith(SERIAL)
      expect(s.adb.hasSystemUpdates).toHaveBeenCalledWith(SERIAL, LEAN_PACKAGES[0])
      expect(s.adb.uninstallSystemUpdates).toHaveBeenCalledWith(SERIAL, LEAN_PACKAGES[0])
    })

    it('has nothing rolled back when nothing there carries updates', async () => {
      const s = setup()
      s.adb.hasSystemUpdates.mockResolvedValue(false)
      s.installs.push(full)
      await expect(s.builds.place(s.device, SERIAL, '/tmp/App.apk')).rejects.toBeInstanceOf(StorageFullError)
      expect(s.adb.uninstallSystemUpdates).not.toHaveBeenCalled()
    })

    it('someone else started is left as it is', async () => {
      const s = setup()
      s.state.owned = false
      s.installs.push(full)
      await expect(s.install()).rejects.toBeInstanceOf(StorageFullError)
      expect(s.log).toEqual(['install 1789-abc'])
    })

    it('shut down or booted again since has nothing rolled back', async () => {
      const s = setup()
      s.installs.push(() => { s.state.seq++; full() })
      await expect(s.install()).rejects.toBeInstanceOf(StorageFullError)
      expect(s.adb.hasSystemUpdates).toHaveBeenCalled()
      expect(s.adb.uninstallSystemUpdates).not.toHaveBeenCalled()
    })
  })
})
