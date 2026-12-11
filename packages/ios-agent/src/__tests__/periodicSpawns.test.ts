import { describe, it, expect, vi } from 'vitest'
import fs from 'fs'
import path from 'path'
import type { Device } from '@tapflowio/agent-core'
import { IOSAgent } from '../IOSAgent'
import { SimctlWrapper } from '../SimctlWrapper'
import type { SimctlRunner } from '../simctl'
import type { GuestHelperNative } from '../GuestHelper'

// What one device-list re-read starts once the agent knows the Mac's device types, against the count
// contributing/periodic-work.json states for it. The expectation is read from that file: a read that starts one more
// process fails here until the ledger says so, and the ledger's always-on budget then fails until that moves too
// (scripts/__tests__/periodicWorkLedger.test.mjs).

interface Entry { id: string; platforms: string[]; spawns: Record<string, number> | null }
const ledger = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../../../contributing/periodic-work.json'), 'utf8')) as { entries: Entry[] }
const entry = ledger.entries.find((e) => e.id === 'device-list' && e.platforms.includes('ios'))!

const TYPES = [
  { identifier: 'type-iphone', productFamily: 'iPhone', bundlePath: '/types/iphone' },
  { identifier: 'type-duo', productFamily: 'iPhone', bundlePath: '/types/duo' },
  // A watch's type gets no form factor. Asked by "has none", it was looked up again on every read.
  { identifier: 'type-watch', productFamily: 'Apple Watch', bundlePath: '/types/watch' },
]
const device = (id: string, typeId: string): Device => ({ id, name: id, platform: 'ios', status: 'shutdown', typeId, osVersion: 'iOS 26.5' })

function counting(devices: Device[]) {
  const calls: string[][] = []
  // simctl's own JSON, so the real `listDevices` runs and anything it starts is counted.
  const listing = JSON.stringify({ devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-26-5': devices.map((d) => ({
    udid: d.id, name: d.name, state: 'Shutdown', isAvailable: true, deviceTypeIdentifier: d.typeId,
  })) } })
  const runner: SimctlRunner = {
    exec: vi.fn(async (...args: string[]) => {
      calls.push(['simctl', ...args])
      if (args[0] === 'list' && args[1] === 'devices') return listing
      return ''
    }),
    execBinary: vi.fn(async (...args: string[]) => { calls.push(['simctl', ...args]); return Buffer.from('') }),
    execWithOpts: vi.fn(async (_o: unknown, ...args: string[]) => {
      calls.push(['simctl', ...args])
      if (args[1] === 'devicetypes') return JSON.stringify({ devicetypes: TYPES })
      if (args[1] === 'devices') return listing
      return ''
    }),
  }
  const plist = vi.fn(async (p: string) => {
    calls.push(['plutil', p])
    return p.startsWith('/types/duo') ? { capabilities: { displays: [{ displayType: 'integrated' }, { displayType: 'integrated' }] } } : {}
  })
  const simctl = new SimctlWrapper(runner, plist)
  // The guest helper's check runs `xcrun --find devicectl` each time it is asked.
  const guest = { unavailableReason: vi.fn(async () => { calls.push(['xcrun', '--find', 'devicectl']); return null }) } as unknown as GuestHelperNative
  return { simctl, guest, calls }
}

/** Calls made by the second read: the first one learns the device types, as the connect does. */
async function steadyRead(devices: Device[]): Promise<string[][]> {
  const { simctl, guest, calls } = counting(devices)
  const agent = new IOSAgent({ guestHelperNative: guest }, simctl)
  const read = (agent as unknown as { deviceWatcher: { options: { read: () => Promise<unknown> } } }).deviceWatcher.options.read
  await read()
  calls.length = 0
  await read()
  return calls
}

describe('periodic work: one iOS device-list re-read (contributing/periodic-work.json "device-list")', () => {
  it('starts the processes the ledger states', async () => {
    expect(await steadyRead([device('a', 'type-iphone')])).toHaveLength(entry.spawns!.base!)
  })

  it('starts one more while a multi-panel device is listed', async () => {
    const calls = await steadyRead([device('a', 'type-iphone'), device('d', 'type-duo')])
    expect(calls).toHaveLength(entry.spawns!.base! + entry.spawns!['multi-panel device listed']!)
  })

  it('does not look the device types up again for a type that has no form factor', async () => {
    expect(await steadyRead([device('a', 'type-iphone'), device('w', 'type-watch')])).toHaveLength(entry.spawns!.base!)
  })
})
