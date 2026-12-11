import { describe, it, expect, vi } from 'vitest'
import fs from 'fs'
import path from 'path'
import { AndroidAgent } from '../AndroidAgent'
import { AdbWrapper } from '../AdbWrapper'
import type { AdbRunner } from '../adb'

// What one device-list re-read starts, against the count contributing/periodic-work.json states for it. The
// expectation is read from that file, so a read that starts one more process fails here until the ledger says so,
// and the ledger's always-on budget then fails until that moves too (scripts/__tests__/periodicWorkLedger.test.mjs).

interface Entry { id: string; platforms: string[]; spawns: Record<string, number> | null }
const ledger = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../../../contributing/periodic-work.json'), 'utf8')) as { entries: Entry[] }
const entry = ledger.entries.find((e) => e.id === 'device-list' && e.platforms.includes('android'))!
const expected = (booted: number) => entry.spawns!.base! + booted * entry.spawns!['per booted emulator']!

/** Every method a process is started behind, the optional ones included: a runner without `runningAvds` or
 *  `execBounded` takes another path through the read and would count differently for a reason of its own. */
function countingRunner(avds: string[], booted: string[]) {
  const calls: string[][] = []
  const devices = ['List of devices attached', ...booted.map((_, i) => `emulator-${5554 + i * 2}\tdevice`)].join('\n') + '\n'
  const answer = async (...args: string[]) => {
    calls.push(args)
    if (args[0] === 'devices') return devices
    const serial = args[args.indexOf('-s') + 1]
    if (args.includes('emu')) return `${booted[(Number(serial?.slice('emulator-'.length)) - 5554) / 2] ?? ''}\nOK\n`
    if (args.includes('getprop')) return '14\n'
    return ''
  }
  const runner: AdbRunner = {
    exec: vi.fn(answer),
    execBounded: vi.fn(async (_t: number, ...args: string[]) => answer(...args)),
    execBinary: vi.fn(async (...args: string[]) => { calls.push(args); return Buffer.from('') }),
    listAvds: vi.fn(async () => { calls.push(['emulator', '-list-avds']); return avds }),
    runningAvds: vi.fn(async () => { calls.push(['pgrep', '-lf', 'qemu-system']); return new Set(booted) }),
  }
  return { runner, calls }
}

async function reread(runner: AdbRunner): Promise<void> {
  const agent = new AndroidAgent({ avdFormFactor: () => 'phone', avdOsVersion: () => '14' }, new AdbWrapper(runner))
  // The watcher's own read: what runs every `DEVICE_REREAD_MS` while the agent is connected.
  const watcher = (agent as unknown as { deviceWatcher: { options: { read: () => Promise<unknown> } } }).deviceWatcher
  await watcher.options.read()
}

describe('periodic work: one Android device-list re-read (contributing/periodic-work.json "device-list")', () => {
  for (const booted of [0, 1, 2]) {
    it(`starts the processes the ledger states with ${booted} emulator(s) booted`, async () => {
      const names = ['Pixel_7', 'Pixel_8']
      const { runner, calls } = countingRunner(names, names.slice(0, booted))
      await reread(runner)
      expect(calls).toHaveLength(expected(booted))
    })
  }
})
