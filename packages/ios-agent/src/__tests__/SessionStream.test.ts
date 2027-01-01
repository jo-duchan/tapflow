import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import type { StreamFrame } from '../ScreenCaptureStreamer'
import { SessionStream } from '../SessionStream'

// What a session's capture is started with, and what its end leads to. The capture helper is stood in for; opening the
// socket, the boots around it and the frames a viewer gets are `IOSAgent.test.ts`'s.

interface Capture { args: unknown[]; frame(keyframe: boolean): void; end(): void; cancelled: boolean; did: string[] }
const captures = vi.hoisted(() => [] as Capture[])
const refuse = vi.hoisted(() => ({ now: false }))
vi.mock('../ScreenCaptureStreamer', () => ({
  ScreenCaptureStreamer: class {
    private readonly made: Capture
    constructor(...args: unknown[]) {
      if (refuse.now) throw new Error('no helper')
      this.made = { args, frame: () => {}, end: () => {}, cancelled: false, did: [] }
      captures.push(this.made)
    }
    start(): ReadableStream<StreamFrame> {
      return new ReadableStream<StreamFrame>({
        start: (c) => {
          this.made.frame = (keyframe) => c.enqueue({ payload: Buffer.from([0, 0, 0, 1, 0x65]), keyframe } as StreamFrame)
          this.made.end = () => c.close()
        },
        cancel: () => { this.made.cancelled = true },
      })
    }
    requestKeyframe(): void { this.made.did.push('keyframe') }
    selectPanel(size: { width: number; height: number }): void { this.made.did.push(`panel ${size.width}x${size.height}`) }
  },
}))

const settle = () => vi.advanceTimersByTimeAsync(0)
const TIER = { secureContext: false, external: true }

function setup() {
  const world = { stopping: false, status: 'booted' as string | undefined, panel: null as null | { width: number; height: number; screenId: number } }
  const quit: unknown[] = []
  const asked: string[] = []
  const stream = new SessionStream({ deviceId: 'a', sessionId: 's', quit: (ws) => { quit.push(ws) } }, {
    simctl: { screenshot: async () => Buffer.alloc(0) },
    devices: { isMultiPanel: () => world.panel !== null },
    foldables: { changing: () => false, litPanel: () => world.panel as never },
    fps: 24,
    connect: () => { throw new Error('not opened here') },
    stopping: () => world.stopping,
    listedStatus: async (id) => { asked.push(id); return world.status },
  })
  const socket = () => {
    const ws = { readyState: WebSocket.OPEN as number, bufferedAmount: 0, sent: 0, send: () => { ws.sent += 1 }, close: () => { ws.readyState = WebSocket.CLOSED } }
    return ws
  }
  const ws = socket()
  return { stream, world, quit, asked, ws, start: (over = ws) => stream.start(over as unknown as WebSocket) }
}

beforeEach(() => {
  vi.useFakeTimers()
  captures.length = 0
  refuse.now = false
  for (const name of ['TAPFLOW_IOS_CODEC', 'TAPFLOW_IOS_MAX_SIZE', 'TAPFLOW_MAX_SIZE', 'TAPFLOW_MAX_SIZE_EXTERNAL', 'TAPFLOW_MAX_SIZE_LAN']) vi.stubEnv(name, undefined)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('SessionStream', () => {
  it('captures for what the viewer can show, and keeps its last tier', () => {
    const s = setup()
    s.start()
    s.stream.forViewer(true, TIER)
    s.start()
    s.stream.forViewer(false)
    s.start()
    vi.stubEnv('TAPFLOW_IOS_CODEC', 'jpeg')
    s.stream.forViewer(true, { secureContext: true, external: false })
    s.start()
    const sizes = captures.map((c) => c.args[3])
    expect(captures.map((c) => c.args.slice(0, 3))).toEqual([['a', 24, 'jpeg'], ['a', 24, 'h264'], ['a', 24, 'jpeg'], ['a', 24, 'jpeg']])
    expect(sizes[1]).toBe(sizes[2])
    expect(sizes[3]).not.toBe(sizes[1])
    expect(captures.every((c) => c.args[4] === null)).toBe(true)
  })

  it('captures the lit panel, again after a restart', async () => {
    const s = setup()
    s.world.panel = { width: 10, height: 20, screenId: 1 }
    s.start()
    s.world.panel = { width: 30, height: 40, screenId: 2 }
    captures[0]!.frame(true)
    captures[0]!.end()
    await settle()
    expect(captures.map((c) => c.args[4])).toEqual([{ width: 10, height: 20 }, { width: 30, height: 40 }])
  })

  it('restarts at once after a run with frames, without asking simctl', async () => {
    const s = setup()
    s.start()
    captures[0]!.frame(true)
    captures[0]!.end()
    await settle()
    expect(s.ws.sent).toBe(1)
    expect(captures).toHaveLength(2)
    expect(s.asked).toEqual([])
    expect(s.stream.running).toBe(true)
  })

  it('backs off runs that end before a frame, and counts from zero after one that had one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const s = setup()
    s.start()
    const endless = async (n: number) => { captures[n]!.end(); await settle() }
    await endless(0)
    expect(captures).toHaveLength(2)
    await endless(1)
    expect(captures).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(249)
    expect(captures).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(captures).toHaveLength(3)
    expect(warn.mock.calls.flat().join(' ')).toContain('keeps ending before its first frame')
    captures[2]!.frame(true)
    await endless(2)
    await endless(3)
    expect(captures).toHaveLength(5)
  })

  it('ends for a device simctl lists as shut down, and restarts for one it does not answer about', async () => {
    const s = setup()
    s.world.status = undefined
    s.start()
    captures[0]!.end()
    await settle()
    expect(captures).toHaveLength(2)
    s.world.status = 'shutdown'
    captures[1]!.end()
    await settle()
    expect(s.quit).toEqual([s.ws])
    expect(captures).toHaveLength(2)
  })

  it.each<[string, (s: ReturnType<typeof setup>) => void]>([
    ['the capture is stopped', (s) => s.stream.stopCapture()], ['the agent leaves', (s) => { s.world.stopping = true }],
    ['the socket closed', (s) => s.ws.close()], ['another capture took over', (s) => s.start()],
  ])('does not restart when %s during the wait', async (_, during) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const s = setup()
    s.start()
    captures[0]!.end()
    await settle()
    captures[1]!.end()
    await settle()
    during(s)
    const now = captures.length
    await vi.advanceTimersByTimeAsync(10_000)
    expect(captures).toHaveLength(now)
    expect(s.quit).toEqual([])
  })

  it('says a restart that could not start, and goes no further', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = setup()
    s.start()
    captures[0]!.frame(true)
    refuse.now = true
    captures[0]!.end()
    await settle()
    expect(error.mock.calls.flat().join(' ')).toContain('could not restart: no helper')
  })

  it('stops a capture, and asks nothing more of it', async () => {
    const s = setup()
    s.start()
    s.stream.requestKeyframe()
    s.stream.selectPanel({ width: 1, height: 2 })
    s.stream.stopCapture()
    s.stream.requestKeyframe()
    s.stream.selectPanel({ width: 3, height: 4 })
    await settle()
    expect(captures[0]).toMatchObject({ cancelled: true, did: ['keyframe', 'panel 1x2'] })
    expect(s.stream.running).toBe(false)
    s.start()
    s.stream.forgetCapture()
    s.stream.requestKeyframe()
    expect(captures[1]).toMatchObject({ cancelled: false, did: [] })
    expect(s.stream.running).toBe(false)
  })

  it('closes the socket it was asked to, and keeps a newer one to close later', () => {
    const s = setup()
    const held = s.stream as unknown as { socket: unknown }
    const [old, newer] = [s.ws, { ...s.ws, close: vi.fn() }]
    held.socket = newer
    s.stream.endSocket(old as unknown as WebSocket)
    expect([old.readyState, newer.close.mock.calls.length]).toEqual([WebSocket.CLOSED, 0])
    s.stream.closeSocket()
    s.stream.closeSocket()
    expect(newer.close).toHaveBeenCalledTimes(1)
  })

  it('asks for a keyframe once a backlog that dropped a frame is gone, at most twice a second', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const s = setup()
    s.stream.forViewer(true, TIER)
    s.start()
    s.ws.bufferedAmount = Number.MAX_SAFE_INTEGER
    const drop = async () => { captures[0]!.frame(false); await settle() }
    await drop()
    expect(captures[0]!.did).toEqual([])
    s.ws.bufferedAmount = 0
    await drop()
    await drop()
    expect(captures[0]!.did).toEqual(['keyframe'])
    await vi.advanceTimersByTimeAsync(500)
    await drop()
    expect(captures[0]!.did).toEqual(['keyframe', 'keyframe'])
    expect(s.ws.sent).toBe(0)
  })
})
