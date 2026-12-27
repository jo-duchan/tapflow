import { describe, it, expect, afterEach, vi } from 'vitest'
import { mkdtempSync, renameSync, rmSync, statSync, readdirSync, writeFileSync, symlinkSync, mkdirSync, existsSync, readFileSync, lstatSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { AppObserver, fieldOf, keyboardOf, type AppTouch, type ObserverRead } from '../AppObserver'

// The host side of the app observer (#1135): the code inside the app answers a nonce written to `request`, and the
// agent judges what it reads. These hold that judgement; app-observer.m itself is measured on a simulator (AGENTS.md).

const UDID = 'D3290FCF-0000-0000-0000-000000000001'
let root: string
afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }) })

function setup(opts: { running?: boolean; deadlineMs?: number } = {}) {
  root = mkdtempSync(join(tmpdir(), 'observer-'))
  let n = 100n
  const asked: string[] = []
  const observer = new AppObserver(
    { appRunning: async () => opts.running ?? true },
    { root, deadlineMs: opts.deadlineMs ?? 300, pollMs: 2, nonce: () => ++n },
  )
  const dir = observer.dir(UDID)
  return { observer, dir, asked }
}

/** An answer as app-observer.m writes one: whole, or not there. Written in place, the agent's poll can read it empty,
 *  which it takes for no answer of its own (CI on #1571's merge: `unanswered` for `declined`). */
function writeAnswer(path: string, body: unknown) {
  writeFileSync(`${path}.tmp`, JSON.stringify(body), { mode: 0o600 })
  renameSync(`${path}.tmp`, path)
}

/**
 * Plays the app: answers each request it finds, the way app-observer.m does, with `body` filled in. Given `bundle`, it
 * answers only a request naming that bundle, as app-observer.m does; without one it answers any.
 */
function app(dir: string, body: (nonce: string) => Record<string, unknown> | undefined, bundle?: string) {
  let last = ''
  const timer = setInterval(() => {
    // Read once, not checked first: the agent takes the request back the moment it has an answer, and a read between
    // a check and the read threw ENOENT out of this timer, an unhandled error that failed the run (CI on #1165).
    let text: string
    try { text = readFileSync(join(dir, 'request'), 'utf8') } catch { return }
    const [nonce = '', asked] = text.split('\n')
    if (bundle !== undefined && asked !== bundle) return
    if (nonce === last) return
    last = nonce
    const answer = body(nonce)
    // A tree request's first line is `tree:<nonce>`; the answer is named by the nonce alone, as app-observer.m names it.
    if (answer) writeAnswer(join(dir, `${nonce.replace(/^(tree|reach):/, '')}.json`), answer)
  }, 1)
  return () => clearInterval(timer)
}

const KEYBOARD_UP = { shown: true, orientation: 1, rect: { x: 0, y: 0.62, width: 1, height: 0.38 } }

describe('asking the app', () => {
  it('reads the answer to its own nonce, and removes it', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const stop = app(dir, (nonce) => ({ nonce, bundle: 'com.app', pid: 1, keyboard: KEYBOARD_UP, field: { reason: 'no-focus' } }))
    const read = await observer.read(UDID, 'com.app')
    stop()
    expect(read).toEqual({ kind: 'answer', keyboard: KEYBOARD_UP, field: { reason: 'no-focus' } })
    expect(readdirSync(dir).filter((f) => f.endsWith('.json'))).toEqual([])
  })

  it('drops an answer for another app, rather than reading it as this one\'s', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const stop = app(dir, (nonce) => ({ nonce, bundle: 'com.other', pid: 1, keyboard: KEYBOARD_UP, field: {} }))
    const read = await observer.read(UDID, 'com.app')
    stop()
    expect(read.kind).toBe('silent')
  })

  // Every app observed since the boot watches the same directory, and one sent behind the app asked about can still
  // answer for a few seconds (iOS 27.0): first, so the read was dropped as another app's, or over the right answer.
  it('names the app it asks about, so only that app answers', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const requests: string[] = []
    const other = app(dir, (nonce) => ({ nonce, bundle: 'com.other', pid: 1, keyboard: {}, field: {} }), 'com.other')
    const asked = app(dir, (nonce) => {
      // Read here, before the answer: once there is one the agent takes the request back, and a timer of its own could
      // find it gone already (CI on #1589).
      requests.push(readFileSync(join(dir, 'request'), 'utf8'))
      return { nonce, bundle: 'com.app', pid: 2, keyboard: KEYBOARD_UP, field: { reason: 'no-focus' } }
    }, 'com.app')
    const read = await observer.read(UDID, 'com.app')
    other(); asked()
    expect(read).toEqual({ kind: 'answer', keyboard: KEYBOARD_UP, field: { reason: 'no-focus' } })
    expect(requests[0]).toBe('101\ncom.app')
  })

  // A suspended app cannot answer: the marker it wrote on DidEnterBackground says where it is, without the wait.
  it('reads an app behind the home screen as away, at once, from its background marker', async () => {
    const { observer, dir } = setup({ deadlineMs: 5_000 })
    await observer.prepare(UDID)
    writeFileSync(join(dir, 'background'), 'com.app')
    const started = Date.now()
    expect(await observer.read(UDID, 'com.app')).toEqual({ kind: 'away' })
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(existsSync(join(dir, 'request'))).toBe(false)
  })

  // CodeRabbit on #1236: a touch's landing asks how the app was when the touch was delivered, not when the answer comes.
  it('says the app was away at a time only if its background marker was there by then', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    writeFileSync(join(dir, 'background'), 'com.app')
    utimesSync(join(dir, 'background'), new Date(10_000), new Date(10_000))
    expect(await observer.isAway(UDID, 'com.app', 10_500)).toBe(true)
    // Home pressed after the touch: the marker is newer than it, so the app was still in front then.
    expect(await observer.isAway(UDID, 'com.app', 9_500)).toBe(false)
    expect(await observer.isAway(UDID, 'com.app')).toBe(true)
    expect(await observer.isAway(UDID, 'com.other', 10_500)).toBe(false)
    const gone = setup({ running: false })
    await gone.observer.prepare(UDID)
    expect(await gone.observer.isAway(UDID, 'com.app', 10_500)).toBe(true)
  })

  it('reads no answer as away when the app has no process, and as unknown when it has one', async () => {
    const gone = setup({ running: false })
    await gone.observer.prepare(UDID)
    expect(await gone.observer.read(UDID, 'com.app')).toEqual({ kind: 'away' })
    rmSync(root, { recursive: true, force: true })
    const silent = setup({ running: true })
    await silent.observer.prepare(UDID)
    expect(await silent.observer.read(UDID, 'com.app')).toEqual({ kind: 'silent' })
  })

  // An app installed and never opened, on the home screen: waiting out the deadline made each read there take ~2 s, and
  // Capture's default range kept the home-screen taps before the icon tap.
  it('reads an app with no process as away well before the deadline', async () => {
    root = mkdtempSync(join(tmpdir(), 'observer-'))
    const observer = new AppObserver({ appRunning: async () => false }, { root, deadlineMs: 2_000, pollMs: 2, processCheckMs: 20 })
    await observer.prepare(UDID)
    const t0 = Date.now()
    expect(await observer.read(UDID, 'com.app')).toEqual({ kind: 'away' })
    expect(Date.now() - t0).toBeLessThan(500)
    expect(readdirSync(observer.dir(UDID))).not.toContain('request')
  })

  // Pre-PR review: a marker left after the request was written (the app went to the background just then) is read at
  // the process check, not after the deadline.
  it('reads a background marker that appears while it waits as away, before the deadline', async () => {
    root = mkdtempSync(join(tmpdir(), 'observer-'))
    const observer = new AppObserver({ appRunning: async () => true }, { root, deadlineMs: 2_000, pollMs: 2, processCheckMs: 30 })
    await observer.prepare(UDID)
    // Written once the request is there (CodeRabbit on #1182): before it, the check ahead of the request would read it.
    const dir = observer.dir(UDID)
    const marker = setInterval(() => { if (existsSync(join(dir, 'request'))) { writeFileSync(join(dir, 'background'), 'com.app'); clearInterval(marker) } }, 1)
    const t0 = Date.now()
    expect(await observer.read(UDID, 'com.app')).toEqual({ kind: 'away' })
    expect(Date.now() - t0).toBeLessThan(500)
  })

  it('asks for the process again at the deadline, so an app that quit while it waited is away', async () => {
    root = mkdtempSync(join(tmpdir(), 'observer-'))
    const answers = [true, false]
    const observer = new AppObserver({ appRunning: async () => answers.shift() ?? false }, { root, deadlineMs: 80, pollMs: 2, processCheckMs: 10 })
    await observer.prepare(UDID)
    expect(await observer.read(UDID, 'com.app')).toEqual({ kind: 'away' })
    expect(answers).toEqual([])
  })

  it('reads a process check that fails as unknown, never as away', async () => {
    root = mkdtempSync(join(tmpdir(), 'observer-'))
    const observer = new AppObserver({ appRunning: async () => { throw new Error('simctl') } }, { root, deadlineMs: 80, pollMs: 2, processCheckMs: 10 })
    await observer.prepare(UDID)
    expect(await observer.read(UDID, 'com.app')).toEqual({ kind: 'silent' })
  })

  it('does not ask for the process when the app answers at once, and waits on when it has one', async () => {
    root = mkdtempSync(join(tmpdir(), 'observer-'))
    const appRunning = vi.fn(async () => true)
    const observer = new AppObserver({ appRunning }, { root, deadlineMs: 150, pollMs: 2, processCheckMs: 40 })
    await observer.prepare(UDID)
    const stop = app(observer.dir(UDID), (nonce) => ({ nonce, bundle: 'com.app', pid: 1, keyboard: KEYBOARD_UP, field: null }))
    expect((await observer.read(UDID, 'com.app')).kind).toBe('answer')
    stop()
    expect(appRunning).not.toHaveBeenCalled()
    // Running and silent: the read waits for the app to the deadline rather than calling it away, and asks again there,
    // since the app may have quit meanwhile (CodeRabbit on #1182).
    const t0 = Date.now()
    expect(await observer.read(UDID, 'com.app')).toEqual({ kind: 'silent' })
    expect(Date.now() - t0).toBeGreaterThanOrEqual(140)
    expect(appRunning).toHaveBeenCalledTimes(2)
  })

  // A keyboard probe and a field read are asked together after a key on the soft keyboard: a second request written
  // before the first is answered would replace it.
  it('asks one request at a time per device, so each gets its own answer', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const stop = app(dir, (nonce) => ({ nonce, bundle: 'com.app', pid: 1, keyboard: { shown: false, orientation: 1 }, field: { reason: 'no-focus', n: nonce } }))
    const reads = await Promise.all([observer.read(UDID, 'com.app'), observer.read(UDID, 'com.app')])
    stop()
    expect(reads.map((r) => r.kind)).toEqual(['answer', 'answer'])
    const nonces = reads.map((r) => (r.kind === 'answer' ? (r.field as { n: string }).n : ''))
    expect(new Set(nonces).size).toBe(2)
  })

  // An app that starts after its asker gave up would answer into a file nobody reads, holding a field's value.
  it('takes back a request nobody answered, and clears an answer that came too late for anyone', async () => {
    const { observer, dir } = setup({ running: true, deadlineMs: 50 })
    await observer.prepare(UDID)
    expect(await observer.read(UDID, 'com.app')).toEqual({ kind: 'silent' })
    expect(existsSync(join(dir, 'request'))).toBe(false)
    writeFileSync(join(dir, '42.json'), '{"field":{"value":"typed"}}')
    utimesSync(join(dir, '42.json'), new Date(Date.now() - 10_000), new Date(Date.now() - 10_000))
    await observer.read(UDID, 'com.app')
    expect(existsSync(join(dir, '42.json'))).toBe(false)
  })

  it('takes back its request once answered, so a process started next does not answer it again', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const stop = app(dir, (nonce) => ({ nonce, bundle: 'com.app', pid: 1, keyboard: KEYBOARD_UP, field: {} }))
    expect((await observer.read(UDID, 'com.app')).kind).toBe('answer')
    stop()
    expect(existsSync(join(dir, 'request'))).toBe(false)
  })

  it('removes an answer that lands after its asker gave up', async () => {
    root = mkdtempSync(join(tmpdir(), 'observer-'))
    const observer = new AppObserver({ appRunning: async () => true }, { root, deadlineMs: 20, pollMs: 2, lateAnswerMs: 60, nonce: () => 101n })
    const dir = observer.dir(UDID)
    await observer.prepare(UDID)
    expect((await observer.read(UDID, 'com.app')).kind).toBe('silent')
    writeFileSync(join(dir, '101.json'), '{"field":{"value":"typed"}}')
    await vi.waitFor(() => expect(existsSync(join(dir, '101.json'))).toBe(false), { timeout: 1000 })
  })

  // Behind reads on an app that stopped answering, a read can outwait the relay (5 s); asked then, it only holds up
  // the reads behind it.
  it('answers a read that waited in line longer than the relay waits as unknown, without asking', async () => {
    root = mkdtempSync(join(tmpdir(), 'observer-'))
    let asked = 0
    const observer = new AppObserver({ appRunning: async () => true }, {
      root, deadlineMs: 80, pollMs: 2, staleQueueMs: 40, nonce: () => BigInt(++asked),
    })
    await observer.prepare(UDID)
    const [first, second] = await Promise.all([observer.read(UDID, 'com.app'), observer.read(UDID, 'com.app')])
    expect([first.kind, second.kind]).toEqual(['silent', 'silent'])
    expect(asked).toBe(1)
  })

  it('asks nothing without an app to ask about', async () => {
    const { observer } = setup()
    expect(await observer.read(UDID, '')).toEqual({ kind: 'silent' })
  })
})

// Record-time observation: the app writes a report per touch-down while the agent records a person.
describe('asking the app for its tree (#1505)', () => {
  it('asks with `tree:<nonce>`, which an observer from before it reads as no request', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const seen: string[] = []
    const stop = app(dir, (line) => {
      seen.push(line)
      const nonce = line.replace(/^tree:/, '')
      return { nonce, bundle: 'com.app', pid: 7, tree: { nodes: [{ y: 2 }], orientation: 1 } }
    })
    const read = await observer.tree(UDID, 'com.app')
    stop()
    expect(seen).toEqual(['tree:101'])
    expect(read).toEqual({ kind: 'answer', nodes: [{ y: 2 }], orientation: 1, pid: 7 })
    expect(readdirSync(dir).filter((f) => f.endsWith('.json'))).toEqual([])
  })

  it('says the observer answers reach only when its tree answer does', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const stop = app(dir, (line) => ({ nonce: line.replace(/^tree:/, ''), bundle: 'com.app', pid: 7, reach: 1, tree: { nodes: [], orientation: 1 } }))
    expect(await observer.tree(UDID, 'com.app')).toEqual({ kind: 'answer', nodes: [], orientation: 1, pid: 7, reach: true })
    stop()
  })

  it('reads the app declining as declined, with its reason', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const stop = app(dir, (line) => ({ nonce: line.replace(/^tree:/, ''), bundle: 'com.app', pid: 7, tree: { why: 'inactive' } }))
    const read = await observer.tree(UDID, 'com.app')
    stop()
    expect(read).toEqual({ kind: 'declined', why: 'inactive', pid: 7 })
  })

  it('is unanswered, never silent, when an answer carries no tree or no pid, or names another request', async () => {
    for (const body of [
      (n: string) => ({ nonce: n, bundle: 'com.app', pid: 7 }),
      (n: string) => ({ nonce: n, bundle: 'com.app', tree: { nodes: [] } }),
      (n: string) => ({ nonce: `${n}9`, bundle: 'com.app', pid: 7, tree: { nodes: [] } }),
    ]) {
      const { observer, dir } = setup()
      await observer.prepare(UDID)
      const stop = app(dir, (line) => body(line.replace(/^tree:/, '')))
      expect(await observer.tree(UDID, 'com.app')).toEqual({ kind: 'unanswered' })
      stop()
    }
  })

  it('is silent only when the app was asked and the deadline passed', async () => {
    const { observer } = setup()
    await observer.prepare(UDID)
    expect(await observer.tree(UDID, 'com.app')).toEqual({ kind: 'silent' })
  })

  it('is unanswered when it was never asked: no directory, or a wait in line past the relay\'s', async () => {
    const unprepared = setup()
    expect(await unprepared.observer.tree(UDID, 'com.app')).toEqual({ kind: 'unanswered' })
    root = mkdtempSync(join(tmpdir(), 'observer-'))
    const slow = new AppObserver({ appRunning: async () => true }, { root, deadlineMs: 300, pollMs: 2, staleQueueMs: 50 })
    await slow.prepare(UDID)
    const [, tree] = await Promise.all([slow.read(UDID, 'com.app'), slow.tree(UDID, 'com.app')])
    expect(tree).toEqual({ kind: 'unanswered' })
  })

  it('waits behind a read in flight: one request at a time per device', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const order: string[] = []
    const stop = app(dir, (line) => {
      order.push(line)
      const nonce = line.replace(/^tree:/, '')
      return line.startsWith('tree:')
        ? { nonce, bundle: 'com.app', pid: 7, tree: { nodes: [], orientation: 1 } }
        : { nonce, bundle: 'com.app', pid: 7, keyboard: KEYBOARD_UP, field: { reason: 'no-focus' } }
    })
    const [read, tree] = await Promise.all([observer.read(UDID, 'com.app'), observer.tree(UDID, 'com.app')])
    stop()
    expect(order).toEqual(['101', 'tree:102'])
    expect(read.kind).toBe('answer')
    expect(tree.kind).toBe('answer')
  })
})

// #1505 PR C: where touches meant for elements land, asked inside the app.
describe('asking the app where touches land', () => {
  const TARGETS = [{ role: 'button', label: 'OK', frame: { x: 0, y: 0, width: 1, height: 0.1 } }]

  it('writes the targets beside the request before asking, 0600, and removes them once answered', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const seen: Array<{ line: string; targets?: string; mode?: number }> = []
    const stop = app(dir, (line) => {
      const nonce = line.replace(/^reach:/, '')
      const file = join(dir, `reach.${nonce}.json`)
      seen.push({ line, targets: existsSync(file) ? readFileSync(file, 'utf8') : undefined, mode: existsSync(file) ? statSync(file).mode & 0o777 : undefined })
      return { nonce, bundle: 'com.app', pid: 7, reach: { results: [{ state: 'runner' }] } }
    })
    const read = await observer.reach(UDID, 'com.app', TARGETS)
    stop()
    expect(seen).toEqual([{ line: 'reach:101', targets: JSON.stringify(TARGETS), mode: 0o600 }])
    expect(read).toEqual({ kind: 'answer', results: [{ state: 'runner' }], pid: 7 })
    expect(readdirSync(dir).filter((f) => f.includes('.json'))).toEqual([])
  })

  it('removes the targets when the app is silent, since they hold labels', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    expect(await observer.reach(UDID, 'com.app', TARGETS)).toEqual({ kind: 'silent' })
    expect(readdirSync(dir).filter((f) => f.startsWith('reach.'))).toEqual([])
  })

  it('reads the app declining as declined, and an answer with no results or no pid as unanswered', async () => {
    const cases: Array<[(n: string) => Record<string, unknown>, unknown]> = [
      [(n) => ({ nonce: n, bundle: 'com.app', pid: 7, reach: { why: 'turned' } }), { kind: 'declined', why: 'turned', pid: 7 }],
      [(n) => ({ nonce: n, bundle: 'com.app', pid: 7, reach: {} }), { kind: 'unanswered' }],
      [(n) => ({ nonce: n, bundle: 'com.app', reach: { results: [] } }), { kind: 'unanswered' }],
      [(n) => ({ nonce: n, bundle: 'com.app', pid: 7 }), { kind: 'unanswered' }],
    ]
    for (const [body, want] of cases) {
      const { observer, dir } = setup()
      await observer.prepare(UDID)
      const stop = app(dir, (line) => body(line.replace(/^reach:/, '')))
      expect(await observer.reach(UDID, 'com.app', TARGETS)).toEqual(want)
      stop()
    }
  })

  it('is unanswered when it was never asked: no directory, or a wait in line past the relay\'s', async () => {
    const { observer } = setup()
    expect(await observer.reach(UDID, 'com.app', TARGETS)).toEqual({ kind: 'unanswered' })
    root = mkdtempSync(join(tmpdir(), 'observer-'))
    const slow = new AppObserver({ appRunning: async () => true }, { root, deadlineMs: 300, pollMs: 2, staleQueueMs: 50 })
    await slow.prepare(UDID)
    const [, reach] = await Promise.all([slow.read(UDID, 'com.app'), slow.reach(UDID, 'com.app', TARGETS)])
    expect(reach).toEqual({ kind: 'unanswered' })
    expect(readdirSync(slow.dir(UDID)).filter((f) => f.startsWith('reach.'))).toEqual([])
  })
})

describe('the app\'s touch reports', () => {
  it('turns them on and off with the file the app looks for', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    await observer.watchTouches(UDID, true)
    expect(statSync(join(dir, 'touches')).mode & 0o777).toBe(0o600)
    await observer.watchTouches(UDID, false)
    expect(existsSync(join(dir, 'touches'))).toBe(false)
  })

  it('stops the reports and removes any left on disk', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    await observer.watchTouches(UDID, true)
    writeFileSync(join(dir, 'touch-1.json'), '{}')
    writeFileSync(join(dir, 'touch-2.json.tmp'), '{}')
    writeFileSync(join(dir, 'touch-2-end.json'), '{}')
    writeFileSync(join(dir, 'touch-3-end.json.tmp'), '{}')
    writeFileSync(join(dir, 'background'), 'com.app')
    await observer.stopTouches(UDID)
    expect(readdirSync(dir).sort()).toEqual(['background'])
  })

  // CodeRabbit on #1166: every gesture's pairing takes on its own, and two takes in flight read the same report.
  it('gives each report to one take, when takes overlap', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    for (let seq = 1; seq <= 5; seq++) writeFileSync(join(dir, `touch-${seq}.json`), JSON.stringify({ seq, at: seq, bundle: 'com.app', point: { x: 0.5, y: 0.5 }, moving: false }))
    const takes = await Promise.all([observer.takeTouches(UDID), observer.takeTouches(UDID), observer.takeTouches(UDID)])
    expect(takes.flat().map((t) => t.seq).sort()).toEqual([1, 2, 3, 4, 5])
  })

  // P2a: the verdict that follows a touch-down, and iOS's own count of a quick repeat.
  it('reads a verdict file beside the down reports, and the tap count a down report carries', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    writeFileSync(join(dir, 'touch-1.json'), JSON.stringify({ seq: 1, at: 10, bundle: 'com.app', point: { x: 0.5, y: 0.5 }, moving: false, tapCount: 2 }))
    writeFileSync(join(dir, 'touch-1-end.json'), JSON.stringify({ seq: 1, at: 10, bundle: 'com.app', acted: false }))
    writeFileSync(join(dir, 'touch-2-end.json'), JSON.stringify({ seq: 2, at: 11, bundle: 'com.app', acted: 'yes' }))
    writeFileSync(join(dir, 'touch-3-end.json'), JSON.stringify({ seq: 3, bundle: 'com.app', acted: true }))
    writeFileSync(join(dir, 'touch-4.json'), JSON.stringify({ seq: 4, at: 12, bundle: 'com.app', point: { x: 0, y: 0 }, moving: false, tapCount: 0 }))
    const taken = await observer.takeTouches(UDID)
    expect(taken).toEqual([
      { seq: 1, at: 10, bundle: 'com.app', observation: { point: { x: 0.5, y: 0.5 }, moving: false, tapCount: 2 } },
      { seq: 1, at: 10, bundle: 'com.app', end: true, acted: false },
      // Not a boolean: the verdict is unknown, not refused.
      { seq: 2, at: 11, bundle: 'com.app', end: true },
      { seq: 4, at: 12, bundle: 'com.app', observation: { point: { x: 0, y: 0 }, moving: false } },
    ])
    expect(readdirSync(dir).filter((f) => f.startsWith('touch-'))).toEqual([])
  })

  it('cuts a long label or identifier, which would fill the capture on every tap', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    writeFileSync(join(dir, 'touch-1.json'), JSON.stringify({ seq: 1, at: 1, bundle: 'com.app', point: { x: 0, y: 0 }, moving: false, element: { label: 'x'.repeat(5000), identifier: 'y'.repeat(5000), traits: 0 } }))
    const [t] = await observer.takeTouches(UDID) as AppTouch[]
    expect(t!.observation.element!.label).toHaveLength(256)
    expect(t!.observation.element!.identifier).toHaveLength(256)
  })

  // When the touch happened (#1296), read when the observer says it: zero is a touch that carried no time.
  it('reads the time the touch happened, when the report has one', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const write = (seq: number, extra: Record<string, unknown>) => writeFileSync(join(dir, `touch-${seq}.json`), JSON.stringify({ seq, at: 2000, bundle: 'com.app', point: { x: 0.5, y: 0.4 }, moving: false, ...extra }))
    write(1, { down: 1762.5 })
    write(2, { down: 0 })
    write(3, {})
    write(4, { down: 'soon' })
    const touches = await observer.takeTouches(UDID) as AppTouch[]
    expect(touches.map((t) => t.down)).toEqual([1762.5, undefined, undefined, undefined])
  })

  // #1428: the app's turn at the touch, from the same touch in the framebuffer and in the app's window. The List tab of an
  // iPhone held with its notch left (interface 270): framebuffer (0.11, 0.39), window (0.39, 0.89). A touch on a web view
  // says it too, where nothing else is said.
  it('reads the app\'s turn off the touch, only where the two points say one', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const write = (seq: number, point: { x: number; y: number }, extra: Record<string, unknown>) =>
      writeFileSync(join(dir, `touch-${seq}.json`), JSON.stringify({ seq, at: 1000 + seq, bundle: 'com.app', point, moving: false, ...extra }))
    write(1, { x: 0.11, y: 0.39 }, { windowPoint: { x: 0.39, y: 0.89 } })
    write(2, { x: 0.11, y: 0.39 }, { windowPoint: { x: 0.61, y: 0.11 } })
    write(3, { x: 0.2, y: 0.7 }, { windowPoint: { x: 0.2, y: 0.7 } })
    write(4, { x: 0.11, y: 0.39 }, { windowPoint: { x: 0.39, y: 0.89 }, surface: 'web' })
    // The middle of the screen is the middle in every turn, and a window narrower than the screen is no turn at all.
    write(5, { x: 0.5, y: 0.5 }, { windowPoint: { x: 0.5, y: 0.5 } })
    write(6, { x: 0.11, y: 0.39 }, { windowPoint: { x: 0.7, y: 0.89 } })
    write(7, { x: 0.11, y: 0.39 }, {})
    write(8, { x: 0.11, y: 0.39 }, { windowPoint: { x: '0.39', y: 0.89 } })
    const touches = await observer.takeTouches(UDID) as AppTouch[]
    expect(touches.map((t) => t.observation.interfaceTurn)).toEqual([270, 90, 0, 270, undefined, undefined, undefined, undefined])
  })

  it('takes whether the switch under the touch was on, with or without an element, and never on a surface', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const write = (seq: number, body: Record<string, unknown>) => writeFileSync(join(dir, `touch-${seq}.json`), JSON.stringify({ seq, at: 1000 + seq, bundle: 'com.app', point: { x: 0.5, y: 0.4 }, moving: false, ...body }))
    write(1, { on: true, element: { label: 'Wi-Fi', traits: 1 } })
    write(2, { on: false })
    write(3, { element: { label: 'Wi-Fi', traits: 1 } })
    write(4, { on: 1 })
    write(5, { on: true, surface: 'web' })
    const touches = await observer.takeTouches(UDID) as AppTouch[]
    expect(touches.map((t) => t.observation.checked)).toEqual([true, false, undefined, undefined, undefined])
    expect(touches.map((t) => 'checked' in t.observation)).toEqual([true, true, false, false, false])
  })

  it('reads each report once, oldest first, and keeps only what the protocol carries', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const write = (seq: number, body: Record<string, unknown>) => writeFileSync(join(dir, `touch-${seq}.json`), JSON.stringify({ seq, at: 1000 + seq, bundle: 'com.app', point: { x: 0.5, y: 0.4 }, moving: false, ...body }))
    write(2, { element: { label: 'Donuts', identifier: 'd', traits: 1, frame: { x: 0.1, y: 0.2, width: 0.3, height: 0.04 }, extra: 'x' }, windowPoint: { x: 0.5, y: 0.4 } })
    write(1, { moving: true })
    // A text input is named by its identifier only, whatever the file says.
    write(3, { element: { label: 'hunter2', identifier: 'form.password', traits: 262144, input: true } })
    write(4, { surface: 'keyboard', element: { label: 'q', traits: 1 } })
    // Ten sorts before two by name: the order is the app's sequence, not the file name's.
    write(10, { moving: false })
    writeFileSync(join(dir, 'touch-5.json'), 'not json')
    writeFileSync(join(dir, 'touch-6.json'), JSON.stringify({ seq: 6, at: 'soon', bundle: 'com.app', point: { x: 0, y: 0 } }))
    const touches = await observer.takeTouches(UDID) as AppTouch[]
    expect(touches.map((t) => t.seq)).toEqual([1, 2, 3, 4, 10])
    expect(touches[0]!.observation).toEqual({ point: { x: 0.5, y: 0.4 }, moving: true })
    expect(touches[1]!.observation.element).toEqual({ label: 'Donuts', identifier: 'd', traits: 1, frame: { x: 0.1, y: 0.2, width: 0.3, height: 0.04 } })
    expect(touches[2]!.observation.element).toEqual({ identifier: 'form.password', traits: 262144, input: true })
    expect(touches[3]!.observation).toEqual({ point: { x: 0.5, y: 0.4 }, moving: false, surface: 'keyboard' })
    expect(readdirSync(dir).filter((f) => f.startsWith('touch-'))).toEqual([])
    expect(await observer.takeTouches(UDID)).toEqual([])
  })
})

describe('preparing a device', () => {
  it('makes the directory private and empties what a previous boot left', async () => {
    const { observer, dir } = setup()
    mkdirSync(dir, { recursive: true })
    for (const f of ['7.json', 'request', 'background']) writeFileSync(join(dir, f), 'old')
    await observer.prepare(UDID)
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    // The marker stays: a device picked up again may hold the app suspended behind the home screen.
    expect(readdirSync(dir)).toEqual(['background'])
  })

  it('replaces a symlink rather than following it', async () => {
    const { observer, dir } = setup()
    const elsewhere = join(root, 'elsewhere')
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, 'keep'), 'x')
    symlinkSync(elsewhere, dir)
    await observer.prepare(UDID)
    expect(lstatSync(dir).isSymbolicLink()).toBe(false)
    expect(existsSync(join(elsewhere, 'keep'))).toBe(true)
  })
})

describe('what a read becomes', () => {
  const answer = (keyboard: unknown, field: unknown): ObserverRead => ({ kind: 'answer', keyboard, field })

  it('reads away as the runner\'s "not in front", and silence as unknown', () => {
    expect(keyboardOf({ kind: 'away' })).toEqual({ shown: null, onHome: true })
    expect(keyboardOf({ kind: 'silent' })).toEqual({ shown: null })
    expect(fieldOf({ kind: 'away' })).toEqual({ field: null, reason: 'no-app' })
    expect(fieldOf({ kind: 'silent' })).toEqual({ field: null, reason: 'failed' })
  })

  it('reads the keyboard through the runner\'s parser, turned for a landscape app', () => {
    expect(keyboardOf(answer(KEYBOARD_UP, {}))).toMatchObject({ shown: true, onHome: false, rect: { x: 0, y: 0.62 } })
    // UIInterfaceOrientation 4 (landscape left): the interface rect is turned onto the portrait framebuffer.
    const turned = keyboardOf(answer({ shown: true, orientation: 4, rect: { x: 0, y: 0.483, width: 1, height: 0.517 } }, {}))
    expect(turned.rect?.height).toBeCloseTo(1)
    expect(turned.rect?.width).toBeCloseTo(0.517)
  })

  // An app keeps running for a while after Home (iOS 27: answering 3 s later), so its answer carries its state.
  it('reads an answer from the background as not in front, and an inactive app\'s raised keyboard as unknown', () => {
    expect(keyboardOf(answer({ ...KEYBOARD_UP, state: 2 }, {}))).toEqual({ shown: null, onHome: true })
    expect(fieldOf(answer({ ...KEYBOARD_UP, state: 2 }, { reason: 'secure' }))).toEqual({ field: null, reason: 'no-app' })
    expect(keyboardOf(answer({ ...KEYBOARD_UP, state: 1 }, {}))).toEqual({ shown: null })
    // Down while inactive is down: the permission alert's Allow is an app tap, as it was.
    expect(keyboardOf(answer({ shown: false, orientation: 1, state: 1 }, {}))).toEqual({ shown: false, onHome: false })
    expect(keyboardOf(answer({ ...KEYBOARD_UP, state: 0 }, {}))).toMatchObject({ shown: true })
  })

  it('keeps a secure field\'s value out, and reads a field it cannot vouch for as secure', () => {
    const frame = { x: 0, y: 100, width: 300, height: 34 }
    expect(fieldOf(answer({}, { identifier: 'pw', placeholder: 'Password', frame, type: 'secure', reason: 'secure', value: 'leak' }))).toMatchObject({
      field: { identifier: 'pw', secure: true }, reason: 'secure',
    })
    expect(fieldOf(answer({}, { identifier: 'pw', placeholder: '', frame, type: 'secure', value: 'leak' })).field).not.toHaveProperty('value')
    // A WKWebView's field, or any responder not one of UIKit's text classes: the observer says secure, never false.
    expect(fieldOf(answer({}, { reason: 'secure', keyboard: KEYBOARD_UP }))).toMatchObject({ field: null, reason: 'secure' })
  })
})

// #1404: typing from inside the app. The request is `insert.<bundle>.<nonce>`; app-observer.m claims it by renaming it to
// `claimed.<bundle>.<nonce>` before acting, so the agent's take-back and the claim cannot both succeed.
describe('inserting through the app', () => {
  /** Plays the app's side of an insert: claims each request for `bundle`, then answers with `outcome` (or not). */
  function inserter(dir: string, bundle: string, outcome: Record<string, unknown> | undefined, seen: Array<Record<string, unknown>> = []) {
    const timer = setInterval(() => {
      for (const name of readdirSync(dir)) {
        const m = new RegExp(`^insert\\.${bundle.replace(/\./g, '\\.')}\\.(\\d+)$`).exec(name)
        if (!m) continue
        const claimed = join(dir, `claimed.${bundle}.${m[1]}`)
        try { renameSync(join(dir, name), claimed) } catch { continue }
        seen.push(JSON.parse(readFileSync(claimed, 'utf8')) as Record<string, unknown>)
        rmSync(claimed, { force: true })
        if (outcome) writeAnswer(join(dir, `${m[1]}.json`), { nonce: m[1], bundle, pid: 1, insert: outcome })
      }
    }, 1)
    return () => clearInterval(timer)
  }

  it('says a pid started with the observer only while it is the app\'s process, by a plain started file naming the bundle', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tfo-started-'))
    let current: number | null = 4242
    const observer = new AppObserver({ appRunning: async () => true, appPid: async () => current }, { root })
    const dir = observer.dir(UDID)
    await observer.prepare(UDID)
    writeFileSync(join(dir, 'started.4242'), 'com.app', { mode: 0o600 })
    expect(await observer.startedIn(UDID, 'com.app', 4242)).toBe(true)
    expect(await observer.startedIn(UDID, 'com.other', 4242)).toBe(false)
    // The app reopened from its icon runs as another process: the recorded pid's file no longer speaks for it (CodeRabbit).
    current = 5000
    expect(await observer.startedIn(UDID, 'com.app', 4242)).toBe(false)
    current = null
    expect(await observer.startedIn(UDID, 'com.app', 4242)).toBe(false)
    current = 4243
    expect(await observer.startedIn(UDID, 'com.app', 4243)).toBe(false)
    const elsewhere = join(dir, 'elsewhere')
    writeFileSync(elsewhere, 'com.app')
    symlinkSync(elsewhere, join(dir, 'started.77'))
    current = 77
    expect(await observer.startedIn(UDID, 'com.app', 77)).toBe(false)
    // A new boot starts over: the files a previous boot's processes wrote are not this one's.
    current = 4242
    await observer.prepare(UDID)
    expect(await observer.startedIn(UDID, 'com.app', 4242)).toBe(false)
    // A host that cannot say which process is the app's: no process is taken as the recorded one.
    writeFileSync(join(dir, 'started.4242'), 'com.app', { mode: 0o600 })
    expect(await new AppObserver({ appRunning: async () => true }, { root }).startedIn(UDID, 'com.app', 4242)).toBe(false)
    expect(await new AppObserver({ appRunning: async () => true, appPid: async () => { throw new Error('simctl') } }, { root }).startedIn(UDID, 'com.app', 4242)).toBe(false)
    rmSync(root, { recursive: true, force: true })
  })

  it('says the observer types on request when its answer does', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const stop = app(dir, (nonce) => ({ nonce, bundle: 'com.app', pid: 1, keyboard: KEYBOARD_UP, field: { reason: 'no-focus' }, insert: 1 }))
    const read = await observer.read(UDID, 'com.app')
    stop()
    expect(read).toMatchObject({ kind: 'answer', insert: true })
  })

  it('sends the text and replace, and reads the app\'s outcome; nothing of it stays on disk', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const seen: Array<Record<string, unknown>> = []
    const stop = inserter(dir, 'com.app', { result: 'inserted', landed: 'exact' }, seen)
    const outcome = await observer.insert(UDID, 'com.app', 'hunter2', true, 500, () => true)
    stop()
    expect(outcome).toEqual({ kind: 'answered', result: 'inserted', landed: 'exact' })
    expect(seen).toEqual([{ text: 'hunter2', replace: true }])
    expect(readdirSync(dir)).toEqual([])
  })

  it('takes the request back at once, as never sent, when the marker cannot be sent', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    expect(await observer.insert(UDID, 'com.app', 'hunter2', false, 5_000, () => false)).toEqual({ kind: 'not-sent' })
    expect(readdirSync(dir)).toEqual([])
  })

  it('takes back a request no app claimed: nothing was typed', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const outcome = await observer.insert(UDID, 'com.app', 'hunter2', false, 50, () => true)
    expect(outcome).toEqual({ kind: 'not-taken' })
    expect(readdirSync(dir)).toEqual([])
  })

  it('reports a request the app claimed and did not answer as claimed, never as not taken', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const stop = inserter(dir, 'com.app', undefined)
    const outcome = await observer.insert(UDID, 'com.app', 'x', false, 50, () => true)
    stop()
    expect(outcome).toEqual({ kind: 'claimed' })
  })

  it('is not claimed by another app whose bundle id begins the same', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const stop = inserter(dir, 'com.app.2', { result: 'inserted', landed: 'exact' })
    const outcome = await observer.insert(UDID, 'com.app', 'x', false, 50, () => true)
    stop()
    expect(outcome).toEqual({ kind: 'not-taken' })
  })

  it('does not write a request for a bundle id that could leave the directory', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    // `join` folds the `..`: unchecked, the text would be written beside the directory, in `root`.
    // Looked at while the insert waits: unchecked, the take-back at its end would remove the stray file again.
    const pending = observer.insert(UDID, 'x/../../escape', 'secret', false, 200, () => true)
    await new Promise((r) => setTimeout(r, 50))
    expect(readdirSync(root).filter((f) => f.startsWith('escape'))).toEqual([])
    expect(await pending).toEqual({ kind: 'not-sent' })
    expect(readdirSync(dir)).toEqual([])
  })

  it('keeps a request in flight out of the answer sweep, and sweeps one left long ago', async () => {
    const { observer, dir } = setup()
    await observer.prepare(UDID)
    const old = join(dir, 'insert.com.app.7')
    writeFileSync(old, '{"text":"left"}', { mode: 0o600 })
    utimesSync(old, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000))
    // Older than an answer is kept, younger than a request an agent left: one still in flight (an app busy for seconds).
    const fresh = join(dir, 'claimed.com.other.8')
    writeFileSync(fresh, '{"text":"now"}', { mode: 0o600 })
    utimesSync(fresh, new Date(Date.now() - 10_000), new Date(Date.now() - 10_000))
    const stop = app(dir, (nonce) => ({ nonce, bundle: 'com.app', pid: 1, keyboard: KEYBOARD_UP, field: { reason: 'no-focus' } }))
    await observer.read(UDID, 'com.app')
    stop()
    expect(existsSync(old)).toBe(false)
    expect(existsSync(fresh)).toBe(true)
  })
})

// The first tree after a launch: the app is still coming up, and the runner could not read it sooner.
describe('the first tree of a launched process', () => {
  async function first(opts: { answerAt?: number; started?: string; pid?: number; pids?: (number | null)[]; away?: number }) {
    root = mkdtempSync(join(tmpdir(), 'observer-'))
    const pids = [...(opts.pids ?? [])]
    const observer = new AppObserver({ appRunning: async () => true, appPid: async () => (pids.length ? pids.shift()! : 7) },
      { root, deadlineMs: 60, launchDeadlineMs: 400, launchRecheckMs: 60, pollMs: 2, processCheckMs: 10 })
    await observer.prepare(UDID)
    const dir = observer.dir(UDID)
    if (opts.started) writeFileSync(join(dir, 'started.7'), opts.started)
    if (opts.away) setTimeout(() => writeFileSync(join(dir, 'background'), 'com.app'), opts.away)
    let late: ReturnType<typeof setTimeout> | undefined
    const from = Date.now()
    const stop = opts.answerAt === undefined ? () => {} : app(dir, (nonce) => {
      const n = nonce.replace('tree:', '')
      late = setTimeout(() => writeAnswer(join(dir, `${n}.json`), { nonce: n, bundle: 'com.app', pid: 7, tree: { nodes: [], orientation: 1 } }), opts.answerAt)
      return undefined
    })
    const read = await observer.tree(UDID, 'com.app', opts.pid)
    stop()
    clearTimeout(late)
    return { kind: read.kind, ms: Date.now() - from }
  }

  it('is awaited past the usual deadline when the process loaded its observer', async () => {
    expect((await first({ pid: 7, started: 'com.app', answerAt: 150 })).kind).toBe('answer')
  })

  it.each([
    ['a process that never loaded it', { pid: 7 }],
    ['another app\'s record under that pid', { pid: 7, started: 'com.other' }],
    ['another process than the launched one', { pid: 8, started: 'com.app' }],
    ['a read that is not the first', { started: 'com.app' }],
  ])('has the usual deadline for %s', async (_, opts) => {
    const { kind, ms } = await first({ ...opts, answerAt: 250 })
    expect(kind).toBe('silent')
    expect(ms).toBeLessThan(230)
  })

  it('expires when the app never answers', async () => {
    const { kind, ms } = await first({ pid: 7, started: 'com.app' })
    expect(kind).toBe('silent')
    expect(ms).toBeGreaterThanOrEqual(390)
  })

  it.each([
    ['crashed as it came up', { pids: [null] }],
    ['crashed later in the wait', { pids: [7, null] }],
    ['went behind the home screen', { away: 30 }],
    ['went behind it later in the wait', { away: 100 }],
  ])('ends when the app %s', async (_, opts) => {
    const { kind, ms } = await first({ pid: 7, started: 'com.app', ...opts })
    expect(kind).toBe('away')
    expect(ms).toBeLessThan(300)
  })

  // Its `started` file outlives it, and the app reopened from its icon is another process.
  it('ends as silent when another process of the app runs', async () => {
    const { kind, ms } = await first({ pid: 7, started: 'com.app', pids: [8] })
    expect(kind).toBe('silent')
    expect(ms).toBeLessThan(300)
  })

  it('asks for the process one at a time, however slow the answer', async () => {
    root = mkdtempSync(join(tmpdir(), 'observer-'))
    let asking = 0
    let most = 0
    let asked = 0
    const appPid = async () => {
      asked++
      most = Math.max(most, ++asking)
      await new Promise((r) => setTimeout(r, 60))
      asking--
      return 7
    }
    const observer = new AppObserver({ appRunning: async () => true, appPid },
      { root, deadlineMs: 20, launchDeadlineMs: 300, launchRecheckMs: 20, pollMs: 2, processCheckMs: 10 })
    await observer.prepare(UDID)
    writeFileSync(join(observer.dir(UDID), 'started.7'), 'com.app')
    await observer.tree(UDID, 'com.app', 7)
    expect(most).toBe(1)
    expect(asked).toBeGreaterThan(1)
  })

  // Two reads in line together: the second waits behind the first, and is not the first when its turn comes.
  it('is one read a process: the next has the usual deadline, a new process its own', async () => {
    root = mkdtempSync(join(tmpdir(), 'observer-'))
    const order = [7, 7, 8, 7]
    const ends: number[] = []
    const observer = new AppObserver({ appRunning: async () => true, appPid: async () => order[ends.length]! }, { root, deadlineMs: 40, launchDeadlineMs: 200, pollMs: 2, processCheckMs: 10 })
    await observer.prepare(UDID)
    for (const pid of [7, 8]) writeFileSync(join(observer.dir(UDID), `started.${pid}`), 'com.app')
    const from = Date.now()
    await Promise.all(order.map((pid) => observer.tree(UDID, 'com.app', pid).then(() => ends.push(Date.now() - from))))
    const took = ends.map((e, i) => e - (ends[i - 1] ?? 0))
    expect(took[0]).toBeGreaterThanOrEqual(195)
    expect(took[1]).toBeLessThan(150)
    expect(took[2]).toBeGreaterThanOrEqual(195)
    expect(took[3]).toBeLessThan(150)
  })
})

// An app that let a tree request pass in silence (#1505): waited for in the background, while its reads go to the runner.
describe('waiting for a silent app to answer', () => {
  const request = (dir: string) => { try { return readFileSync(join(dir, 'request'), 'utf8') } catch { return undefined } }

  /** A clock that moves only when the wait sleeps; `each` runs at every look, as the app or another read would. */
  async function waiting(each: (turn: number, dir: string, observer: AppObserver, stop: AbortController) => unknown, expiryMs = 1_000) {
    root = mkdtempSync(join(tmpdir(), 'observer-'))
    let t = 0
    let turn = 0
    let n = 100n
    const stop = new AbortController()
    const observer: AppObserver = new AppObserver({ appRunning: async () => true }, {
      root, deadlineMs: 60, pollMs: 2, awaitPollMs: 50, nonce: () => ++n, now: () => t,
      sleep: async (ms) => { t += ms; await each(++turn, dir, observer, stop) },
    })
    const dir = observer.dir(UDID)
    await observer.prepare(UDID)
    const end = await observer.awaitAnswer(UDID, 'com.app', stop.signal, expiryMs)
    return { end, at: t, dir }
  }
  const answer = (dir: string, nonce: string, bundle = 'com.app') =>
    writeAnswer(join(dir, `${nonce}.json`), { nonce, bundle, pid: 1, tree: { why: 'inactive' } })

  it('leaves one tree request for the app, and ends when the app answers it', async () => {
    const seen: Array<string | undefined> = []
    const { end, at, dir } = await waiting((turn, d) => {
      seen.push(request(d))
      if (turn === 4) answer(d, '101')
    })
    expect(end).toBe('answered')
    expect(at).toBe(200)
    expect(seen).toEqual(Array(4).fill('tree:101\ncom.app'))
    expect(readdirSync(dir)).toEqual([])
  })

  it('expires, and takes its request back', async () => {
    const { end, at, dir } = await waiting((turn, d) => { if (turn === 2) answer(d, '101', 'com.other') })
    expect(end).toBe('expired')
    expect(at).toBe(1_000)
    expect(readdirSync(dir)).toEqual([])
  })

  it('stops when told to, and takes its request back', async () => {
    const { end, dir } = await waiting((turn, _d, _o, stop) => { if (turn === 3) stop.abort() })
    expect(end).toBe('stopped')
    expect(readdirSync(dir)).toEqual([])
  })

  it('writes its request again each second, for a process that starts while it waits', async () => {
    const inodes: number[] = []
    await waiting((_turn, d) => { inodes.push(statSync(join(d, 'request')).ino) }, 2_500)
    expect(inodes.filter((ino, i) => i > 0 && ino !== inodes[i - 1])).toHaveLength(2)
  })

  it('does not ask again when the app answered while the request waited in line', async () => {
    let after: string | undefined = 'not looked'
    const { end } = await waiting(async (turn, d, observer) => {
      if (turn !== 1) { after = request(d); return }
      void observer.read(UDID, 'com.app')
      await vi.waitFor(() => expect(request(d)).toBe('102\ncom.app'), { interval: 1 })
      setTimeout(() => answer(d, '101'), 10)   // inside the read's 60 ms, so before the queued write
    })
    expect(end).toBe('answered')
    expect(after).toBeUndefined()
  })

  it('does not write over a read in flight, and asks again behind it', async () => {
    let read: Promise<ObserverRead> | undefined
    const during: Array<string | undefined> = []
    let after: string | undefined
    const { end } = await waiting(async (turn, d, observer) => {
      if (turn === 1) {
        read = observer.read(UDID, 'com.app')
        await vi.waitFor(() => expect(request(d)).toBe('102\ncom.app'), { interval: 1 })
        const timer = setInterval(() => during.push(request(d)), 1)
        void read.finally(() => clearInterval(timer))
      }
      if (turn === 2) { after = request(d); answer(d, '101') }
    })
    expect(end).toBe('answered')
    expect((await read)?.kind).toBe('silent')
    expect(during.length).toBeGreaterThan(0)
    expect(during.filter((r) => r !== undefined && r !== '102\ncom.app')).toEqual([])
    expect(after).toBe('tree:101\ncom.app')
  })
})

// #1537: `UISwitch` flips only when its recogniser began before the lift. The app is asked whether it got the touch, and
// says in `switch` when the switch under it took hold.
describe('awaiting the switch under a finger', () => {
  const DOWN = 1_000_000

  /** `step(n)` runs at the n-th sleep, on a clock that moves only by sleeping. The app's tree said `lift` unless told. */
  async function awaiting(step: (n: number, dir: string, answer: () => void) => void, opts: { lift?: boolean; bundle?: string; contact?: number; stillDown?: () => boolean } = {}) {
    root = mkdtempSync(join(tmpdir(), 'observer-'))
    let t = DOWN + (opts.contact ?? 50), n = 0
    let nonce = 100n
    let asked: string | undefined
    const answer = () => writeFileSync(join(observer.dir(UDID), `${asked!.split('\n')[0]}.json`), '{}')
    const observer = new AppObserver({ appRunning: async () => true }, {
      root, pollMs: 5, deadlineMs: 300, nonce: () => ++nonce, now: () => t,
      sleep: async (ms) => { t += ms; asked ??= readFileSync(join(observer.dir(UDID), 'lift'), 'utf8'); step(++n, observer.dir(UDID), answer) },
    })
    await observer.prepare(UDID)
    const stop = app(observer.dir(UDID), (id) => ({ nonce: id.replace('tree:', ''), bundle: 'com.app', pid: 1, tree: { nodes: [] }, ...(opts.lift === false ? {} : { lift: 1 }) }))
    await observer.tree(UDID, 'com.app')
    stop()
    const wait = () => { const from = t; return observer.awaitSwitch(UDID, opts.bundle ?? 'com.app', DOWN, opts.stillDown).then((outcome) => ({ outcome, waited: t - from })) }
    return { got: await wait(), asked, wait, dir: observer.dir(UDID) }
  }
  const say = (dir: string, down: number, held: boolean) => writeFileSync(join(dir, 'switch'), JSON.stringify({ down, held }))

  it('asks with the bundle and when the finger went down, and lifts once the app has the touch and it is on no switch', async () => {
    const { got, asked, dir } = await awaiting((n, _dir, answer) => { if (n === 2) answer() })
    expect(got).toEqual({ outcome: 'none', waited: 10 })
    expect(asked?.split('\n').slice(1)).toEqual(['com.app', String(DOWN)])
    // Taken back with its answer: a process that starts later would answer it.
    await vi.waitFor(() => expect(readdirSync(dir)).toEqual([]))
  })

  it('does not take the switch an earlier touch was on for this one', async () => {
    const { got } = await awaiting((n, dir, answer) => { if (n === 1) { say(dir, DOWN - 60, true); answer() } })
    expect(got).toEqual({ outcome: 'none', waited: 5 })
  })

  it('waits until the switch has taken hold, past the answer and however long past the minimum contact', async () => {
    const { got } = await awaiting((n, dir, answer) => {
      if (n === 20) { say(dir, DOWN - 4, false); answer() }
      if (n === 100) say(dir, DOWN - 4, true)
    })
    expect(got).toEqual({ outcome: 'held', waited: 500 })
  })

  it('gives up on a switch at its expiry', async () => {
    const { got } = await awaiting((n, dir) => { if (n === 1) say(dir, DOWN, false) })
    expect(got).toEqual({ outcome: 'expired', waited: 2_000 })
  })

  it('lifts before a touch turns into a long press when the app never says it got it, and does not ask that app again', async () => {
    const { got, wait } = await awaiting(() => {})
    expect(got).toEqual({ outcome: 'unseen', waited: 350 })
    expect(await wait()).toEqual({ outcome: 'none', waited: 0 })
  })

  it('counts a person\'s own contact towards that, and does not hold an app\'s silence against it when there was no time', async () => {
    expect((await awaiting(() => {}, { contact: 160 })).got).toEqual({ outcome: 'unseen', waited: 240 })
    rmSync(root, { recursive: true, force: true })
    const { got } = await awaiting((n, _dir, answer) => { if (n === 1) answer() }, { contact: 380 })
    expect(got).toEqual({ outcome: 'none', waited: 5 })
    rmSync(root, { recursive: true, force: true })
    const late = await awaiting(() => {}, { contact: 380 })
    expect(late.got).toEqual({ outcome: 'unseen', waited: 20 })
    expect(await late.wait()).toEqual({ outcome: 'unseen', waited: 0 })   // asked again
  })

  it('stops once the finger was lifted without it, and goes on asking that app', async () => {
    let down = true
    const { got, wait } = await awaiting((n, dir) => { if (n === 1) say(dir, DOWN, false); if (n === 3) down = false }, { stillDown: () => down })
    expect(got).toEqual({ outcome: 'none', waited: 15 })
    down = true
    expect((await wait()).outcome).toBe('expired')
  })

  it('does not ask an app whose tree did not say it answers, or another app', async () => {
    for (const opts of [{ lift: false }, { bundle: 'com.other' }]) {
      const { got, asked } = await awaiting(() => {}, opts)
      expect(got).toEqual({ outcome: 'none', waited: 0 })
      expect(asked).toBeUndefined()
      rmSync(root, { recursive: true, force: true })
    }
  })
})
