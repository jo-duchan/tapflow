import { describe, it, expect, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync, statSync, symlinkSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { AppAccessibility } from '../AppAccessibility'

// App accessibility for a recorded person (P1 of the record-time observation plan): on before the app launches, put
// back from a host marker, since the setting persists on the device and an agent that dies cannot restore it (#1162).
let root: string
afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }) })

function setup(device: boolean | null) {
  root = mkdtempSync(join(tmpdir(), 'app-ax-'))
  const state = { value: device }
  const host = {
    readAppAccessibility: vi.fn(async () => state.value),
    writeAppAccessibility: vi.fn(async (_u: string, v: boolean | null) => { state.value = v }),
  }
  const slept: number[] = []
  const sleep = vi.fn(async (ms: number) => { slept.push(ms) })
  return { ax: new AppAccessibility(host, join(root, 'markers'), sleep), host, state, slept }
}

describe('AppAccessibility', () => {
  it('turns it on and puts back what the device had, from the marker', async () => {
    for (const before of [false, null]) {
      const { ax, state } = setup(before)
      await ax.enable('UDID-1')
      expect(state.value).toBe(true)
      expect(ax.markedDevices()).toEqual(['UDID-1'])
      await ax.restore('UDID-1')
      expect(state.value).toBe(before)
      expect(ax.markedDevices()).toEqual([])
    }
  })

  it('leaves a device that already had it on alone, and restores nothing there', async () => {
    const { ax, host, state } = setup(true)
    await ax.enable('UDID-1')
    expect(host.writeAppAccessibility).not.toHaveBeenCalled()
    expect(ax.markedDevices()).toEqual([])
    await ax.restore('UDID-1')
    expect(state.value).toBe(true)
  })

  // A second recorded boot reads the device as on — its own doing — and must not take that as the prior value.
  it('keeps the first prior value across repeated enables', async () => {
    const { ax, host, state } = setup(false)
    await ax.enable('UDID-1')
    await ax.enable('UDID-1')
    expect(host.readAppAccessibility).toHaveBeenCalledTimes(1)
    await ax.restore('UDID-1')
    expect(state.value).toBe(false)
  })

  it('writes the marker before turning it on, private, so an agent that dies between them leaves something to undo', async () => {
    const { ax, host } = setup(false)
    host.writeAppAccessibility.mockImplementationOnce(async () => { throw new Error('agent died') })
    await expect(ax.enable('UDID-1')).rejects.toThrow('agent died')
    const marker = join(root, 'markers', 'UDID-1.json')
    expect(JSON.parse(readFileSync(marker, 'utf8'))).toEqual({ prior: false })
    expect(statSync(marker).mode & 0o777).toBe(0o600)
    expect(statSync(join(root, 'markers')).mode & 0o777).toBe(0o700)
  })

  it('keeps the marker when the restore fails, so the next one tries again', async () => {
    const { ax, host } = setup(false)
    await ax.enable('UDID-1')
    host.writeAppAccessibility.mockImplementationOnce(async () => { throw new Error('device gone') })
    await expect(ax.restore('UDID-1')).rejects.toThrow('device gone')
    expect(ax.markedDevices()).toEqual(['UDID-1'])
  })

  it('removes the key when the marker cannot be read', async () => {
    const { ax, host } = setup(false)
    await ax.enable('UDID-1')
    writeFileSync(join(root, 'markers', 'UDID-1.json'), 'not json')
    await ax.restore('UDID-1')
    expect(host.writeAppAccessibility).toHaveBeenLastCalledWith('UDID-1', null)
    expect(existsSync(join(root, 'markers', 'UDID-1.json'))).toBe(false)
  })

  it('refuses a device id that is not one, rather than naming a file with it', async () => {
    const { ax, host } = setup(false)
    await expect(ax.enable('../../etc/x')).rejects.toThrow('not a device id')
    expect(host.readAppAccessibility).not.toHaveBeenCalled()
  })

  // Correctness review: a shutdown's restore ran while the enable's write was still out, then the late write left the
  // setting on with no marker. One change at a time per device.
  it('puts a restore that arrives during an enable after it, so nothing is left on unmarked', async () => {
    const { ax, host, state } = setup(false)
    let finish!: () => void
    host.writeAppAccessibility.mockImplementationOnce(async (_u: string, v: boolean | null) => { await new Promise<void>((r) => { finish = r }); state.value = v })
    const enabling = ax.enable('UDID-1')
    await vi.waitFor(() => expect(host.writeAppAccessibility).toHaveBeenCalledTimes(1))
    const restoring = ax.restore('UDID-1')
    // Room for a restore that does not wait to write first: the race the order prevents.
    await new Promise((r) => setTimeout(r, 30))
    finish()
    await enabling
    await restoring
    expect(state.value).toBe(false)
    expect(ax.markedDevices()).toEqual([])
  })

  // Privacy review: /private/var/tmp is everyone's; a directory or temporary file another user planted is refused.
  it('refuses a marker directory that is a symlink, and never writes through a file left at the temporary name', async () => {
    const { host } = setup(false)
    const elsewhere = join(root, 'elsewhere')
    mkdirSync(elsewhere)
    symlinkSync(elsewhere, join(root, 'linked'))
    await expect(new AppAccessibility(host, join(root, 'linked')).enable('UDID-1')).rejects.toThrow('refusing')
    const markers = join(root, 'markers2')
    mkdirSync(markers, { mode: 0o700 })
    const victim = join(root, 'victim')
    writeFileSync(victim, 'keep')
    symlinkSync(victim, join(markers, 'UDID-1.json.tmp'))
    await new AppAccessibility(host, markers).enable('UDID-1')
    expect(readFileSync(victim, 'utf8')).toBe('keep')
    expect(JSON.parse(readFileSync(join(markers, 'UDID-1.json'), 'utf8'))).toEqual({ prior: false })
  })

  // CodeRabbit on #1166: a marker already in a planted directory skipped the directory check, on enable and restore.
  it('trusts no marker in a directory that is not ours: enable refuses, restore and the leftover sweep do nothing', async () => {
    const { host } = setup(false)
    const elsewhere = join(root, 'planted')
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, 'UDID-1.json'), JSON.stringify({ prior: true }))
    symlinkSync(elsewhere, join(root, 'linked'))
    const ax = new AppAccessibility(host, join(root, 'linked'))
    expect(ax.markedDevices()).toEqual([])
    await ax.restore('UDID-1')
    expect(host.writeAppAccessibility).not.toHaveBeenCalled()
    await expect(ax.enable('UDID-1')).rejects.toThrow('refusing')
    expect(host.writeAppAccessibility).not.toHaveBeenCalled()
  })

  it('lists nothing before any marker was written', () => {
    const { ax } = setup(false)
    expect(ax.markedDevices()).toEqual([])
  })

  // #1505: the XCUITest test session writes it off whenever a runner ends, whatever it was (measured, iOS 26.5).
  describe('kept on through a tree runner', () => {
    it('puts it back after a runner ends, waiting past the session\'s own write and checking again', async () => {
      const { ax, state, slept } = setup(false)
      await ax.boot('UDID-1', true)
      state.value = false
      const after = ax.afterRunner('UDID-1')
      await after
      expect(state.value).toBe(true)
      expect(slept).toEqual([1000, 1000])
      // A second off landing between the two checks is caught by the second.
      let reads = 0
      const { ax: ax2, host: host2, state: state2 } = setup(false)
      await ax2.boot('UDID-1', true)
      host2.readAppAccessibility.mockImplementation(async () => { reads++; if (reads === 2) state2.value = false; return state2.value })
      state2.value = false
      await ax2.afterRunner('UDID-1')
      expect(state2.value).toBe(true)
    })

    it('does nothing for a device tapflow does not want it on for', async () => {
      const { ax, host, slept } = setup(false)
      await ax.afterRunner('UDID-1')
      await ax.ensure('UDID-1')
      expect(host.readAppAccessibility).not.toHaveBeenCalled()
      expect(slept).toEqual([])
      await ax.boot('UDID-1', true)
      await ax.boot('UDID-1', false)
      host.readAppAccessibility.mockClear()
      await ax.afterRunner('UDID-1')
      expect(host.readAppAccessibility).not.toHaveBeenCalled()
    })

    it('turns it on before a launch when a runner left it off, and writes nothing when it is on', async () => {
      const { ax, host, state } = setup(false)
      await ax.boot('UDID-1', true)
      host.writeAppAccessibility.mockClear()
      await ax.ensure('UDID-1')
      expect(host.writeAppAccessibility).not.toHaveBeenCalled()
      state.value = false
      await ax.ensure('UDID-1')
      expect(state.value).toBe(true)
    })

    it('lets a launch go ahead when the setting cannot be read, and says so', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { ax, host } = setup(false)
      await ax.boot('UDID-1', true)
      host.readAppAccessibility.mockRejectedValueOnce(new Error('no device'))
      await ax.beforeLaunch('UDID-1')
      expect(warn.mock.calls.flat().join(' ')).toContain('could not check app accessibility before a launch: no device')
      warn.mockRestore()
    })

    it('makes a launch wait for the put-back in flight', async () => {
      const { host, state } = setup(false)
      let wake!: () => void
      const sleep = vi.fn(() => new Promise<void>((r) => { wake = r }))
      const held = new AppAccessibility(host, join(root, 'markers'), sleep)
      await held.boot('UDID-1', true)
      state.value = false
      void held.afterRunner('UDID-1')
      let launched = false
      const launch = held.ensure('UDID-1').then(() => { launched = true })
      await new Promise((r) => setTimeout(r, 10))
      expect(launched).toBe(false)
      wake(); await new Promise((r) => setTimeout(r, 0)); wake()
      await launch
      expect(state.value).toBe(true)
    })

    it('keeps it on while any reason wants it: an MCP holder disarming leaves the boot\'s', async () => {
      const { ax, state } = setup(false)
      await ax.boot('UDID-1', true)
      await ax.want('UDID-1', 'observe', true)
      await ax.want('UDID-1', 'observe', false)
      expect(state.value).toBe(true)
      await ax.boot('UDID-1', false)
      expect(state.value).toBe(false)
      // An arm alone, disarmed, puts it back.
      await ax.want('UDID-1', 'observe', true)
      expect(state.value).toBe(true)
      await ax.want('UDID-1', 'observe', false)
      expect(state.value).toBe(false)
    })

    it('lets a boot decide afresh: an arm from before it does not hold it on', async () => {
      const { ax, state } = setup(false)
      await ax.want('UDID-1', 'observe', true)
      await ax.boot('UDID-1', false)
      expect(state.value).toBe(false)
    })

    // Pre-PR review: an agent reconnecting restores and removes the marker; an on written after that unmarked could never
    // be put back.
    it('marks the device again when it turns it back on with no marker left', async () => {
      const { ax, state } = setup(false)
      await ax.boot('UDID-1', true)
      await ax.restore('UDID-1')
      expect(ax.markedDevices()).toEqual([])
      await ax.ensure('UDID-1')
      expect(state.value).toBe(true)
      expect(ax.markedDevices()).toEqual(['UDID-1'])
      await ax.boot('UDID-1', false)
      expect(state.value).toBe(false)
    })

    it('stops waiting after a runner once nothing wants it any more', async () => {
      const { ax, slept } = setup(false)
      await ax.boot('UDID-1', true)
      const after = ax.afterRunner('UDID-1')
      ax.forget('UDID-1')
      await after
      expect(slept).toEqual([])
    })

    it('wants nothing of a device going down', async () => {
      const { ax, host } = setup(false)
      await ax.boot('UDID-1', true)
      ax.forget('UDID-1')
      host.readAppAccessibility.mockClear()
      await ax.afterRunner('UDID-1')
      await ax.ensure('UDID-1')
      expect(host.readAppAccessibility).not.toHaveBeenCalled()
    })
  })
})
