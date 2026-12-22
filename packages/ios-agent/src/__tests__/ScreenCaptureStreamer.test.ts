import { describe, it, expect, vi, afterEach } from 'vitest'
import { EventEmitter } from 'events'
import { existsSync, readFileSync, renameSync, rmSync } from 'fs'
import { join } from 'path'
import { parseStreamFrames, helperSourceHash } from '../ScreenCaptureStreamer'

vi.mock('child_process', () => ({ spawn: vi.fn(), execFileSync: vi.fn() }))
vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>()
  return {
    ...actual,
    existsSync: vi.fn(),
    readFileSync: vi.fn(actual.readFileSync),
    mkdirSync: vi.fn(),
    mkdtempSync: vi.fn((prefix: string) => `${prefix}TEST`),
    renameSync: vi.fn(),
    rmSync: vi.fn(),
  }
})

const AGENT_DIR = join(import.meta.dirname, '..', '..')
const actualFs = await vi.importActual<typeof import('fs')>('fs')

function makeFakeProc() {
  const proc = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter
    stderr: EventEmitter
    stdin: EventEmitter & { writable: boolean; write: ReturnType<typeof vi.fn> }
    kill: ReturnType<typeof vi.fn>
  }
  proc.stdout = new EventEmitter()
  proc.stderr = new EventEmitter()
  proc.stdin = Object.assign(new EventEmitter(), { writable: true, write: vi.fn() }) as EventEmitter & { writable: boolean; write: ReturnType<typeof vi.fn> }
  proc.kill = vi.fn()
  return proc
}

async function setupProc() {
  const { spawn } = await import('child_process')
  const proc = makeFakeProc()
  vi.mocked(spawn).mockReturnValue(proc as never)
  // As installed from npm: no Swift source, only the shipped binary, so nothing is built.
  vi.mocked(existsSync).mockImplementation((p) => String(p).endsWith(join('bin', 'screencapture-helper')))
  return proc
}

describe('ScreenCaptureStreamer', () => {
  afterEach(() => vi.useRealTimers())

  // A multi-panel device (iPhone Duo) is captured one panel at a time. Mutations: drop `--panel` from the
  // args (the helper then captures the largest panel, dark while folded); write the switch for a panel it
  // already has (a second keyframe for nothing); write it without the newline (the helper reads lines).
  it('passes the panel to the helper and switches it over stdin, once per change', async () => {
    const proc = await setupProc()
    const { spawn } = await import('child_process')
    const { ScreenCaptureStreamer } = await import('../ScreenCaptureStreamer')
    const s = new ScreenCaptureStreamer('udid-1', 30, 'jpeg', 0, { width: 1398, height: 2034 })
    s.start()
    expect(vi.mocked(spawn).mock.calls.at(-1)?.[1]).toEqual(['30', 'udid-1', 'jpeg', '--panel', '1398x2034'])
    s.selectPanel({ width: 1398, height: 2034 })
    expect(proc.stdin.write).not.toHaveBeenCalled()
    s.selectPanel({ width: 2007, height: 2853 })
    s.selectPanel({ width: 2007, height: 2853 })
    expect(proc.stdin.write.mock.calls).toEqual([['panel 2007x2853\n']])
  })

  it('leaves a single-panel device\'s args as they were', async () => {
    await setupProc()
    const { spawn } = await import('child_process')
    const { ScreenCaptureStreamer } = await import('../ScreenCaptureStreamer')
    new ScreenCaptureStreamer('udid-1', 30, 'h264').start()
    expect(vi.mocked(spawn).mock.calls.at(-1)?.[1]).toEqual(['30', 'udid-1', 'h264'])
  })

  it('reads frames straight out of a chunk that starts with one, and still joins a frame split across chunks', async () => {
    const proc = await setupProc()
    const { ScreenCaptureStreamer } = await import('../ScreenCaptureStreamer')
    const reader = new ScreenCaptureStreamer('udid', 30, 'h264').start().getReader()
    const frame = (flags: number, ...body: number[]) => Buffer.from([0, 0, 0, body.length + 1, flags, ...body])
    const whole = frame(1, 7, 7, 7)
    proc.stdout.emit('data', whole)
    const first = await reader.read()
    expect([...first.value!.payload]).toEqual([7, 7, 7])
    // Not copied: the same memory, at the same place. Small Buffers share Node's pool, so `.buffer` alone matches a copy too.
    expect(first.value!.payload.buffer).toBe(whole.buffer)
    expect(first.value!.payload.byteOffset).toBe(whole.byteOffset + 5)
    const split = frame(0, 1, 2, 3, 4)
    proc.stdout.emit('data', split.subarray(0, 6))
    proc.stdout.emit('data', split.subarray(6))
    const second = await reader.read()
    expect([...second.value!.payload]).toEqual([1, 2, 3, 4])
    expect(second.value!.keyframe).toBe(false)
  })

  it('sends SIGTERM on cancel', async () => {
    const proc = await setupProc()
    const { ScreenCaptureStreamer } = await import('../ScreenCaptureStreamer')

    const reader = new ScreenCaptureStreamer('dev-1', 30).start().getReader()
    await reader.cancel()

    expect(proc.kill).toHaveBeenCalledWith('SIGTERM')
  })

  it('does not send SIGKILL when process exits within 1s', async () => {
    vi.useFakeTimers()
    const proc = await setupProc()
    const { ScreenCaptureStreamer } = await import('../ScreenCaptureStreamer')

    const reader = new ScreenCaptureStreamer('dev-1', 30).start().getReader()
    await reader.cancel()
    proc.emit('exit', 0)
    await vi.advanceTimersByTimeAsync(1000)

    expect(proc.kill).toHaveBeenCalledWith('SIGTERM')
    expect(proc.kill).not.toHaveBeenCalledWith('SIGKILL')
  })

  it('sends SIGKILL if process does not exit within 1s', async () => {
    vi.useFakeTimers()
    const proc = await setupProc()
    const { ScreenCaptureStreamer } = await import('../ScreenCaptureStreamer')

    const reader = new ScreenCaptureStreamer('dev-1', 30).start().getReader()
    await reader.cancel()
    await vi.advanceTimersByTimeAsync(1000)

    expect(proc.kill).toHaveBeenCalledWith('SIGTERM')
    expect(proc.kill).toHaveBeenCalledWith('SIGKILL')
  })
})

// [4-byte len BE][payload]
function jpegFrame(payload: number[]): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(payload.length, 0)
  return Buffer.concat([len, Buffer.from(payload)])
}

// [4-byte len BE][flags:u8][payload]  (len counts the flags byte)
function h264Frame(payload: number[], keyframe: boolean): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(payload.length + 1, 0)
  return Buffer.concat([len, Buffer.from([keyframe ? 0x01 : 0x00]), Buffer.from(payload)])
}

describe('parseStreamFrames — JPEG', () => {
  it('parses a single complete frame and drains the buffer', () => {
    const { frames, rest } = parseStreamFrames(jpegFrame([0xFF, 0xD8, 0xAA]), false)
    expect(frames).toHaveLength(1)
    expect([...frames[0].payload]).toEqual([0xFF, 0xD8, 0xAA])
    expect(frames[0].keyframe).toBe(false)
    expect(rest.length).toBe(0)
  })

  it('parses multiple frames in one buffer', () => {
    const buf = Buffer.concat([jpegFrame([0x01]), jpegFrame([0x02, 0x03])])
    const { frames, rest } = parseStreamFrames(buf, false)
    expect(frames.map((f) => [...f.payload])).toEqual([[0x01], [0x02, 0x03]])
    expect(rest.length).toBe(0)
  })

  it('keeps an incomplete frame as the remainder', () => {
    const partial = jpegFrame([0x01, 0x02, 0x03]).subarray(0, 5) // header + 1 of 3 bytes
    const { frames, rest } = parseStreamFrames(partial, false)
    expect(frames).toHaveLength(0)
    expect(rest).toEqual(partial)
  })

  it('returns a complete frame and keeps the trailing partial frame', () => {
    const buf = Buffer.concat([jpegFrame([0x01]), jpegFrame([0x02, 0x03]).subarray(0, 5)])
    const { frames, rest } = parseStreamFrames(buf, false)
    expect(frames).toHaveLength(1)
    expect([...frames[0].payload]).toEqual([0x01])
    expect(rest.length).toBe(5)
  })

  it('returns no frames when fewer than 4 bytes are buffered', () => {
    const buf = Buffer.from([0x00, 0x00])
    const { frames, rest } = parseStreamFrames(buf, false)
    expect(frames).toHaveLength(0)
    expect(rest).toEqual(buf)
  })
})

describe('parseStreamFrames — H.264', () => {
  it('strips the flags byte and marks a keyframe', () => {
    const { frames } = parseStreamFrames(h264Frame([0x67, 0x42, 0x00], true), true)
    expect(frames).toHaveLength(1)
    expect([...frames[0].payload]).toEqual([0x67, 0x42, 0x00])
    expect(frames[0].keyframe).toBe(true)
  })

  it('marks a non-keyframe (flags bit0 clear)', () => {
    const { frames } = parseStreamFrames(h264Frame([0x41, 0x9A], false), true)
    expect([...frames[0].payload]).toEqual([0x41, 0x9A])
    expect(frames[0].keyframe).toBe(false)
  })

  it('parses a keyframe followed by a delta frame', () => {
    const buf = Buffer.concat([h264Frame([0x67], true), h264Frame([0x41], false)])
    const { frames, rest } = parseStreamFrames(buf, true)
    expect(frames.map((f) => f.keyframe)).toEqual([true, false])
    expect(frames.map((f) => [...f.payload])).toEqual([[0x67], [0x41]])
    expect(rest.length).toBe(0)
  })
})

// Which binary runs. Mutations: drop the record comparison (every checkout builds), compare by mtime again, or
// build into bin/ — each fails one of these.
describe('ScreenCaptureStreamer — which helper it runs', () => {
  afterEach(() => {
    vi.mocked(existsSync).mockReset()
    vi.mocked(readFileSync).mockImplementation(actualFs.readFileSync)
  })

  async function startWith(exists: (p: string) => boolean) {
    const { spawn, execFileSync } = await import('child_process')
    vi.mocked(spawn).mockClear().mockReturnValue(makeFakeProc() as never)
    vi.mocked(execFileSync).mockClear()
    vi.mocked(existsSync).mockImplementation((p) => exists(String(p)))
    const { ScreenCaptureStreamer } = await import('../ScreenCaptureStreamer')
    void new ScreenCaptureStreamer('udid-1', 30).start()
    return { binary: vi.mocked(spawn).mock.calls[0][0], built: vi.mocked(execFileSync).mock.calls }
  }

  it('hashes its sources as the committed record does, so a fresh checkout runs the shipped binary', () => {
    const records = JSON.parse(actualFs.readFileSync(join(AGENT_DIR, 'swift-helpers-shipped.json'), 'utf8')) as Record<string, { sources: string }>
    expect(helperSourceHash()).toBe(records['screencapture-helper'].sources)
  })

  it('runs the shipped binary in a checkout whose source matches the record, and builds nothing', async () => {
    // The record is mocked so an edited, not yet shipped source fails only the hash test above, not this one too.
    vi.mocked(readFileSync).mockImplementation(((p: unknown, ...rest: unknown[]) =>
      String(p).endsWith('swift-helpers-shipped.json')
        ? JSON.stringify({ 'screencapture-helper': { sources: helperSourceHash() } })
        : (actualFs.readFileSync as (...a: unknown[]) => unknown)(p, ...rest)) as typeof readFileSync)
    const { binary, built } = await startWith(() => true)
    expect(binary).toBe(join(AGENT_DIR, 'bin', 'screencapture-helper'))
    expect(built).toHaveLength(0)
  })

  it('builds an edited source into a gitignored directory named by its hash, never into bin/', async () => {
    vi.mocked(readFileSync).mockImplementation(((p: unknown, ...rest: unknown[]) =>
      String(p).endsWith('swift-helpers-shipped.json')
        ? '{"screencapture-helper":{"sources":"not-this-source"}}'
        : (actualFs.readFileSync as (...a: unknown[]) => unknown)(p, ...rest)) as typeof readFileSync)
    const devDir = join(AGENT_DIR, '.build', 'swift-helpers', helperSourceHash().slice(0, 16))
    const { binary, built } = await startWith((p) => !p.startsWith(join(AGENT_DIR, '.build')))
    expect(binary).toBe(join(devDir, 'screencapture-helper'))
    expect(built).toHaveLength(1)
    expect(built[0][0]).toBe(join(AGENT_DIR, 'build-swift-helpers.sh'))
    // Built aside and renamed in, so the cached path never holds a partial build.
    const staging = join(AGENT_DIR, '.build', 'swift-helpers', 'staging-TEST')
    expect(built[0][1]).toEqual(['--out-dir', staging, 'screencapture-helper'])
    expect(vi.mocked(renameSync)).toHaveBeenCalledWith(join(staging, 'screencapture-helper'), join(devDir, 'screencapture-helper'))
  })

  it('leaves nothing at the cached path when the build fails', async () => {
    vi.mocked(readFileSync).mockImplementation(((p: unknown, ...rest: unknown[]) =>
      String(p).endsWith('swift-helpers-shipped.json')
        ? '{}'
        : (actualFs.readFileSync as (...a: unknown[]) => unknown)(p, ...rest)) as typeof readFileSync)
    const { execFileSync } = await import('child_process')
    vi.mocked(execFileSync).mockClear().mockImplementationOnce(() => { throw new Error('swiftc failed') })
    vi.mocked(renameSync).mockClear()
    vi.mocked(rmSync).mockClear()
    vi.mocked(existsSync).mockImplementation((p) => !String(p).startsWith(join(AGENT_DIR, '.build')))
    const { ScreenCaptureStreamer } = await import('../ScreenCaptureStreamer')
    expect(() => new ScreenCaptureStreamer('udid-1', 30).start()).toThrow('swiftc failed')
    expect(vi.mocked(renameSync)).not.toHaveBeenCalled()
    expect(vi.mocked(rmSync)).toHaveBeenCalledWith(join(AGENT_DIR, '.build', 'swift-helpers', 'staging-TEST'), { recursive: true, force: true })
  })

  it('reuses that build on the next start instead of building again', async () => {
    vi.mocked(readFileSync).mockImplementation(((p: unknown, ...rest: unknown[]) =>
      String(p).endsWith('swift-helpers-shipped.json')
        ? '{}'
        : (actualFs.readFileSync as (...a: unknown[]) => unknown)(p, ...rest)) as typeof readFileSync)
    const { binary, built } = await startWith(() => true)
    expect(binary).toContain(join('.build', 'swift-helpers'))
    expect(built).toHaveLength(0)
  })
})
