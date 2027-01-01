import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DeviceLean } from '../DeviceLean'
import { LEAN_MARKER_PATH, LEAN_PACKAGES } from '../LeanPackages'

// Which device is reached, and what stops when its boot is overtaken. What is disabled and put back is held in
// `LeanPackages.test.ts`.

const SERIAL = 'emulator-5554'
const [FIRST] = LEAN_PACKAGES

function setup(lean: boolean) {
  const world = { serial: SERIAL as string | undefined, enabled: new Set<string>(['android', ...LEAN_PACKAGES]), disabled: new Set<string>(), marker: null as string | null }
  const asked: string[] = []
  /** Whether the boot has been overtaken, and the command after which it is. */
  const boot = { stale: false, overtakenAfter: undefined as string | undefined }
  const did = (what: string) => { asked.push(what); if (what === boot.overtakenAfter) boot.stale = true }
  const adb = {
    getSerial: vi.fn((_deviceId: string) => world.serial),
    packageStates: vi.fn(async (_serial: string) => { did('list'); return { enabled: new Set(world.enabled), disabled: new Set(world.disabled) } }),
    setPackageEnabled: vi.fn(async (_serial: string, pkg: string, on: boolean) => {
      ;(on ? world.disabled : world.enabled).delete(pkg)
      ;(on ? world.enabled : world.disabled).add(pkg)
      did(`${on ? 'enable' : 'disable'} ${pkg}`)
    }),
    readDeviceFile: vi.fn(async (_serial: string, _path: string) => { did('read'); return world.marker }),
    writeDeviceFile: vi.fn(async (_serial: string, _path: string, content: string) => { world.marker = content; did('write') }),
    removeDeviceFile: vi.fn(async (_serial: string, _path: string) => { world.marker = null; did('remove') }),
  }
  const device = new DeviceLean(lean, adb)
  return { world, adb, asked, boot, reconcile: (launched = true) => device.reconcile('d1', () => boot.stale, launched) }
}
const marker = (restoring?: true) => JSON.stringify({ prior: Object.fromEntries(LEAN_PACKAGES.map((p) => [p, 'enabled'])), ...(restoring ? { restoring } : {}) })

describe('DeviceLean', () => {
  let warn: ReturnType<typeof vi.spyOn>, log: ReturnType<typeof vi.spyOn>
  const warned = () => warn.mock.calls.flat().join(' ')
  const logged = () => log.mock.calls.flat().join(' ')
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); log = vi.spyOn(console, 'log').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  it('disables the packages of the device that booted, recorded first, and says so', async () => {
    const s = setup(true)
    await s.reconcile()
    expect(s.adb.getSerial).toHaveBeenCalledWith('d1')
    expect(s.asked).toEqual(['list', 'read', 'write', 'read', ...LEAN_PACKAGES.map((p) => `disable ${p}`)])
    for (const ask of [s.adb.packageStates, s.adb.readDeviceFile, s.adb.writeDeviceFile, s.adb.setPackageEnabled]) expect(ask.mock.calls.every(([serial]) => serial === SERIAL)).toBe(true)
    expect(s.adb.readDeviceFile).toHaveBeenCalledWith(SERIAL, LEAN_MARKER_PATH)
    expect(s.adb.writeDeviceFile).toHaveBeenCalledWith(SERIAL, LEAN_MARKER_PATH, marker())
    expect(logged()).toContain(`disabled ${LEAN_PACKAGES.length} app(s)`)
  })

  it('puts them back when the setting is off, and drops the record at the boot that finds them back', async () => {
    const s = setup(false)
    s.world.marker = marker()
    for (const p of LEAN_PACKAGES) { s.world.enabled.delete(p); s.world.disabled.add(p) }
    await s.reconcile()
    expect([...s.world.disabled]).toEqual([])
    expect(s.world.marker).toBe(marker(true))
    await s.reconcile()
    expect(s.adb.removeDeviceFile).toHaveBeenCalledWith(SERIAL, LEAN_MARKER_PATH)
    expect(s.world.marker).toBeNull()
  })

  it('leaves a device it did not launch alone', async () => {
    const s = setup(true)
    await s.reconcile(false)
    expect(s.asked).toEqual([])
  })

  it('does nothing, and says nothing, for a device that is not there', async () => {
    const s = setup(true)
    s.world.serial = undefined
    await s.reconcile()
    expect(s.asked).toEqual([])
    expect(warned() + logged()).toBe('')
  })

  describe('a boot overtaken', () => {
    it('before it starts asks the device nothing', async () => {
      const s = setup(true)
      s.boot.stale = true
      await s.reconcile()
      expect(s.asked).toEqual([])
      expect(warned() + logged()).toBe('')
    })

    it.each([
      ['before the record is written', 'list', ['list', 'read']],
      ['before anything is disabled', 'write', ['list', 'read', 'write', 'read']],
      ['between two packages', `disable ${FIRST}`, ['list', 'read', 'write', 'read', `disable ${FIRST}`]],
    ])('%s writes nothing more, and the next boot finishes it', async (_when, after, asked) => {
      const s = setup(true)
      s.boot.overtakenAfter = after
      await s.reconcile()
      expect(s.asked).toEqual(asked)
      expect(warned()).toContain('not reconciled this boot, will try again at the next: the boot was superseded')
      Object.assign(s.boot, { stale: false, overtakenAfter: undefined })
      await s.reconcile()
      expect([...s.world.disabled].sort()).toEqual([...LEAN_PACKAGES].sort())
    })

    it('before the record is dropped keeps it', async () => {
      const s = setup(false)
      s.world.marker = marker(true)
      s.boot.overtakenAfter = 'list'
      await s.reconcile()
      expect(s.world.marker).toBe(marker(true))
      expect(warned()).toContain('the boot was superseded')
    })
  })

  it('does not reject when the device cannot answer', async () => {
    const s = setup(true)
    s.adb.packageStates.mockRejectedValue(new Error('device offline'))
    await s.reconcile()
    expect(warned()).toContain('will try again at the next: device offline')
  })
})
