import { describe, it, expect } from 'vitest'
import { bootstrapDiff, verdict, markdownTable, hostBusyFromTop, gpuBusyFromIoreg } from '../lib/bench-stats.mjs'

// A seeded generator, so the bootstrap is the same on every run.
const seeded = (seed) => () => { seed = (seed * 1664525 + 1013904223) % 2 ** 32; return seed / 2 ** 32 }

describe('the helper benchmark\'s statistics', () => {
  it('finds a difference when every head block is lower than every base block', () => {
    const base = [[24, 25, 26], [27, 28], [24, 26]]
    const head = [[5, 6], [5.5, 6.1], [5.8, 5.7]]
    const iv = bootstrapDiff(base, head, { random: seeded(1) })
    expect(iv.lo).toBeGreaterThan(0)
    expect(verdict(iv)).toBe('better')
    expect(verdict(iv, { lowerIsBetter: false })).toBe('worse')
  })

  it('calls an interval that spans 0 no difference, whatever the point estimate', () => {
    // Means differ by 2, but one base block sits below the head blocks: the blocks do not support a change.
    const base = [[50, 52], [44, 45], [58, 60]]
    const head = [[50, 51], [49, 50], [49, 51]]
    const iv = bootstrapDiff(base, head, { random: seeded(7) })
    expect(iv.lo).toBeLessThan(0)
    expect(iv.hi).toBeGreaterThan(0)
    expect(verdict(iv)).toBe('no difference')
  })

  it('resamples whole blocks, so few blocks give a wide interval even with many samples', () => {
    const many = (v) => Array.from({ length: 200 }, () => v)
    // Means differ by 1. Sample by sample (400 values an arm) that is certain, about 0.5 either side; block by block
    // one base block is above head and one below, so the interval spans 0 and is about as wide as the blocks apart.
    const iv = bootstrapDiff([many(10), many(20)], [many(16), many(16)], { random: seeded(3) })
    expect(verdict(iv)).toBe('no difference')
    expect(iv.hi - iv.lo).toBeGreaterThan(5)
  })

  it('writes head - base with the interval in the same direction', () => {
    const iv = { diff: 20, lo: 18, hi: 22 } // base - head
    const table = markdownTable([{ metric: 'Helper CPU', unit: '%', base: 26, head: 6, interval: iv }])
    expect(table).toContain('| Helper CPU (%) | 26.0 | 6.0 | -20.0 (-22.0 to -18.0) | better |')
  })

  it('does not judge a metric measured once', () => {
    const table = markdownTable([{ metric: 'SSIM', unit: 'vs base', base: 1, head: 0.984, interval: null, digits: 3 }])
    expect(table).toContain('| not judged |')
  })

  it('reads host CPU from top\'s last sample and GPU from ioreg', () => {
    const top = 'CPU usage: 3.00% user, 2.00% sys, 95.00% idle\nx\nCPU usage: 8.84% user, 11.59% sys, 79.56% idle\n'
    expect(hostBusyFromTop(top)).toBeCloseTo(20.44, 2)
    expect(hostBusyFromTop('nothing')).toBeNaN()
    expect(gpuBusyFromIoreg('"Device Utilization %"=10, "Device Utilization %"=31')).toBe(31)
    expect(gpuBusyFromIoreg('')).toBeNaN()
  })
})
