import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { EventEmitter } from 'events'
import { readFileSync } from 'fs'
import { PassThrough } from 'stream'
import type { ChildProcessWithoutNullStreams } from 'child_process'
import type { ReachTarget } from '@tapflowio/protocol'
import { AdbWrapper } from '../AdbWrapper.js'
import type { AdbRunner } from '../adb.js'

const A = 'emulator-5554'
const B = 'emulator-5556'
const screen = (text: string) => `<?xml version="1.0"?><hierarchy rotation="0"><node text="${text}" bounds="[0,0][10,10]" /></hierarchy>`
const UNREAD = { state: 'unknown', reason: 'no point of it could be read' }
const REACHED = { state: 'reachable', point: [0.5, 0.5], atCentre: true, frame: { x: 0, y: 0, width: 1, height: 1 } }

/** A device: what is on its screen, and its field server as `Focused.handle` keeps connections. */
function device(opts: { canKeep?: boolean } = {}) {
  const child = new EventEmitter() as ChildProcessWithoutNullStreams
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  Object.assign(child, { stdin, stdout, stderr: new PassThrough(), kill: vi.fn(() => { setImmediate(() => child.emit('exit', 0, null)); return true }) })
  const d = {
    child, shows: 'one', ops: [] as string[], reachAsked: [] as string[][], reach: [] as object[][],
    connection: 'none' as 'none' | 'kept' | 'held', failKept: false,
  }
  stdin.setEncoding('utf8')
  stdin.on('data', (chunk: string) => {
    for (const line of chunk.split('\n').filter(Boolean)) {
      const [id, op, b64] = line.split(' ')
      const on = d.connection
      if (d.connection === 'kept' && op !== 'dump' && op !== 'ping') d.connection = 'none'
      d.ops.push(op === 'dump' ? `dump:${on === 'none' ? 'new' : on}` : op!)
      let out = '{}'
      if (op === 'hold') { d.connection = 'held'; out = '{"held":true}' }
      if (op === 'release') d.connection = 'none'
      if (op === 'dump-keep' && opts.canKeep !== false) d.connection = 'kept'
      if (op === 'dump' || op === 'dump-keep') {
        const xml = Buffer.from(screen(d.shows)).toString('base64')
        out = op === 'dump' && on === 'kept' && d.failKept ? '{"error":"gone"}' : `{${op === 'dump-keep' && opts.canKeep !== false ? '"kept":true,' : ''}"xml":"${xml}"}`
      }
      if (op === 'reach') {
        const asked = JSON.parse(Buffer.from(b64!, 'base64').toString('utf8')) as Array<{ id?: string }>
        d.reachAsked.push(asked.map((t) => t.id ?? ''))
        const results = d.reach.shift()
        if (!results) out = '{"error":"gone"}'
        else out = JSON.stringify({ results })
      }
      stdout.write(`${id} ${out}\n`)
    }
  })
  setImmediate(() => stdout.write('READY\n'))
  return d
}

function adbOf(devices: Record<string, ReturnType<typeof device>>, now?: () => number, sleep?: (ms: number) => Promise<void>) {
  const runner = {
    exec: vi.fn(async (...args: string[]) => (args.includes('dev.tapflow.uidump.TreeDump') ? `${screen('one-shot')}\n` : '')),
    execInput: vi.fn(async () => ''),
    spawnPiped: vi.fn((...args: string[]) => devices[args[1]!]!.child),
  }
  return { adb: new AdbWrapper(runner as unknown as AdbRunner, now, sleep), runner }
}
const still = { actedRecently: () => false }
const acted = { actedRecently: () => true }

describe('tree dumps that share a connection', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) })
  afterEach(() => { vi.useRealTimers() })

  it('reads a still screen again on the connection the first read left up', async () => {
    const d = device()
    const { adb } = adbOf({ [A]: d })
    for (let i = 0; i < 4; i++) expect(await adb.dumpUiHierarchy(A, 10, still)).toBe(screen('one'))
    expect(d.ops).toEqual(['dump-keep', 'dump-keep', 'dump:kept', 'dump:kept'])
  })

  it('connects anew for every read soon after an action', async () => {
    const d = device()
    const { adb } = adbOf({ [A]: d })
    for (let i = 0; i < 3; i++) await adb.dumpUiHierarchy(A, 10, acted)
    expect(d.ops).toEqual(['dump-keep', 'dump-keep', 'dump-keep'])
  })

  it('reads a screen that changed again on a new connection, and answers with that read', async () => {
    const d = device()
    const { adb } = adbOf({ [A]: d })
    await adb.dumpUiHierarchy(A, 10, still)
    await adb.dumpUiHierarchy(A, 10, still)
    d.shows = 'result'
    d.child.stdin.on('data', () => { if (d.ops.at(-1) === 'dump:kept') d.shows = 'result and error' })
    expect(await adb.dumpUiHierarchy(A, 10, still)).toBe(screen('result and error'))
    expect(d.ops).toEqual(['dump-keep', 'dump-keep', 'dump:kept', 'dump-keep'])
  })

  // Its first answer may be a moment old: an error that follows a result was then missed by the next step's read.
  it('connects anew for the read after a new screen, and trusts it once two agree', async () => {
    const d = device()
    const { adb } = adbOf({ [A]: d })
    for (let i = 0; i < 3; i++) await adb.dumpUiHierarchy(A, 10, still)
    d.shows = 'result'
    d.ops.length = 0
    for (let i = 0; i < 3; i++) await adb.dumpUiHierarchy(A, 10, still)
    expect(d.ops).toEqual(['dump:kept', 'dump-keep', 'dump-keep', 'dump:kept'])
  })

  // A kept read of a screen that never settles waits its full second, and would only be read again.
  it('reads a screen that never stays the same once each time', async () => {
    const d = device()
    const { adb } = adbOf({ [A]: d })
    for (let i = 0; i < 4; i++) { d.shows = `0:0${i}`; expect(await adb.dumpUiHierarchy(A, 10, still)).toBe(screen(`0:0${i}`)) }
    expect(d.ops).toEqual(['dump-keep', 'dump-keep', 'dump-keep', 'dump-keep'])
  })

  it('shares nothing for a caller that cannot say when the device was acted on', async () => {
    const d = device()
    const { adb } = adbOf({ [A]: d })
    await adb.dumpUiHierarchy(A)
    expect(d.ops).toEqual(['dump:new'])
    await adb.dumpUiHierarchy(A, 10, still)
    await adb.dumpUiHierarchy(A)
    expect(d.ops.slice(1)).toEqual(['dump-keep', 'release', 'dump:new'])
  })

  it('connects each time on a device whose connection cannot be kept', async () => {
    const d = device({ canKeep: false })
    const { adb } = adbOf({ [A]: d })
    for (let i = 0; i < 2; i++) await adb.dumpUiHierarchy(A, 10, still)
    expect(d.ops).toEqual(['dump-keep', 'dump-keep'])
    await vi.advanceTimersByTimeAsync(5_000)
    expect(d.ops).toHaveLength(2)
  })

  it('lets go once two seconds pass without a read, and not before', async () => {
    const d = device()
    const { adb } = adbOf({ [A]: d })
    await adb.dumpUiHierarchy(A, 10, still)
    await vi.advanceTimersByTimeAsync(1_900)
    await adb.dumpUiHierarchy(A, 10, still)
    await vi.advanceTimersByTimeAsync(1_900)
    expect(d.ops).toEqual(['dump-keep', 'dump-keep'])
    await vi.advanceTimersByTimeAsync(200)
    await vi.waitFor(() => expect(d.ops).toEqual(['dump-keep', 'dump-keep', 'release']))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(d.ops).toHaveLength(3)
    await adb.dumpUiHierarchy(A, 10, still)
    expect(d.ops.at(-1)).toBe('dump-keep')
  })

  it('is not let go by the two seconds of the read before, when they end during a read', async () => {
    const d = device()
    const { adb } = adbOf({ [A]: d })
    await adb.dumpUiHierarchy(A, 10, still)
    const second = adb.dumpUiHierarchy(A, 10, still)
    vi.advanceTimersByTime(2_100)
    await second
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r))
    expect(d.ops).toEqual(['dump-keep', 'dump-keep'])
  })

  it('does not start a server to let go on a device that has gone', async () => {
    const d = device()
    const { adb, runner } = adbOf({ [A]: d })
    await adb.dumpUiHierarchy(A, 10, still)
    vi.useRealTimers()
    await adb.stopFocusedServer(A)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const release = (adb as unknown as { releaseKept(s: string, t: unknown): Promise<void>; keptTimers: Map<string, unknown> })
    await release.releaseKept(A, release.keptTimers.get(A))
    expect(d.ops).toEqual(['dump-keep'])
    expect(runner.spawnPiped).toHaveBeenCalledTimes(1)
  })

  it('goes the one-shot way when a kept connection does not answer, having let go of it first', async () => {
    const d = device()
    const { adb } = adbOf({ [A]: d })
    await adb.dumpUiHierarchy(A, 10, still)
    await adb.dumpUiHierarchy(A, 10, still)
    d.failKept = true
    expect(await adb.dumpUiHierarchy(A, 10, still)).toBe(screen('one-shot'))
    expect(d.ops).toEqual(['dump-keep', 'dump-keep', 'dump:kept', 'release'])
    // What it had seen before does not count towards the two that have to agree.
    d.failKept = false
    d.ops.length = 0
    for (let i = 0; i < 3; i++) await adb.dumpUiHierarchy(A, 10, still)
    expect(d.ops).toEqual(['dump-keep', 'dump-keep', 'dump:kept'])
  })

  // Android puts back the rotation lock a UiAutomation connection found, when it closes: the turn would be undone.
  it.each([['lock', (adb: AdbWrapper) => adb.setRotation(A, 3)], ['free', (adb: AdbWrapper) => adb.freeRotation(A)]] as const)(
    'lets go before the rotation is set (%s), and asks nothing with none kept', async (mode, turn) => {
      const d = device()
      const { adb, runner } = adbOf({ [A]: d })
      await turn(adb)
      expect(runner.spawnPiped).not.toHaveBeenCalled()
      await adb.dumpUiHierarchy(A, 10, still)
      let connectionAtTurn: string | undefined
      runner.exec.mockImplementation(async (...args: string[]) => { if (args.includes(mode)) connectionAtTurn = d.connection; return '' })
      await turn(adb)
      expect(connectionAtTurn).toBe('none')
      expect(d.ops).toEqual(['dump-keep', 'release'])
    })

  it.each([['lock', (adb: AdbWrapper) => adb.setRotation(A, 3)], ['free', (adb: AdbWrapper) => adb.freeRotation(A)]] as const)(
    'has no connection up while the rotation is written (%s), whatever dumps surround it', async (mode, turn) => {
      const d = device()
      const { adb, runner } = adbOf({ [A]: d })
      const during: string[] = []
      runner.exec.mockImplementation(async (...args: string[]) => {
        if (!args.includes(mode)) return ''
        during.push(d.connection)
        // Long enough for a dump that did not wait its turn to connect.
        for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r))
        during.push(d.connection)
        return ''
      })
      // One running and one waiting when the turn is asked for, none kept yet; one asked for right after it.
      await Promise.all([adb.dumpUiHierarchy(A, 10, still), adb.dumpUiHierarchy(A, 10, still), turn(adb), adb.dumpUiHierarchy(A, 10, still)])
      expect(during).toEqual(['none', 'none'])
      expect(d.ops).toEqual(['dump-keep', 'dump-keep', 'release', 'dump-keep'])
    })

  // The fake lets go for the jar: without these lines in it a touch asked about on a kept connection is lost.
  it('is let go by the jar itself for anything but a dump, and for a hold', () => {
    const java = readFileSync(new URL('../../uidump/src/dev/tapflow/uidump/Focused.java', import.meta.url), 'utf8')
    expect(java).toMatch(/\n {4}if \(kept && !"dump"\.equals\(mode\)\) release\(\);\n {4}if \(held != null\) \{/)
    expect(java).toMatch(/String hold\(\) \{\n(?: {4}\/\/.*\n)* {4}if \(kept\) release\(\);\n {4}if \(held != null\)/)
  })

  // Seen on Android 9 and 14: the serializer throws on half an emoji, and the whole read is lost.
  it('has the jar write half of a surrogate pair as a dot, and a whole one as it is', () => {
    const java = readFileSync(new URL('../../uidump/src/dev/tapflow/uidump/Dump.java', import.meta.url), 'utf8')
    expect(java).toMatch(/if \(i \+ 1 < text\.length\(\) && Character\.isSurrogatePair\(c, text\.charAt\(i \+ 1\)\)\) \{\n +out\.append\(c\)\.append\(text\.charAt\(\+\+i\)\);/)
    expect(java).toMatch(/c >= 0xFFFE \|\| Character\.isSurrogate\(c\);/)
  })

  it('keeps two devices apart', async () => {
    const [a, b] = [device(), device()]
    b.shows = 'other'
    const { adb } = adbOf({ [A]: a, [B]: b })
    for (let i = 0; i < 3; i++) {
      await adb.dumpUiHierarchy(A, 10, still)
      expect(await adb.dumpUiHierarchy(B, 10, acted)).toBe(screen('other'))
    }
    expect([a.ops, b.ops]).toEqual([['dump-keep', 'dump-keep', 'dump:kept'], ['dump-keep', 'dump-keep', 'dump-keep']])
  })

  // The hold settles the window list, which a dump's leftover never did: the next touch's hit would pay for it.
  it('gives a recording a hold of its own when a dump had left a connection up', async () => {
    const d = device()
    const { adb } = adbOf({ [A]: d })
    await adb.dumpUiHierarchy(A, 10, still)
    await adb.holdConnection(A, true)
    expect(d.connection).toBe('held')
    await adb.dumpUiHierarchy(A, 10, still)
    await adb.dumpUiHierarchy(A, 10, acted)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(d.ops).toEqual(['dump-keep', 'hold', 'dump:held', 'dump:held'])
    expect(d.connection).toBe('held')
  })

  it('does not take a dump\'s leftover for a hold when a recording started behind a queued read', async () => {
    const d = device()
    const { adb } = adbOf({ [A]: d })
    await adb.dumpUiHierarchy(A, 10, still)
    const [, xml] = await Promise.all([adb.holdConnection(A, true), adb.dumpUiHierarchy(A, 10, still)])
    expect(xml).toBe(screen('one'))
    expect(d.ops).not.toContain('dump:kept')
    expect(d.connection).toBe('held')
  })
})

describe('where a touch lands, when its point cannot be read', () => {
  // The fake says it here in its own words; the jar has to say the same, or nothing is ever asked again.
  it('is told apart by what the jar really answers', () => {
    const java = (file: string) => readFileSync(new URL(`../../uidump/src/dev/tapflow/uidump/${file}.java`, import.meta.url), 'utf8')
    expect(java('Reach')).toContain(`"${UNREAD.reason}"`)
  })

  const targets = ['a', 'b', 'c'].map((id) => ({ id })) as unknown as ReachTarget[]
  const clock = () => { let t = 0; return { now: () => t, sleep: vi.fn(async (ms: number) => { t += ms }), pass: (ms: number) => { t += ms } } }

  it('asks again for those targets only, and puts the answers in their place', async () => {
    const d = device()
    d.reach = [[REACHED, UNREAD, { state: 'missing', candidates: 1 }], [REACHED]]
    const c = clock()
    const { adb } = adbOf({ [A]: d }, c.now, c.sleep)
    expect(await adb.reach(A, targets)).toEqual([REACHED, REACHED, { state: 'missing', candidates: 1 }])
    expect(d.reachAsked).toEqual([['a', 'b', 'c'], ['b']])
    expect(c.sleep.mock.calls).toEqual([[50]])
  })

  it('asks at most twice more, then says it could not be read', async () => {
    const d = device()
    d.reach = Array.from({ length: 9 }, () => [UNREAD])
    const c = clock()
    const { adb } = adbOf({ [A]: d }, c.now, c.sleep)
    expect(await adb.reach(A, targets.slice(0, 1))).toEqual([UNREAD])
    expect(d.reachAsked).toHaveLength(3)
  })

  it('does not ask again on a device where asking once took long', async () => {
    const d = device()
    d.reach = [[UNREAD], [REACHED]]
    const c = clock()
    const { adb } = adbOf({ [A]: d }, c.now, c.sleep)
    d.child.stdin.on('data', () => c.pass(250))
    expect(await adb.reach(A, targets.slice(0, 1))).toEqual([UNREAD])
    expect(d.reachAsked).toHaveLength(1)
  })

  it('takes any other unknown as it is', async () => {
    const d = device()
    const covered = { state: 'unknown', reason: 'covered by View' }
    d.reach = [[covered], [REACHED]]
    const { adb } = adbOf({ [A]: d }, ...(({ now, sleep }) => [now, sleep] as const)(clock()))
    expect(await adb.reach(A, targets.slice(0, 1))).toEqual([covered])
    expect(d.reachAsked).toHaveLength(1)
  })

  it('keeps the first answer when the second does not come', async () => {
    const d = device()
    d.reach = [[UNREAD]]
    const { adb } = adbOf({ [A]: d }, ...(({ now, sleep }) => [now, sleep] as const)(clock()))
    expect(await adb.reach(A, targets.slice(0, 1))).toEqual([UNREAD])
    expect(d.reachAsked).toHaveLength(2)
  })

  it('does not wait while a person is recorded', async () => {
    const d = device()
    d.reach = [[UNREAD], [REACHED]]
    const c = clock()
    const { adb } = adbOf({ [A]: d }, c.now, c.sleep)
    await adb.holdConnection(A, true)
    expect(await adb.reach(A, targets.slice(0, 1))).toEqual([UNREAD])
    expect(c.sleep).not.toHaveBeenCalled()
  })

  it('connects for itself after a kept dump', async () => {
    const d = device()
    d.reach = [[REACHED]]
    const { adb } = adbOf({ [A]: d })
    await adb.dumpUiHierarchy(A, 10, still)
    await adb.reach(A, targets.slice(0, 1))
    await adb.dumpUiHierarchy(A, 10, still)
    expect(d.ops).toEqual(['dump-keep', 'reach', 'dump-keep'])
  })
})
