// Pure statistics and reporting for the helper benchmark (scripts/ios-helper-bench.mjs). Kept apart from the device
// run so it can be tested with fixtures: scripts/__tests__/benchStats.test.mjs.

export function mean(xs) {
  return xs.reduce((a, b) => a + b, 0) / xs.length
}

// 95% bootstrap interval of mean(A) - mean(B), resampling whole blocks: samples inside one block share the host's state
// (its load, the helper's phase against the simulator's draws), so they are not independent, and resampling them one by
// one gives an interval narrower than the data supports. Same method as scripts/ios-tap-to-frame.mjs. Each arm is an
// array of blocks (arrays of numbers); `random` is injectable for tests.
export function bootstrapDiff(a, b, { rounds = 5000, random = Math.random } = {}) {
  const pick = (bs) => Array.from(bs, () => bs[Math.floor(random() * bs.length)])
  const d = Array.from({ length: rounds }, () => mean(pick(a).flat()) - mean(pick(b).flat())).sort((x, y) => x - y)
  return { diff: mean(a.flat()) - mean(b.flat()), lo: d[Math.floor(0.025 * rounds)], hi: d[Math.floor(0.975 * rounds)] }
}

// An interval that spans 0 is no difference, however large the point estimate: a single percentage would read noise as
// a change. `lowerIsBetter` names the direction (latency, CPU) so the verdict says better or worse rather than a sign.
export function verdict({ lo, hi }, { lowerIsBetter = true } = {}) {
  if (lo <= 0 && hi >= 0) return 'no difference'
  const headLower = lo > 0 // the interval is of base - head, so wholly above 0 means head is lower
  return headLower === lowerIsBetter ? 'better' : 'worse'
}

const fmt = (x, digits) => (Number.isFinite(x) ? x.toFixed(digits) : 'n/a')

// One row per metric: base mean, head mean, head - base with its interval, and the verdict. `rows` carry
// { metric, unit, base, head, interval, lowerIsBetter, digits }, where interval is bootstrapDiff(base blocks, head blocks)
// or null when the metric has no blocks (a single comparison), whose verdict is then "not judged".
export function markdownTable(rows) {
  const out = ['| Metric | Base | Head | Head − base (95% interval) | Verdict |', '|---|---|---|---|---|']
  for (const r of rows) {
    const d = r.digits ?? 1
    const change = r.interval
      ? `${fmt(-r.interval.diff, d)} (${fmt(-r.interval.hi, d)} to ${fmt(-r.interval.lo, d)})`
      : fmt(r.head - r.base, d)
    const v = r.interval ? verdict(r.interval, { lowerIsBetter: r.lowerIsBetter ?? true }) : 'not judged'
    out.push(`| ${r.metric} (${r.unit}) | ${fmt(r.base, d)} | ${fmt(r.head, d)} | ${change} | ${v} |`)
  }
  return out.join('\n')
}

// Reads the "CPU usage: 8.84% user, 11.59% sys, 79.56% idle" line `top -l 2 -n 0` prints; the last one is the sample
// over the interval (the first covers the time since boot). Returns busy percent, or NaN when absent.
export function hostBusyFromTop(text) {
  const lines = text.split('\n').filter((l) => l.startsWith('CPU usage:'))
  const m = lines.at(-1)?.match(/([\d.]+)% idle/)
  return m ? 100 - Number(m[1]) : NaN
}

// Reads every accelerator's "Device Utilization %" from `ioreg -r -d 1 -c IOAccelerator`; the highest one, NaN if none.
export function gpuBusyFromIoreg(text) {
  const all = [...text.matchAll(/"Device Utilization %"=(\d+)/g)].map((m) => Number(m[1]))
  return all.length ? Math.max(...all) : NaN
}
