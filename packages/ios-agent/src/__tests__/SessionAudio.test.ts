import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import type { AudioFrame } from '@tapflowio/agent-core'

// What a capture does with what it reads: `IOSAgent.test.ts` holds when a boot starts one and what ends it. The helper, `ps`
// and `plutil` are stood in for, and the poll runs on a fake clock.

vi.mock('../AudioCaptureStreamer', async (importOriginal) => ({
  ...await importOriginal<typeof import('../AudioCaptureStreamer')>(),
  AudioCaptureStreamer: vi.fn(function () {
    const streamer = new FakeStreamer()
    streamers.push(streamer)
    return streamer
  }),
  readSimVolume: vi.fn(async () => 1),
}))
vi.mock('@tapflowio/audiotap-helper', () => ({
  ensureHelperApp: vi.fn(() => '/fake/audiotap-helper.app'), launchAudioHelper: vi.fn(), isAudioSupported: vi.fn(() => true),
}))
vi.mock('../SimProcessTree', () => ({ enumerateSimPids: vi.fn(async () => [101, 102]) }))

import { CODEC_AUDIO, readEnvelopeFlags } from '@tapflowio/agent-core/utils'
import { isAudioSupported, launchAudioHelper } from '@tapflowio/audiotap-helper'
import { readSimVolume } from '../AudioCaptureStreamer'
import { SessionAudio } from '../SessionAudio'
import { SessionBoots } from '../SessionBoots'
import { enumerateSimPids } from '../SimProcessTree'

class FakeStreamer {
  private controller!: ReadableStreamDefaultController<AudioFrame>
  readonly port = 54_000 + streamers.length
  opened!: () => void
  failed!: (e: Error) => void
  readonly listen = vi.fn(() => new Promise<number>((resolve, reject) => { this.opened = () => resolve(this.port); this.failed = reject }))
  readonly updatePids = vi.fn()
  readonly stop = vi.fn()
  frames() { return new ReadableStream<AudioFrame>({ start: (c) => { this.controller = c } }) }
  /** One sample of PCM from the helper. */
  sound(sample: number): void {
    const pcm = Buffer.alloc(2)
    pcm.writeInt16LE(sample)
    this.controller.enqueue({ payload: pcm, timestamp: 0 })
  }
}
let streamers: FakeStreamer[] = []

const pidsRead = vi.mocked(enumerateSimPids)
const volumeRead = vi.mocked(readSimVolume)
const launched = vi.mocked(launchAudioHelper)
const settle = () => vi.advanceTimersByTimeAsync(0)
const poll = () => vi.advanceTimersByTimeAsync(1500)
function held<T>() {
  let release!: (value: T) => void
  const promise = new Promise<T>((r) => { release = r })
  return { promise, release }
}

function setup() {
  const boots = new SessionBoots()
  const audio = new SessionAudio('dev-1', boots)
  const samples: number[] = []
  const ws = { readyState: WebSocket.OPEN as number, bufferedAmount: 0, send: (frame: Buffer) => { expect(readEnvelopeFlags(frame).codec).toBe(CODEC_AUDIO); samples.push(frame.readInt16LE(frame.length - 2)) } }
  /** Starts a capture and lets its server come up. */
  const start = async () => {
    audio.start(ws as unknown as WebSocket)
    const streamer = streamers.at(-1)!
    streamer.opened()
    await settle()
    return streamer
  }
  return { boots, audio, ws, samples, start }
}

describe('SessionAudio', () => {
  let warn: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    vi.useFakeTimers()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    streamers = []
    delete process.env.TAPFLOW_AUDIO
    pidsRead.mockReset().mockResolvedValue([101, 102])
    volumeRead.mockReset().mockResolvedValue(1)
    launched.mockReset()
    vi.mocked(isAudioSupported).mockReturnValue(true)
  })
  afterEach(() => { vi.useRealTimers(); warn.mockRestore(); delete process.env.TAPFLOW_AUDIO })
  const warned = () => warn.mock.calls.flat().join(' ')

  it('starts nothing where audio is off or the Mac cannot tap', () => {
    const s = setup()
    process.env.TAPFLOW_AUDIO = 'off'
    s.audio.start(s.ws as unknown as WebSocket)
    delete process.env.TAPFLOW_AUDIO
    vi.mocked(isAudioSupported).mockReturnValue(false)
    s.audio.start(s.ws as unknown as WebSocket)
    expect(streamers).toEqual([])
  })

  it('launches the helper on the server it opened, for this simulator', async () => {
    const s = setup()
    const streamer = await s.start()
    expect(launched).toHaveBeenCalledExactlyOnceWith('/fake/audiotap-helper.app', streamer.port, [101, 102])
    expect(pidsRead).toHaveBeenCalledExactlyOnceWith('dev-1')
    expect(volumeRead).toHaveBeenCalledExactlyOnceWith('dev-1')
  })

  it('tells the helper of a new process, and not of one that ended, until it is back', async () => {
    const s = setup()
    const streamer = await s.start()
    for (const pids of [[101, 102], [101], [101, 102], [101, 102, 103], []]) {
      pidsRead.mockResolvedValueOnce(pids)
      await poll()
    }
    expect(streamer.updatePids.mock.calls).toEqual([[[101, 102]], [[101, 102, 103]]])
    // Nothing was read the last time, which says nothing about the processes.
    pidsRead.mockResolvedValueOnce([101, 102, 103])
    await poll()
    expect(streamer.updatePids).toHaveBeenCalledTimes(2)
  })

  it('launches the helper at the first read that finds processes, and once', async () => {
    const s = setup()
    pidsRead.mockResolvedValueOnce([]).mockResolvedValueOnce([])
    const streamer = await s.start()
    expect(warned()).toContain('no simulator processes to tap')
    await poll()
    expect(launched).not.toHaveBeenCalled()
    await poll()
    await poll()
    expect(launched).toHaveBeenCalledExactlyOnceWith('/fake/audiotap-helper.app', streamer.port, [101, 102])
    expect(streamer.updatePids).not.toHaveBeenCalled()
    pidsRead.mockResolvedValueOnce([101, 102, 103])
    await poll()
    expect(streamer.updatePids).toHaveBeenCalledExactlyOnceWith([101, 102, 103])
    expect(launched).toHaveBeenCalledTimes(1)
  })

  it('ends the capture rather than launch late for a stream socket that closed', async () => {
    const s = setup()
    pidsRead.mockResolvedValueOnce([])
    const streamer = await s.start()
    s.ws.readyState = WebSocket.CLOSED
    await poll()
    await poll()
    expect(launched).not.toHaveBeenCalled()
    expect(streamer.stop).toHaveBeenCalledOnce()
    expect(pidsRead).toHaveBeenCalledTimes(2)
  })

  it('does not launch a helper that failed to launch again at each read', async () => {
    const s = setup()
    pidsRead.mockResolvedValueOnce([])
    launched.mockImplementation(() => { throw new Error('no open') })
    await s.start()
    await poll()
    await poll()
    expect(launched).toHaveBeenCalledTimes(1)
    expect(warned()).toContain('audiotap-helper launch failed (audio disabled): no open')
  })

  it('sends sound at the simulator volume, as it is now', async () => {
    const s = setup()
    volumeRead.mockResolvedValueOnce(0.5)
    const streamer = await s.start()
    streamer.sound(1000)
    await settle()
    volumeRead.mockResolvedValueOnce(0.25)
    pidsRead.mockResolvedValueOnce([])
    await poll()
    streamer.sound(1000)
    await settle()
    await poll()
    streamer.sound(1000)
    await settle()
    expect(s.samples).toEqual([500, 250, 1000])
  })

  it('sends nothing to a socket that is closing', async () => {
    const s = setup()
    const streamer = await s.start()
    s.ws.readyState = WebSocket.CLOSING
    streamer.sound(1000)
    await settle()
    expect(s.samples).toEqual([])
  })

  it('keeps one read at a time', async () => {
    const s = setup()
    await s.start()
    const slow = held<number[]>()
    pidsRead.mockClear().mockReturnValueOnce(slow.promise)
    await poll()
    await poll()
    expect(pidsRead).toHaveBeenCalledTimes(1)
    slow.release([101, 102])
    await settle()
    await poll()
    expect(pidsRead).toHaveBeenCalledTimes(2)
  })

  it('stops the server and the reads, and starts again', async () => {
    const s = setup()
    const first = await s.start()
    s.audio.stop()
    pidsRead.mockClear()
    await poll()
    expect(first.stop).toHaveBeenCalledOnce()
    expect(pidsRead).not.toHaveBeenCalled()
    const second = await s.start()
    expect(launched).toHaveBeenLastCalledWith('/fake/audiotap-helper.app', second.port, [101, 102])
    s.audio.stop()
    s.audio.stop()
    expect([first.stop.mock.calls.length, second.stop.mock.calls.length]).toEqual([1, 1])
  })

  it.each([
    ['the device was shut down', (s: ReturnType<typeof setup>) => s.boots.retire('shut-down')],
    ['the stream socket closed', (s: ReturnType<typeof setup>) => { s.ws.readyState = WebSocket.CLOSED }],
  ])('goes no further when %s while the server was opening', async (_what, happen) => {
    const s = setup()
    s.audio.start(s.ws as unknown as WebSocket)
    happen(s)
    streamers[0]!.opened()
    await settle()
    expect(streamers[0]!.stop).toHaveBeenCalledOnce()
    expect(pidsRead).not.toHaveBeenCalled()
  })

  it.each([
    ['it was stopped', (s: ReturnType<typeof setup>) => s.audio.stop()],
    ['the stream socket closed', (s: ReturnType<typeof setup>) => { s.ws.readyState = WebSocket.CLOSED }],
  ])('launches no helper and reads no more when %s during its first read', async (_what, happen) => {
    const s = setup()
    const first = held<number[]>()
    pidsRead.mockReturnValueOnce(first.promise)
    const streamer = await s.start()
    happen(s)
    first.release([101])
    await settle()
    await poll()
    expect(launched).not.toHaveBeenCalled()
    expect(streamer.stop).toHaveBeenCalledOnce()
    expect(pidsRead).toHaveBeenCalledOnce()
  })

  it('drops the first read of a capture that another has replaced', async () => {
    const s = setup()
    const first = held<number[]>()
    pidsRead.mockReturnValueOnce(first.promise)
    await s.start()
    s.audio.stop()
    const second = await s.start()
    first.release([101])
    await settle()
    expect(launched).toHaveBeenCalledExactlyOnceWith('/fake/audiotap-helper.app', second.port, [101, 102])
  })

  it('drops a later read of a capture that another has replaced', async () => {
    const s = setup()
    const first = await s.start()
    const late = held<number[]>()
    pidsRead.mockReturnValueOnce(late.promise)
    await poll()
    s.audio.stop()
    const second = await s.start()
    late.release([101, 102, 103])
    await settle()
    expect([first.updatePids.mock.calls, second.updatePids.mock.calls]).toEqual([[], []])
  })

  it('drops a read that lands after the stop', async () => {
    const s = setup()
    const streamer = await s.start()
    const late = held<number[]>()
    pidsRead.mockReturnValueOnce(late.promise)
    await poll()
    s.audio.stop()
    late.release([101, 102, 103])
    await settle()
    expect(streamer.updatePids).not.toHaveBeenCalled()
  })

  it('says so and goes on when the helper cannot be launched, or the server cannot open', async () => {
    const s = setup()
    launched.mockImplementationOnce(() => { throw new Error('no grant') })
    const streamer = await s.start()
    expect(warned()).toContain('audiotap-helper launch failed (audio disabled): no grant')
    pidsRead.mockResolvedValueOnce([101, 102, 103])
    await poll()
    expect(streamer.updatePids).toHaveBeenCalledOnce()
    s.audio.stop()
    s.audio.start(s.ws as unknown as WebSocket)
    streamers[1]!.failed(new Error('EMFILE'))
    await settle()
    expect(warned()).toContain('audio capture server failed to start: EMFILE')
  })
})
