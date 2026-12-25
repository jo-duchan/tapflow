import { describe, it, expect, vi, beforeEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFile } from 'child_process'

import { createResourceSampler } from '../utils/resources'

// The count contributing/periodic-work.json states for one resource report, read from that file rather than written
// here: raising it means editing the ledger, whose always-on budget then has to move too (periodicWorkLedger.test.mjs).
vi.mock('child_process', () => ({
  execFile: vi.fn((_cmd: string, _args: string[], _opts: unknown, cb: (err: Error | null, stdout: string) => void) => cb(null, '')),
}))

interface Entry { id: string; platforms: string[]; spawns: Record<string, number> | null }
const ledger = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../../../contributing/periodic-work.json'), 'utf8')) as { entries: Entry[] }
const resources = ledger.entries.find((e) => e.id === 'resources')!

describe('periodic work: one resource report (contributing/periodic-work.json "resources")', () => {
  beforeEach(() => { vi.mocked(execFile).mockClear() })

  // On macOS, where agents run: off it the pressure read starts nothing, and a CI runner is Linux.
  it('starts the processes the ledger states', async () => {
    vi.spyOn(os, 'platform').mockReturnValue('darwin')
    const sampler = createResourceSampler()
    // What `reportResources` asks of the sampler on each tick, on both agents.
    sampler.getCpuPercent()
    await Promise.all([sampler.getMemoryUsage(), sampler.getMemoryPressure()])
    expect(vi.mocked(execFile).mock.calls).toHaveLength(resources.spawns!.base!)
  })
})
