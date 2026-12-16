// Tap-to-frame probe for the iOS capture helper: how long after a change is asked of a still simulator screen
// does the helper put a frame on its stdout. Measured on one clock, in one process, so it includes the capture
// helper's wait for its encode and nothing downstream of it. `?perf=1` glass→glass cannot see that wait: the
// agent stamps a frame when it reads it from the helper, after the wait. Procedure and the reasons for each step:
// contributing/measurement.md, "Tap-to-frame (iOS)".
//
//   node scripts/ios-tap-to-frame.mjs --udid <udid> --a <helper binary> [--b <helper binary>] \
//     [--stimulus appearance|tap] [--tap x,y --tap2 x,y] [--blocks 8] [--per-block 20] \
//     [--codec h264|jpeg] [--fps 30] [--metrics] [--out results.json] [--log-dir dir]
//   node scripts/ios-tap-to-frame.mjs --from results.json     # summarise a saved run again
//
// Two binaries are run in ABBA blocks, each block on a fresh helper, so host load that drifts during a run
// lands on both. Use a measurement-only simulator, with no `pnpm dev` streaming it: two helpers on one screen
// both register its callbacks.

import { spawn, execFile } from 'node:child_process'
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const ROOT = join(import.meta.dirname, '..')
const TOUCH_HELPER = join(ROOT, 'packages/ios-agent/bin/touch-helper')

function parseArgs(argv) {
  const opts = { stimulus: 'appearance', blocks: 8, perBlock: 20, codec: 'h264', fps: 30, metrics: false }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    const v = () => argv[++i]
    if (k === '--udid') opts.udid = v()
    else if (k === '--a') opts.a = v()
    else if (k === '--b') opts.b = v()
    else if (k === '--stimulus') opts.stimulus = v()
    else if (k === '--tap') opts.tap = v().split(',').map(Number)
    else if (k === '--tap2') opts.tap2 = v().split(',').map(Number)
    else if (k === '--blocks') opts.blocks = Number(v())
    else if (k === '--per-block') opts.perBlock = Number(v())
    else if (k === '--codec') opts.codec = v()
    else if (k === '--fps') opts.fps = Number(v())
    else if (k === '--metrics') opts.metrics = true
    else if (k === '--out') opts.out = v()
    else if (k === '--from') opts.from = v()
    else if (k === '--log-dir') opts.logDir = v()
    else throw new Error(`unknown argument ${k}`)
  }
  if (opts.from) return opts
  if (!opts.udid || !opts.a) throw new Error('--udid and --a are required')
  if (opts.stimulus === 'tap' && (!opts.tap || !opts.tap2)) throw new Error('--stimulus tap needs --tap and --tap2')
  return opts
}

const nowMs = () => Number(process.hrtime.bigint()) / 1e6
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)))
const rand = (lo, hi) => lo + Math.random() * (hi - lo)

// Reads the helper's length-prefixed frames as they arrive. A frame's time is when the chunk holding its first
// header byte came in: the pipe is drained on every chunk, so a frame never waits behind an unread one (a full
// pipe would block the helper's writer, and that block would read as latency).
class FrameReader {
  constructor(stream, codec) {
    this.codec = codec
    this.frames = [] // { t, size, hash }
    this.pending = Buffer.alloc(0)
    this.need = -1
    this.startT = 0
    stream.on('data', (chunk) => this.onData(chunk, nowMs()))
  }

  onData(chunk, t) {
    this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk
    for (;;) {
      if (this.need < 0) {
        if (this.pending.length < 4) {
          if (this.pending.length > 0 && this.startT === 0) this.startT = t
          return
        }
        if (this.startT === 0) this.startT = t
        this.need = this.pending.readUInt32BE(0)
        this.pending = this.pending.subarray(4)
      }
      if (this.pending.length < this.need) return
      const body = this.pending.subarray(0, this.need)
      this.pending = this.pending.subarray(this.need)
      this.need = -1
      // JPEG frames of an unchanged screen are byte-identical, so a hash tells a keep-alive from a change.
      // H.264 keep-alive P-frames cannot be told apart this way; the stimulus window below avoids them instead.
      const hash = this.codec === 'jpeg' ? createHash('sha1').update(body).digest('hex') : null
      this.frames.push({ t: this.startT, size: body.length, hash })
      this.startT = this.pending.length > 0 ? t : 0
    }
  }

  last() {
    return this.frames[this.frames.length - 1]
  }
}

function startHelper(bin, opts, logPath) {
  const env = { ...process.env }
  if (opts.metrics) env.TAPFLOW_STREAM_METRICS = '1'
  else delete env.TAPFLOW_STREAM_METRICS
  const proc = spawn(bin, [String(opts.fps), opts.udid, opts.codec], { env, stdio: ['pipe', 'pipe', 'pipe'] })
  const log = logPath ? createWriteStream(logPath) : null
  proc.stderr.on('data', (d) => log?.write(d))
  return { proc, reader: new FrameReader(proc.stdout, opts.codec), log }
}

async function stopHelper(h) {
  const exited = new Promise((r) => h.proc.once('exit', r))
  h.proc.kill('SIGTERM')
  await Promise.race([exited, sleep(2000)])
  if (h.proc.exitCode === null && h.proc.signalCode === null) h.proc.kill('SIGKILL')
  h.log?.end()
}

async function startTouchHelper(udid) {
  const proc = spawn(TOUCH_HELPER, [udid], { stdio: ['pipe', 'ignore', 'pipe'] })
  await new Promise((resolve, reject) => {
    let err = ''
    const timer = setTimeout(() => reject(new Error(`touch-helper not ready: ${err}`)), 10000)
    proc.stderr.on('data', (d) => {
      err += d
      if (err.includes('ready')) { clearTimeout(timer); resolve() }
    })
  })
  const frame = (type, x, y) => {
    const b = Buffer.alloc(9)
    b.writeUInt8(type, 0); b.writeFloatBE(x, 1); b.writeFloatBE(y, 5)
    proc.stdin.write(b)
  }
  return { proc, frame }
}

// One stimulus: returns { t0, t1 } on the probe's clock — t0 when it was asked, t1 when the request finished
// (the tap's up, or simctl's exit). The response is timed from t0.
async function stimulate(opts, touch, i) {
  if (opts.stimulus === 'tap') {
    const [x, y] = i % 2 === 0 ? opts.tap : opts.tap2
    const t0 = nowMs()
    touch.frame(1, x, y)
    await sleep(80)
    touch.frame(3, x, y)
    return { t0, t1: nowMs() }
  }
  const t0 = nowMs()
  await new Promise((r) => execFile('xcrun', ['simctl', 'ui', opts.udid, 'appearance', i % 2 === 0 ? 'dark' : 'light'], () => r()))
  return { t0, t1: nowMs() }
}

// Waits for a still screen and returns when the next stimulus may go: H.264 sends nothing on a still screen but
// a keep-alive every second, so two gaps of 900 ms or more in a row are two keep-alives, and asking 150-450 ms after
// the last leaves at least 450 ms for the answer before the next keep-alive, which runBlock does not take for one. One gap is not enough: a lone draw that starts an animation follows
// a gap too, and a first run that took it for still counted frames already being encoded at the tap (0.3 ms after
// it, where the encoder alone takes 14 ms). The caller also drops a sample when any frame arrives before the ask. JPEG repeats its last frame every 100 ms, so there any frame that
// matches the one before it marks the screen still. The 0-33 ms jitter keeps the ask off the 30 fps tick grid,
// where a fixed delay after a keep-alive would hold the wait at one phase instead of spreading it over a tick.
async function waitStill(reader, codec, deadlineMs) {
  const start = nowMs()
  for (;;) {
    if (nowMs() - start > deadlineMs) return null
    const f = reader.frames
    const n = f.length
    if (codec === 'jpeg') {
      if (n >= 4 && f[n - 1].hash === f[n - 2].hash && f[n - 2].hash === f[n - 3].hash) {
        return { at: nowMs() + rand(0, 33), n }
      }
    } else if (n >= 3 && f[n - 1].t - f[n - 2].t >= 900 && f[n - 2].t - f[n - 3].t >= 900) {
      const at = f[n - 1].t + rand(150, 450) + rand(0, 33)
      if (at > nowMs()) return { at, n }
    }
    await sleep(5)
  }
}

function firstResponse(reader, codec, t0, fromIndex) {
  const f = reader.frames
  for (let i = fromIndex; i < f.length; i++) {
    if (f[i].t < t0) continue
    if (codec === 'jpeg' && i > 0 && f[i].hash === f[i - 1].hash) continue
    return f[i]
  }
  return null
}

async function runBlock(arm, bin, opts, touch, blockNo, counter) {
  const logPath = opts.logDir ? join(opts.logDir, `block${blockNo}-${arm}.log`) : null
  const h = startHelper(bin, opts, logPath)
  const samples = []
  const load = loadavg()[0]
  try {
    const t = nowMs()
    while (h.reader.frames.length === 0 && nowMs() - t < 10000) await sleep(10)
    if (h.reader.frames.length === 0) throw new Error(`${arm}: no frame from ${bin} within 10 s`)
    while (samples.length < opts.perBlock) {
      const still = await waitStill(h.reader, opts.codec, 15000)
      if (still === null) { samples.push({ arm, block: blockNo, skipped: 'screen never still' }); continue }
      await sleep(still.at - nowMs())
      const from = h.reader.frames.length
      // A frame since the screen was judged still means it moved: asking now would time a draw already under way.
      // A JPEG repeat is the still screen itself and does not count; a JPEG that changed does.
      const moved = opts.codec === 'jpeg'
        ? h.reader.frames.slice(Math.max(1, still.n), from).some((f, i) => f.hash !== h.reader.frames[Math.max(1, still.n) + i - 1].hash)
        : from > still.n
      if (moved) { samples.push({ arm, block: blockNo, skipped: 'moved before the ask' }); continue }
      // Stimuli alternate (dark/light, or the first and second tap point), and the app can answer the two at
      // different times: a switch measured answered one way ~15 ms after the down and the other ~140 ms. So each
      // kind is summarised on its own, and the kind whose answer comes first shows the capture wait cleanest.
      const kind = counter.i % 2
      const { t0, t1 } = await stimulate(opts, touch, counter.i++)
      // H.264 sends a keep-alive a second after its last frame whether or not anything changed, so a frame from then on
      // is not evidence of an answer: the window ends 50 ms short of it.
      const until = opts.codec === 'jpeg' ? t0 + 1500 : Math.min(t0 + 1500, h.reader.frames[from - 1].t + 950)
      let r = null
      while (!r && nowMs() < until) { await sleep(2); r = firstResponse(h.reader, opts.codec, t0, from) }
      if (r && r.t >= until) r = null
      samples.push(r
        ? { arm, kind, block: blockNo, load, ms: r.t - t0, fromEndMs: r.t - t1, size: r.size }
        : { arm, kind, block: blockNo, load, skipped: 'no answer before the next keep-alive' })
    }
  } finally {
    await stopHelper(h)
  }
  return samples
}

function stats(xs) {
  if (xs.length === 0) return { n: 0 }
  const s = [...xs].sort((a, b) => a - b)
  const n = s.length
  const mean = s.reduce((a, b) => a + b, 0) / n
  const sd = Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1))
  const q = (p) => s[Math.min(n - 1, Math.floor(p * n))]
  return { n, mean, sd, p50: q(0.5), p90: q(0.9), min: s[0], max: s[n - 1] }
}

// 95% bootstrap interval of mean(A) − mean(B), resampling whole blocks: the phase between the simulator's draws and
// the helper's timer is fixed for a helper's life, so samples in one block are not independent, and resampling them
// one by one gives an interval narrower than the data supports. Takes each arm as an array of blocks (arrays of ms).
function bootstrapDiff(a, b, rounds = 5000) {
  const flat = (bs) => bs.flat()
  const mean = (xs) => xs.reduce((x, y) => x + y, 0) / xs.length
  const pick = (bs) => Array.from(bs, () => bs[Math.floor(Math.random() * bs.length)])
  const d = Array.from({ length: rounds }, () => mean(flat(pick(a))) - mean(flat(pick(b)))).sort((x, y) => x - y)
  return { diff: mean(flat(a)) - mean(flat(b)), lo: d[Math.floor(0.025 * rounds)], hi: d[Math.floor(0.975 * rounds)], blocks: [a.length, b.length] }
}

// Responses later than this are left out of the summary and counted (`outliers`): a host stall, not the capture wait.
const OUTLIER_MS = 300
// The hardware encoder took 14-23 ms to return a native-size frame (iOS 26.5); below this nothing is a response.
const ENCODER_FLOOR_MS = 12

function summarize(all, opts) {
  // A response far quicker than its kind's usual one was under way before the ask: a draw that began just before it is
  // still in the encoder when the "moved" check looks, so that check cannot see it. One such row-tap sample read
  // 14 ms where every other read 115 ms or more. Judged per kind, at half the kind's median, and counted.
  const median = (xs) => { const t = [...xs].sort((a, b) => a - b); return t[Math.floor(t.length / 2)] ?? 0 }
  const floorOf = {}
  for (const kind of [0, 1]) {
    const ms = all.filter((s) => s.kind === kind && s.ms !== undefined && s.ms <= OUTLIER_MS).map((s) => s.ms)
    floorOf[kind] = Math.max(ENCODER_FLOOR_MS, median(ms) / 2)
  }
  const ok = (s) => s.ms !== undefined && s.ms <= OUTLIER_MS && s.ms >= floorOf[s.kind]
  const kept = (arm, kind) => all.filter((s) => s.arm === arm && s.kind === kind && ok(s)).map((s) => s.ms)
  const blocksOf = (arm, kind) => [...new Set(all.filter((s) => s.arm === arm).map((s) => s.block))]
    .map((b) => all.filter((s) => s.arm === arm && s.kind === kind && s.block === b && ok(s)).map((s) => s.ms))
    .filter((xs) => xs.length > 0)
  const skipped = {}
  for (const s of all) if (s.skipped) skipped[s.skipped] = (skipped[s.skipped] ?? 0) + 1
  const belowFloor = all.filter((s) => s.ms !== undefined && s.ms < floorOf[s.kind]).length
  const summary = { opts: { ...opts }, kinds: {}, floorMs: floorOf, outliers: all.filter((s) => s.ms > OUTLIER_MS).length, skipped, belowFloor }
  for (const kind of [0, 1]) {
    const k = {}
    for (const arm of new Set(all.map((s) => s.arm))) k[arm] = stats(kept(arm, kind))
    if (opts.b && blocksOf('A', kind).length && blocksOf('B', kind).length) k.aMinusB = bootstrapDiff(blocksOf('A', kind), blocksOf('B', kind))
    summary.kinds[kind] = k
  }
  return summary
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.from) {
    const saved = JSON.parse(readFileSync(opts.from, 'utf8'))
    process.stdout.write(`${JSON.stringify(summarize(saved.samples, saved.summary.opts), null, 2)}\n`)
    return
  }
  if (opts.logDir) mkdirSync(opts.logDir, { recursive: true })
  const touch = opts.stimulus === 'tap' ? await startTouchHelper(opts.udid) : null
  const arms = opts.b ? ['A', 'B', 'B', 'A'] : ['A']
  const bins = { A: opts.a, B: opts.b }
  const counter = { i: 0 }
  const all = []
  try {
    for (let k = 0; k < opts.blocks; k++) {
      const arm = arms[k % arms.length]
      const got = await runBlock(arm, bins[arm], opts, touch, k, counter)
      all.push(...got)
      const line = [0, 1].map((kind) => {
        const ok = got.filter((s) => s.kind === kind && s.ms !== undefined).map((s) => s.ms)
        return `kind${kind} n=${ok.length} mean=${ok.length ? stats(ok).mean.toFixed(1) : '-'}ms`
      })
      process.stderr.write(`block ${k} ${arm} load=${loadavg()[0].toFixed(1)} ${line.join(' ')}\n`)
    }
  } finally {
    touch?.proc.kill()
  }
  const summary = summarize(all, opts)
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`)
  if (opts.out) writeFileSync(opts.out, JSON.stringify({ summary, samples: all }, null, 2))
}

main().catch((e) => { process.stderr.write(`${e.stack ?? e}\n`); process.exit(1) })
