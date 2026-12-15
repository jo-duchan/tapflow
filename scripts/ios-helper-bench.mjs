// Before/after benchmark of the iOS capture helper: builds the base ref's helper and the working tree's, then runs both
// on one simulator in ABBA blocks and prints a markdown table for the PR. Procedure and why each step is there:
// contributing/measurement.md, "Helper benchmark (iOS)".
//
//   node scripts/ios-helper-bench.mjs --udid <udid> --tap <x,y> --tap2 <x,y> [--base origin/main] [--tier 1280] \
//     [--blocks 16] [--cpu-blocks 16] [--cpu-secs 20] [--out dir]
//
// Use a measurement-only simulator, booted, on Settings → General scrolled to the top, and nothing else streaming it.
// --tap and --tap2 are the two points the probe alternates (a row and the back button: 0.5,0.4525 and 0.095,0.096 on
// an iPhone 17 Pro); `simctl ui appearance` is not offered, its own time swamps the wait. The host should be quiet: the first native run of #1444 was discarded because analysis on the same Mac
// exhausted the tear guard in both arms.
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, existsSync, rmSync } from 'node:fs'
import { cpus, loadavg, tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapDiff, mean, markdownTable, hostBusyFromTop, gpuBusyFromIoreg } from './lib/bench-stats.mjs'

const ROOT = join(import.meta.dirname, '..')
const HELPER_SRC = 'packages/ios-agent/src/screencapture-helper.swift'
const TOUCH_HELPER = join(ROOT, 'packages/ios-agent/bin/touch-helper')
// The flags the shipped helper is built with, asked of the script that owns them. Both arms are built here with
// these, never one from the committed binary: a different compiler or flags would be a third variable.
const SWIFT_FLAGS = execFileSync(join(ROOT, 'packages/ios-agent/build-swift-helpers.sh'),
  ['--print-flags', 'screencapture-helper'], { encoding: 'utf8' }).split('\n').filter(Boolean)

function parseArgs(argv) {
  const opts = { base: 'origin/main', tier: '1280', blocks: 16, cpuBlocks: 16, cpuSecs: 20 }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    const v = () => argv[++i]
    if (k === '--udid') opts.udid = v()
    else if (k === '--tap') opts.tap = v()
    else if (k === '--tap2') opts.tap2 = v()
    else if (k === '--base') opts.base = v()
    else if (k === '--tier') opts.tier = v()
    else if (k === '--blocks') opts.blocks = Number(v())
    else if (k === '--cpu-blocks') opts.cpuBlocks = Number(v())
    else if (k === '--cpu-secs') opts.cpuSecs = Number(v())
    else if (k === '--out') opts.out = v()
    else throw new Error(`unknown argument ${k}`)
  }
  if (!opts.udid || !opts.tap || !opts.tap2) throw new Error('--udid, --tap and --tap2 are required')
  const blocksOk = (n) => Number.isInteger(n) && n > 0 && n % 4 === 0
  if (!blocksOk(opts.blocks) || !blocksOk(opts.cpuBlocks)) throw new Error('--blocks and --cpu-blocks must be positive multiples of 4 (ABBA)')
  if (!Number.isFinite(opts.cpuSecs) || opts.cpuSecs <= 0) throw new Error('--cpu-secs must be a positive number')
  return opts
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const sh = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })

// The helper is told its tier explicitly, 0 included, and never inherits TAPFLOW_MAX_SIZE from the shell.
function helperEnv(tier) {
  const env = { ...process.env, TAPFLOW_IOS_MAX_SIZE: String(tier) }
  delete env.TAPFLOW_MAX_SIZE
  delete env.TAPFLOW_STREAM_METRICS
  return env
}

// Same basename and same path depth for both arms: swiftc names the module after the output and the bytes depend on
// the source's absolute path (measured), so only the source differs between them.
function build(dir, opts) {
  const arms = {}
  for (const arm of ['base', 'head']) {
    mkdirSync(join(dir, arm))
    const src = join(dir, arm, 'screencapture-helper.swift')
    if (arm === 'base') writeFileSync(src, execFileSync('git', ['show', `${opts.base}:${HELPER_SRC}`], { cwd: ROOT }))
    else copyFileSync(join(ROOT, HELPER_SRC), src)
    const bin = join(dir, arm, 'screencapture-helper')
    execFileSync('xcrun', ['swiftc', src, '-o', bin, ...SWIFT_FLAGS], { stdio: ['ignore', 'ignore', 'inherit'] })
    arms[arm] = bin
  }
  return arms
}

function hostState(udid) {
  const others = (() => { try { return sh('pgrep', ['-fl', `screencapture-helper.*${udid}`]).trim() } catch { return '' } })()
  const top = sh('ps', ['-Ao', '%cpu,comm', '-r']).split('\n').slice(1, 4).map((l) => l.trim()).join('; ')
  const therm = (() => { try { return sh('pmset', ['-g', 'therm']).match(/CPU_Speed_Limit\s*=\s*(\d+)/)?.[1] ?? 'n/a' } catch { return 'n/a' } })()
  return { load: loadavg()[0], top, therm, others }
}

async function startTouch(udid) {
  const proc = spawn(TOUCH_HELPER, [udid], { stdio: ['pipe', 'ignore', 'pipe'] })
  await new Promise((resolve, reject) => {
    let err = ''
    const fail = (e) => { clearTimeout(timer); proc.kill(); reject(e) }
    const timer = setTimeout(() => fail(new Error(`touch-helper not ready: ${err}`)), 10000)
    proc.on('error', fail)
    proc.stderr.on('data', (d) => { err += d; if (err.includes('ready')) { clearTimeout(timer); resolve() } })
  })
  const frame = (type, x, y) => {
    const b = Buffer.alloc(9)
    b.writeUInt8(type, 0); b.writeFloatBE(x, 1); b.writeFloatBE(y, 5)
    proc.stdin.write(b)
  }
  return { proc, frame }
}

// The same scripted scroll for every block: a still screen sends only keep-alives and would measure nothing.
async function scrollFor(touch, ms) {
  const end = Date.now() + ms
  let dir = 1
  while (Date.now() < end) {
    const [a, b] = dir > 0 ? [0.75, 0.35] : [0.35, 0.75]
    touch.frame(1, 0.5, a)
    for (let i = 1; i <= 15; i++) { await sleep(16); touch.frame(2, 0.5, a + (b - a) * i / 15) }
    touch.frame(3, 0.5, b)
    dir = -dir
    await sleep(250)
  }
}

const cpuSeconds = (pid) => {
  const [m, s] = sh('ps', ['-o', 'time=', '-p', String(pid)]).trim().split(':')
  return Number(m) * 60 + Number(s)
}

// One CPU block: a fresh helper, 3 s to settle, then `secs` of scrolling with the helper's CPU, the host's, the GPU's,
// frames and bytes measured over the same window.
async function cpuBlock(bin, opts, touch) {
  const p = spawn(bin, ['30', opts.udid, 'h264'], { env: helperEnv(opts.tier), stdio: ['pipe', 'pipe', 'ignore'] })
  const spawnFailed = new Promise((_, reject) => p.on('error', reject))
  spawnFailed.catch(() => {})
  let frames = 0, bytes = 0, counting = false, buf = Buffer.alloc(0), need = -1
  p.stdout.on('data', (c) => {
    buf = Buffer.concat([buf, c])
    for (;;) {
      if (need < 0) { if (buf.length < 4) break; need = buf.readUInt32BE(0); buf = buf.subarray(4) }
      if (buf.length < need) break
      buf = buf.subarray(need)
      if (counting) { frames++; bytes += need }
      need = -1
    }
  })
  try {
    return await Promise.race([measureBlock(p, opts, touch, () => ({ frames, bytes }), (on) => { counting = on }), spawnFailed])
  } finally {
    p.kill()
    await sleep(1500)
  }
}

async function measureBlock(p, opts, touch, counts, setCounting) {
  // The scroll and `top` are always waited for, however the block ends, so the touch helper is never released under a
  // scroll still writing to it.
  const scrolling = scrollFor(touch, (opts.cpuSecs + 4) * 1000)
  let top = Promise.resolve('')
  let t = null
  try {
    await sleep(3000)
    const c0 = cpuSeconds(p.pid), t0 = Date.now()
    setCounting(true)
    top = new Promise((resolve) => {
      let out = ''
      t = spawn('top', ['-l', '2', '-n', '0', '-s', String(opts.cpuSecs)], { stdio: ['ignore', 'pipe', 'ignore'] })
      t.stdout.on('data', (d) => { out += d })
      t.on('error', () => resolve(''))
      t.on('close', () => resolve(out))
    })
    const gpu = []
    while (Date.now() - t0 < opts.cpuSecs * 1000) {
      let text = ''
      try { text = sh('ioreg', ['-r', '-d', '1', '-c', 'IOAccelerator']) } catch { /* that second reads NaN */ }
      gpu.push(gpuBusyFromIoreg(text))
      await sleep(1000)
    }
    const c1 = cpuSeconds(p.pid), secs = (Date.now() - t0) / 1000
    setCounting(false)
    const { frames, bytes } = counts()
    // A helper that sent nothing (both scalers failing, the simulator gone) measured no streaming: not a block.
    if (frames === 0) throw new Error('the capture helper sent no frame during a CPU block')
    const host = hostBusyFromTop(await top)
    const gpuOk = gpu.filter(Number.isFinite)
    return { helper: (c1 - c0) / secs * 100, host: host * cpus().length, gpu: gpuOk.length ? mean(gpuOk) : NaN,
      fps: frames / secs, kbps: bytes / secs / 1024 }
  } catch (e) {
    t?.kill()
    throw e
  } finally {
    await Promise.allSettled([top, scrolling])
  }
}

// SSIM of the head's picture against the base's, from the first frame (an IDR) each sends of the same still screen.
// Needs ffmpeg; without it the row says so. One comparison, so it is reported and not judged.
async function stillFrame(bin, opts, path) {
  const p = spawn(bin, ['30', opts.udid, 'h264'], { env: helperEnv(opts.tier), stdio: ['pipe', 'pipe', 'ignore'] })
  // A helper that exits without a frame (the simulator went down) or never sends one leaves the row n/a, not a hang.
  const frame = await new Promise((resolve) => {
    let buf = Buffer.alloc(0)
    const timer = setTimeout(() => resolve(null), 10000)
    p.on('close', () => { clearTimeout(timer); resolve(null) })
    p.on('error', () => { clearTimeout(timer); resolve(null) })
    p.stdout.on('data', (c) => {
      buf = Buffer.concat([buf, c])
      if (buf.length >= 4 && buf.length >= 4 + buf.readUInt32BE(0)) { clearTimeout(timer); resolve(buf.subarray(5, 4 + buf.readUInt32BE(0))) }
    })
  })
  p.kill()
  if (frame) writeFileSync(path, frame)
  await sleep(1000)
}

function ssim(dir, a, b) {
  try {
    for (const arm of [a, b]) {
      if (!existsSync(join(dir, `${arm}.h264`))) return NaN
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', join(dir, `${arm}.h264`), '-frames:v', '1', join(dir, `${arm}.png`)])
    }
  } catch {
    return NaN
  }
  // ffmpeg prints the filter's result on stderr.
  const r = spawnSync('ffmpeg', ['-hide_banner', '-i', join(dir, `${a}.png`), '-i', join(dir, `${b}.png`),
    '-lavfi', 'ssim', '-f', 'null', '-'], { encoding: 'utf8' })
  return Number(`${r.stdout}${r.stderr}`.match(/All:([\d.]+)/)?.[1] ?? NaN)
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const dir = opts.out ?? mkdtempSync(join(tmpdir(), 'tapflow-bench-'))
  mkdirSync(dir, { recursive: true })
  const before = hostState(opts.udid)
  if (before.others) throw new Error(`another capture helper is streaming ${opts.udid}: ${before.others}`)
  if (before.load > 3) process.stderr.write(`warning: load average ${before.load.toFixed(1)} — results may not be trustworthy\n`)

  process.stderr.write(`building ${opts.base} and the working tree…\n`)
  const buildDir = mkdtempSync(join(tmpdir(), 'tapflow-bench-build-'))
  process.on('exit', () => rmSync(buildDir, { recursive: true, force: true })) // on failure too; results stay in dir
  const bins = build(buildDir, opts)

  process.stderr.write('tap-to-frame (ABBA)…\n')
  const tapOut = join(dir, 'tap-to-frame.json')
  execFileSync('node', [join(ROOT, 'scripts/ios-tap-to-frame.mjs'), '--udid', opts.udid, '--a', bins.base, '--b', bins.head,
    '--blocks', String(opts.blocks), '--per-block', '26', '--stimulus', 'tap', '--tap', opts.tap, '--tap2', opts.tap2, '--out', tapOut], { env: helperEnv(opts.tier), stdio: ['ignore', 'ignore', 'inherit'] })
  const tap = JSON.parse(readFileSync(tapOut, 'utf8'))

  process.stderr.write('CPU, GPU, fps and bandwidth while scrolling (ABBA)…\n')
  const touch = await startTouch(opts.udid)
  const blocks = { base: [], head: [] }
  try {
    for (let k = 0; k < opts.cpuBlocks; k++) {
      const arm = ['base', 'head', 'head', 'base'][k % 4]
      const r = await cpuBlock(bins[arm], opts, touch)
      blocks[arm].push(r)
      process.stderr.write(`cpu block ${k} ${arm} helper=${r.helper.toFixed(1)}% host=${r.host.toFixed(1)}% gpu=${r.gpu.toFixed(0)}% fps=${r.fps.toFixed(1)}\n`)
    }
  } finally {
    touch.proc.kill()
  }

  process.stderr.write('a still frame from each, for SSIM…\n')
  await sleep(2000)
  // base twice: two encodes of the same screen by the same helper are the floor any head-vs-base SSIM sits under.
  for (const [arm, name] of [['base', 'base'], ['head', 'head'], ['base', 'base2']]) {
    rmSync(join(dir, `${name}.h264`), { force: true }) // a reused --out must not lend this run an older frame
    await stillFrame(bins[arm], opts, join(dir, `${name}.h264`))
  }
  const similarity = ssim(dir, 'head', 'base')
  const floor = ssim(dir, 'base2', 'base')
  const after = hostState(opts.udid)

  // A metric's blocks: one value per CPU block, so the interval resamples blocks as the tap probe's does.
  const per = (key) => ({ base: blocks.base.map((b) => [b[key]]), head: blocks.head.map((b) => [b[key]]) })
  const row = (metric, unit, key, extra = {}) => {
    const { base, head } = per(key)
    const ok = (bs) => bs.filter(([x]) => Number.isFinite(x))
    const b = ok(base), h = ok(head)
    return { metric, unit, base: b.length ? mean(b.flat()) : NaN, head: h.length ? mean(h.flat()) : NaN,
      interval: b.length > 1 && h.length > 1 ? bootstrapDiff(b, h) : null, ...extra }
  }
  const tapRows = Object.entries(tap.summary.kinds).filter(([, k]) => k.aMinusB).map(([kind, k]) => ({
    metric: `Tap to frame, ${kind === '0' ? 'first point (--tap)' : 'second point (--tap2)'}`, unit: 'ms', base: k.A.mean, head: k.B.mean, interval: k.aMinusB,
  }))
  const rows = [
    ...tapRows,
    row('Helper CPU while scrolling', '% of a core', 'helper'),
    row('Host CPU while scrolling', '% of a core, all processes', 'host'),
    row('GPU utilisation while scrolling', '%', 'gpu', { digits: 0 }),
    row('Frames per second', 'fps', 'fps', { lowerIsBetter: false }),
    // Not a win on its own: a softer picture also costs fewer bytes. Read it with the SSIM row.
    row('Bandwidth while scrolling', 'KB/s', 'kbps', { digits: 0 }),
    { metric: 'SSIM of a still frame', unit: 'head vs base; base vs base is the floor', base: floor, head: similarity, interval: null, digits: 3 },
  ]
  const report = [
    `### iOS helper benchmark: ${opts.base} vs working tree, tier ${opts.tier === '0' ? 'native' : opts.tier}`,
    '',
    markdownTable(rows),
    '',
    `Tap probe: ${opts.blocks} blocks, outliers ${tap.summary.outliers}, below floor ${tap.summary.belowFloor}, skipped ${JSON.stringify(tap.summary.skipped)}. CPU pass: ${opts.cpuBlocks} blocks of ${opts.cpuSecs} s, one value each, so its intervals rest on ${opts.cpuBlocks / 2} values an arm and are weaker than the tap rows'. Bandwidth is not a win unless head's SSIM is near base's.`,
    `Host before: load ${before.load.toFixed(1)}, CPU speed limit ${before.therm}, top ${before.top}. After: load ${after.load.toFixed(1)}, CPU speed limit ${after.therm}, top ${after.top}.`,
  ].join('\n')
  writeFileSync(join(dir, 'report.md'), `${report}\n`)
  writeFileSync(join(dir, 'cpu-blocks.json'), JSON.stringify(blocks, null, 2))
  process.stdout.write(`${report}\n\nraw results: ${dir}\n`)
}

main().catch((e) => { process.stderr.write(`${e.stack ?? e}\n`); process.exit(1) })
