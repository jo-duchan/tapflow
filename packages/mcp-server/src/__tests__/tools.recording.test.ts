import { describe, it, expect, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { registerTools } from '../tools.js'
import type { TapflowClient } from '../client.js'

// Video recording through MCP (#1065): start_recording turns the holder's stream on, frames are
// kept from the first decodable keyframe, stop_recording muxes an MP4 and uploads it for a
// link. The client is a mock and the frames are synthetic, so this pins the tools' behaviour,
// not a real device's stream. That needs a simulator or emulator and is not verified here.

type ToolResult = { content: Array<{ type: string; text?: string }>; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<ToolResult>

// A baseline SPS declaring 640x480, as flow-runner's mp4 tests build it.
function spsNal(): Buffer {
  const bits: number[] = []
  const bit = (b: number) => bits.push(b & 1)
  const bitsN = (val: number, n: number) => { for (let i = n - 1; i >= 0; i--) bit((val >> i) & 1) }
  const ue = (val: number) => {
    const code = val + 1
    const len = Math.floor(Math.log2(code))
    for (let i = 0; i < len; i++) bit(0)
    bitsN(code, len + 1)
  }
  bitsN(66, 8); bitsN(0, 8); bitsN(40, 8)
  ue(0); ue(0); ue(0); ue(0); ue(1); bit(0)
  ue(39); ue(29)
  bit(1); bit(1); bit(0); bit(0)
  const out = [0x67]
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0
    for (let j = 0; j < 8; j++) b = (b << 1) | (bits[i + j] ?? 0)
    out.push(b)
  }
  return Buffer.from(out)
}

const annexB = (...nals: Buffer[]) => Buffer.concat(nals.flatMap((n) => [Buffer.from([0, 0, 0, 1]), n]))
const IDR = annexB(spsNal(), Buffer.from([0x68, 0xce, 0x3c, 0x80]), Buffer.from([0x65, 7, 7, 7]))
const P = annexB(Buffer.from([0x41, 3, 3]))

/** One enveloped frame, as the relay forwards it: TFFE header, codec and keyframe in byte 5. */
function frame(payload: Buffer, keyframe: boolean, jpeg = false): Buffer {
  const header = Buffer.alloc(22)
  header.write('TFFE', 0, 'ascii')
  header[4] = 1
  header[5] = jpeg ? 0 : 0x01 | (keyframe ? 0x02 : 0)
  return Buffer.concat([header, payload])
}

interface SetupOpts {
  streamError?: Error
  uploadFailsOnce?: boolean
  /** Full control of setSessionStream, for deferred and failing stream toggles. */
  stream?: (sessionId: string, on: boolean) => Promise<boolean>
  upload?: (sessionId: string, mp4: Buffer) => Promise<string>
  released?: (sessionId: string) => string | undefined
  /** Full control of disconnectDevice, for a leave whose send throws. */
  disconnect?: (sessionId: string) => void
}

function setup(opts: SetupOpts = {}) {
  const handlers = new Map<string, Handler>()
  const server = {
    registerTool: (name: string, _config: unknown, handler: Handler) => { handlers.set(name, handler) },
  }
  let listener: ((frame: Buffer) => void) | null = null
  const setSessionStream = vi.fn(async (sessionId: string, on: boolean) => {
    if (opts.stream) return opts.stream(sessionId, on)
    if (opts.streamError && on) throw opts.streamError
    return on
  })
  let uploads = 0
  const uploadRecording = vi.fn(async (sessionId: string, mp4: Buffer) => {
    if (opts.upload) return opts.upload(sessionId, mp4)
    uploads++
    if (opts.uploadFailsOnce && uploads === 1) throw new Error('relay refused the upload')
    return 'http://relay.test/api/v1/recordings/recording.mp4'
  })
  const connectDevice = vi.fn(async (_sessionId: string) => ({
    watchUrl: 'http://relay.test/watch', streaming: true,
  }))
  const disconnectDevice = vi.fn((sessionId: string) => { opts.disconnect?.(sessionId) })
  const onFrame = vi.fn((fn: (frame: Buffer) => void) => {
    listener = fn
    return () => { if (listener === fn) listener = null }
  })
  const lostListeners = new Set<(sessionId: string) => void>()
  const lostSessions = new Set<string>()
  const onSessionLost = vi.fn((fn: (sessionId: string) => void) => {
    lostListeners.add(fn)
    return () => { lostListeners.delete(fn) }
  })
  const client = {
    reconnectIfClosed: vi.fn(async () => {}),
    releasedByReconnect: vi.fn((sessionId: string) => opts.released?.(sessionId)),
    sessionLost: vi.fn((sessionId: string) => lostSessions.has(sessionId) || opts.released?.(sessionId) !== undefined),
    onFrame,
    onSessionLost,
    setSessionStream,
    uploadRecording,
    connectDevice,
    disconnectDevice,
    isOffline: vi.fn(() => false),
  } as unknown as TapflowClient
  registerTools(server as unknown as McpServer, client)
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await handlers.get(name)!(args)
    const text = res.content.find((c) => c.type === 'text')?.text ?? ''
    return { res, text, json: res.isError ? null : JSON.parse(text) as Record<string, unknown> }
  }
  /** The raw handler promise, for overlapping calls that must not be awaited one by one. */
  const raw = (name: string, args: Record<string, unknown> = {}) => handlers.get(name)!(args)
  return {
    call, raw, feed: (f: Buffer) => listener?.(f), setSessionStream, uploadRecording,
    connectDevice, disconnectDevice, onFrame,
    /** The socket or session loss the client reports at the moment it happens. */
    loseSession: (sessionId: string) => {
      lostSessions.add(sessionId)
      for (const fn of lostListeners) fn(sessionId)
    },
  }
}

/** A promise the test settles by hand, to hold a stream toggle or upload in flight. */
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('recording tools', () => {
  it('records from the first keyframe and uploads an MP4 for a link on stop', async () => {
    const { call, feed, setSessionStream, uploadRecording } = setup()
    expect((await call('recording_status')).json).toEqual({ recording: false })

    expect((await call('start_recording', { sessionId: 's1' })).json).toMatchObject({ recording: true, sessionId: 's1' })
    expect(setSessionStream).toHaveBeenCalledWith('s1', true)
    expect((await call('recording_status', { sessionId: 's1' })).json)
      .toMatchObject({ recording: true, started: false, frames: 0 })

    feed(frame(P, false)) // before a keyframe: not kept
    feed(frame(IDR, true))
    feed(frame(P, false))
    expect((await call('recording_status')).json)
      .toMatchObject({ recording: true, sessionId: 's1', started: true, codec: 'h264', frames: 2 })

    const stopped = await call('stop_recording', { sessionId: 's1' })
    expect(stopped.json).toMatchObject({
      recording: false, sessionId: 's1', frames: 2,
      url: 'http://relay.test/api/v1/recordings/recording.mp4',
    })
    expect(setSessionStream).toHaveBeenLastCalledWith('s1', false)
    const mp4 = uploadRecording.mock.calls[0]![1]
    expect(mp4.toString('ascii', 4, 8)).toBe('ftyp')
    expect((await call('recording_status')).json).toEqual({ recording: false })
  })

  it('refuses a second recording, and stopping another session\'s', async () => {
    const { call } = setup()
    await call('start_recording', { sessionId: 's1' })
    expect((await call('start_recording', { sessionId: 's1' })).res.isError).toBe(true)
    expect((await call('start_recording', { sessionId: 's2' })).text).toContain('already running on s1')
    expect((await call('stop_recording', { sessionId: 's2' })).res.isError).toBe(true)
    expect((await call('recording_status', { sessionId: 's2' })).json)
      .toMatchObject({ recording: false, recordingOn: 's1' })
  })

  it('says a JPEG stream cannot be recorded, and how to boot for H.264', async () => {
    const { call, feed } = setup()
    await call('start_recording', { sessionId: 's1' })
    feed(frame(Buffer.from([0xff, 0xd8, 1, 2]), false, true))
    expect((await call('recording_status')).json).toMatchObject({ started: false, codec: 'jpeg' })
    const stopped = await call('stop_recording', { sessionId: 's1' })
    expect(stopped.res.isError).toBe(true)
    expect(stopped.text).toContain('JPEG')
    expect(stopped.text).toContain('acceptH264: true')
    expect((await call('recording_status')).json).toEqual({ recording: false })
  })

  it('keeps a finished recording when the upload fails, so stop retries the upload alone', async () => {
    const { call, feed, uploadRecording } = setup({ uploadFailsOnce: true })
    await call('start_recording', { sessionId: 's1' })
    feed(frame(IDR, true))
    const failed = await call('stop_recording', { sessionId: 's1' })
    expect(failed.res.isError).toBe(true)
    expect(failed.text).toContain('call stop_recording again')
    expect((await call('recording_status')).json).toMatchObject({ recording: false, awaitingUpload: true, frames: 1 })
    const retried = await call('stop_recording', { sessionId: 's1' })
    expect(retried.json).toMatchObject({ url: 'http://relay.test/api/v1/recordings/recording.mp4' })
    expect(uploadRecording).toHaveBeenCalledTimes(2)
    // The same MP4 both times: nothing was recorded again.
    expect(uploadRecording.mock.calls[1]![1]).toBe(uploadRecording.mock.calls[0]![1])
  })

  it('leaves no recording behind when the relay refuses the stream', async () => {
    const { call } = setup({ streamError: new Error('this relay predates session:stream') })
    const started = await call('start_recording', { sessionId: 's1' })
    expect(started.res.isError).toBe(true)
    expect(started.text).toContain('predates session:stream')
    expect((await call('recording_status')).json).toEqual({ recording: false })
  })

  it('confirms the stream off after a failed start before releasing the slot', async () => {
    const { call, setSessionStream } = setup({ streamError: new Error('stream-on timed out') })
    expect((await call('start_recording', { sessionId: 's1' })).res.isError).toBe(true)
    // The enable may have landed despite the timeout, so cleanup turns it off and confirms.
    expect(setSessionStream.mock.calls).toEqual([['s1', true], ['s1', false]])
    expect((await call('recording_status')).json).toEqual({ recording: false })
  })

  it('retains stream ownership when cleanup cannot confirm off, and clears it before the next listener', async () => {
    let offFails = true
    const { call, onFrame } = setup({
      stream: async (_sessionId, on) => {
        if (on) throw new Error('stream-on timed out')
        if (offFails) throw new Error('stream-off timed out')
        return false
      },
    })
    expect((await call('start_recording', { sessionId: 's1' })).res.isError).toBe(true)
    expect((await call('recording_status')).json)
      .toMatchObject({ recording: false, streamLeftOn: true, sessionId: 's1' })
    // A new recording must not attach a listener while the old stream may still send.
    const blocked = await call('start_recording', { sessionId: 's2' })
    expect(blocked.res.isError).toBe(true)
    expect(blocked.text).toContain('may still be on')
    expect(onFrame).toHaveBeenCalledTimes(1)
    offFails = false
    // Once off is confirmed the slot releases, and the next start proceeds to its own enable,
    // which this relay refuses, so it ends with no recording and no ownership left.
    expect((await call('start_recording', { sessionId: 's2' })).res.isError).toBe(true)
    expect(onFrame).toHaveBeenCalledTimes(2)
    expect((await call('recording_status')).json).toEqual({ recording: false })
  })

  it('keeps ownership after a stop whose stream-off fails, until a later start confirms it off', async () => {
    let offFails = true
    const { call, feed } = setup({
      stream: async (_sessionId, on) => {
        if (!on && offFails) throw new Error('stream-off timed out')
        return on
      },
    })
    await call('start_recording', { sessionId: 's1' })
    feed(frame(IDR, true))
    const stopped = await call('stop_recording', { sessionId: 's1' })
    expect(stopped.json).toMatchObject({ url: expect.any(String), streamLeftOn: true })
    expect((await call('recording_status')).json)
      .toMatchObject({ recording: false, streamLeftOn: true, sessionId: 's1' })
    expect((await call('start_recording', { sessionId: 's2' })).res.isError).toBe(true)
    offFails = false
    expect((await call('start_recording', { sessionId: 's2' })).json)
      .toMatchObject({ recording: true, sessionId: 's2' })
  })

  it('keeps ownership when finish refuses and stream-off fails, and stop retries the turn-off', async () => {
    let offFails = true
    const { call, feed } = setup({
      stream: async (_sessionId, on) => {
        if (!on && offFails) throw new Error('stream-off timed out')
        return on
      },
    })
    await call('start_recording', { sessionId: 's1' })
    feed(frame(Buffer.from([0xff, 0xd8, 1, 2]), false, true))
    const stopped = await call('stop_recording', { sessionId: 's1' })
    expect(stopped.res.isError).toBe(true)
    expect(stopped.text).toContain('JPEG')
    expect((await call('recording_status')).json)
      .toMatchObject({ recording: false, streamLeftOn: true, sessionId: 's1' })
    offFails = false
    expect((await call('stop_recording', { sessionId: 's1' })).json)
      .toMatchObject({ recording: false, streamTurnedOff: true })
    expect((await call('recording_status')).json).toEqual({ recording: false })
  })

  it('shares one upload between overlapping stops of an active recording', async () => {
    const upload = deferred<string>()
    const { call, raw, feed, uploadRecording } = setup({ upload: () => upload.promise })
    await call('start_recording', { sessionId: 's1' })
    feed(frame(IDR, true))
    const first = raw('stop_recording', { sessionId: 's1' })
    const second = raw('stop_recording', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 0))
    upload.resolve('http://relay.test/api/v1/recordings/recording.mp4')
    const [a, b] = await Promise.all([first, second])
    expect(a.isError).toBeUndefined()
    expect(b).toBe(a)
    expect(uploadRecording).toHaveBeenCalledTimes(1)
  })

  it('shares one upload between overlapping stops retrying a finished recording', async () => {
    let attempts = 0
    const upload = deferred<string>()
    const { call, raw, feed, uploadRecording } = setup({
      upload: async () => {
        attempts++
        if (attempts === 1) throw new Error('relay refused the upload')
        return upload.promise
      },
    })
    await call('start_recording', { sessionId: 's1' })
    feed(frame(IDR, true))
    expect((await call('stop_recording', { sessionId: 's1' })).res.isError).toBe(true)
    expect((await call('recording_status')).json).toMatchObject({ awaitingUpload: true })
    const first = raw('stop_recording', { sessionId: 's1' })
    const second = raw('stop_recording', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 0))
    upload.resolve('http://relay.test/api/v1/recordings/recording.mp4')
    const [a, b] = await Promise.all([first, second])
    expect(b).toBe(a)
    expect(uploadRecording).toHaveBeenCalledTimes(2)
    expect((await call('recording_status')).json).toEqual({ recording: false })
  })

  it('attaches no new listener while a discarded start is still enabling, and its late rejection clears nothing newer', async () => {
    const enable = deferred<boolean>()
    const { call, raw, feed, onFrame, setSessionStream } = setup({
      stream: async (sessionId, on) => {
        if (sessionId === 's1' && on) return enable.promise
        return on
      },
    })
    const starting = raw('start_recording', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 0))
    await call('disconnect_device', { sessionId: 's1' })
    // The discarded start may yet turn its stream on, so the next recording waits for it to
    // settle instead of attaching a listener its frames could reach.
    const startingNext = raw('start_recording', { sessionId: 's2' })
    await new Promise((r) => setTimeout(r, 0))
    expect(onFrame).toHaveBeenCalledTimes(1)
    expect(setSessionStream.mock.calls).toEqual([['s1', true]])
    enable.reject(new Error('stream-on timed out'))
    expect((await starting).isError).toBe(true)
    const startedNext = await startingNext
    expect(startedNext.isError).toBeUndefined()
    expect(onFrame).toHaveBeenCalledTimes(2)
    feed(frame(IDR, true))
    expect((await call('recording_status')).json)
      .toMatchObject({ recording: true, sessionId: 's2', frames: 1 })
  })

  it('an upload completing after a discard does not clear a newer recording', async () => {
    const upload = deferred<string>()
    const { call, raw, feed } = setup({ upload: () => upload.promise })
    await call('start_recording', { sessionId: 's1' })
    feed(frame(IDR, true))
    const stopping = raw('stop_recording', { sessionId: 's1' })
    // Let the stop reach the upload before discarding under it.
    await new Promise((r) => setTimeout(r, 0))
    await call('disconnect_device', { sessionId: 's1' })
    expect((await call('start_recording', { sessionId: 's2' })).json)
      .toMatchObject({ recording: true, sessionId: 's2' })
    upload.resolve('http://relay.test/api/v1/recordings/recording.mp4')
    const stopped = await stopping
    expect(stopped.isError).toBeUndefined()
    expect((await call('recording_status')).json)
      .toMatchObject({ recording: true, sessionId: 's2' })
  })

  it('a stop during start waits for the enable, then finalizes that recording', async () => {
    const enable = deferred<boolean>()
    const { call, raw, feed, uploadRecording } = setup({
      stream: async (_sessionId, on) => (on ? enable.promise : on),
    })
    const starting = raw('start_recording', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 0))
    feed(frame(IDR, true))
    const stopping = raw('stop_recording', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 0))
    enable.resolve(true)
    expect((await starting).isError).toBeUndefined()
    const stopped = await stopping
    expect(stopped.isError).toBeUndefined()
    expect(uploadRecording).toHaveBeenCalledTimes(1)
    expect((await call('recording_status')).json).toEqual({ recording: false })
  })

  it('freezes the duration at detach, before stream cleanup waits', async () => {
    const off = deferred<boolean>()
    const { call, raw, feed } = setup({
      stream: async (_sessionId, on) => (on ? true : off.promise),
    })
    let now = 1_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      await call('start_recording', { sessionId: 's1' })
      feed(frame(IDR, true))
      now += 2_000
      const stopping = raw('stop_recording', { sessionId: 's1' })
      // The wrapper reconnect check runs first; let the stop detach and freeze before time moves.
      await new Promise((r) => setTimeout(r, 0))
      now += 60_000
      off.resolve(false)
      const stopped = await stopping
      const json = JSON.parse(stopped.content.find((c) => c.type === 'text')!.text!) as Record<string, unknown>
      expect(json).toMatchObject({ frames: 1, durationMs: 2_000 })
    } finally {
      spy.mockRestore()
    }
  })

  it('ends a recording as interrupted on a same-session rejoin, and stop uploads it marked', async () => {
    const { call, feed, setSessionStream } = setup()
    await call('start_recording', { sessionId: 's1' })
    feed(frame(IDR, true))
    const joined = await call('connect_device', { sessionId: 's1' })
    expect(joined.json).toMatchObject({ connected: true, recordingInterrupted: true })
    // The join turned the holder stream off; nothing turned it back on behind the agent.
    expect(setSessionStream.mock.calls).toEqual([['s1', true]])
    expect((await call('recording_status')).json)
      .toMatchObject({ recording: false, awaitingUpload: true, interrupted: true, frames: 1 })
    const stopped = await call('stop_recording', { sessionId: 's1' })
    expect(stopped.json).toMatchObject({ url: expect.any(String), interrupted: true })
    expect((await call('recording_status')).json).toEqual({ recording: false })
  })

  it('a session loss discovered after the fact ends the recording at its last retained frame, marked interrupted', async () => {
    let released = false
    const { call, feed, setSessionStream } = setup({
      released: (sessionId) => (released && sessionId === 's1' ? 'reconnected and session s1 went with the old connection' : undefined),
    })
    let now = 1_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      await call('start_recording', { sessionId: 's1' })
      feed(frame(IDR, true))
      now += 1_000
      feed(frame(P, false))
      // The loss itself was never reported to the tools, so its time is not known: the
      // recording ends at the last frame kept, not whenever this discovery happens. The
      // reported duration is the encoded one, so that frame's 33 ms sample floor counts.
      now += 60_000
      released = true
      expect((await call('recording_status', { sessionId: 's1' })).json)
        .toMatchObject({ recording: false, awaitingUpload: true, interrupted: true, frames: 2, durationMs: 1_033 })
      expect((await call('start_recording', { sessionId: 's1' })).res.isError).toBe(true)
      const stopped = await call('stop_recording', { sessionId: 's1' })
      expect(stopped.json).toMatchObject({ url: expect.any(String), frames: 2, durationMs: 1_033, interrupted: true })
      expect(stopped.json).not.toHaveProperty('streamLeftOn')
      // No stream-off was attempted against the released session, and no ownership is retained.
      expect(setSessionStream.mock.calls).toEqual([['s1', true]])
      expect((await call('recording_status')).json).toEqual({ recording: false })
    } finally {
      spy.mockRestore()
    }
  })

  it('disconnect discards a recording even when its session was released by a reconnect', async () => {
    let released = false
    const { call, feed } = setup({
      released: (sessionId) => (released && sessionId === 's1' ? 'reconnected and session s1 went with the old connection' : undefined),
    })
    await call('start_recording', { sessionId: 's1' })
    feed(frame(IDR, true))
    released = true
    const gone = await call('disconnect_device', { sessionId: 's1' })
    expect(gone.json).toMatchObject({ disconnected: true, recordingDiscarded: true })
    expect((await call('recording_status')).json).toEqual({ recording: false })
  })

  it('a disconnect whose leave fails keeps the recording, still attached, for a retry', async () => {
    let leaveFails = true
    const { call, feed, disconnectDevice } = setup({
      disconnect: () => { if (leaveFails) throw new Error('Not connected to relay') },
    })
    await call('start_recording', { sessionId: 's1' })
    feed(frame(IDR, true))
    const failed = await call('disconnect_device', { sessionId: 's1' })
    expect(failed.res.isError).toBe(true)
    expect(failed.text).toContain('disconnect_device failed: Not connected to relay')
    expect(failed.text).not.toContain('recordingDiscarded')
    // The recording was not discarded under the failed leave: it is still the current one
    // and its frame listener is still attached, so it keeps recording.
    feed(frame(P, false))
    expect((await call('recording_status', { sessionId: 's1' })).json)
      .toMatchObject({ recording: true, sessionId: 's1', frames: 2 })
    leaveFails = false
    const gone = await call('disconnect_device', { sessionId: 's1' })
    expect(gone.json).toMatchObject({ disconnected: true, recordingDiscarded: true })
    expect(disconnectDevice).toHaveBeenCalledTimes(2)
    expect((await call('recording_status')).json).toEqual({ recording: false })
  })

  it('a rejoin during start interrupts it, and the late enable is turned back off', async () => {
    const enable = deferred<boolean>()
    const { call, raw, feed, setSessionStream } = setup({
      stream: async (_sessionId, on) => (on ? enable.promise : false),
    })
    const starting = raw('start_recording', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 0))
    feed(frame(IDR, true))
    const joined = await call('connect_device', { sessionId: 's1' })
    expect(joined.json).toMatchObject({ recordingInterrupted: true })
    expect((await call('recording_status')).json)
      .toMatchObject({ awaitingUpload: true, interrupted: true, streamLeftOn: true })
    enable.resolve(true)
    expect((await starting).isError).toBe(true)
    // The late enable was confirmed back off, so the finished recording holds no ownership.
    expect(setSessionStream.mock.calls).toEqual([['s1', true], ['s1', false]])
    expect((await call('recording_status')).json).toMatchObject({ awaitingUpload: true, interrupted: true })
    expect((await call('recording_status')).json).not.toHaveProperty('streamLeftOn')
    expect((await call('stop_recording', { sessionId: 's1' })).json)
      .toMatchObject({ url: expect.any(String), interrupted: true })
  })

  it('an upload retry after session loss still uploads the finished recording', async () => {
    let released = false
    const { call, feed } = setup({
      uploadFailsOnce: true,
      released: (sessionId) => (released && sessionId === 's1' ? 'reconnected and session s1 went with the old connection' : undefined),
    })
    await call('start_recording', { sessionId: 's1' })
    feed(frame(IDR, true))
    expect((await call('stop_recording', { sessionId: 's1' })).res.isError).toBe(true)
    released = true
    expect((await call('stop_recording', { sessionId: 's1' })).json)
      .toMatchObject({ url: expect.any(String), frames: 1 })
    expect((await call('recording_status')).json).toEqual({ recording: false })
  })

  it('freezes a recording at the moment its session is lost, and keeps it interrupted through an upload retry', async () => {
    const { call, feed, loseSession, setSessionStream, uploadRecording } = setup({ uploadFailsOnce: true })
    let now = 1_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      await call('start_recording', { sessionId: 's1' })
      feed(frame(IDR, true))
      // A still screen: no further frame arrives, so the last one holds until the loss.
      now += 2_000
      loseSession('s1')
      expect((await call('recording_status', { sessionId: 's1' })).json)
        .toMatchObject({ recording: false, awaitingUpload: true, interrupted: true, frames: 1, durationMs: 2_000 })
      now += 60_000
      feed(frame(P, false)) // detached at the loss: not kept
      const failed = await call('stop_recording', { sessionId: 's1' })
      expect(failed.res.isError).toBe(true)
      expect((await call('recording_status')).json)
        .toMatchObject({ awaitingUpload: true, interrupted: true, frames: 1, durationMs: 2_000 })
      const retried = await call('stop_recording', { sessionId: 's1' })
      expect(retried.json).toMatchObject({
        url: expect.any(String), interrupted: true, frames: 1, durationMs: 2_000,
      })
      expect(retried.json).not.toHaveProperty('streamLeftOn')
      expect(uploadRecording).toHaveBeenCalledTimes(2)
      expect(uploadRecording.mock.calls[1]![1]).toBe(uploadRecording.mock.calls[0]![1])
      // The loss ended the stream ownership, so nothing tried to turn it off afterwards.
      expect(setSessionStream.mock.calls).toEqual([['s1', true]])
      expect((await call('recording_status')).json).toEqual({ recording: false })
    } finally {
      spy.mockRestore()
    }
  })

  it('a loss during start keeps what was kept as interrupted, with no stream ownership left', async () => {
    const enable = deferred<boolean>()
    const { call, raw, feed, loseSession, setSessionStream } = setup({
      stream: async (_sessionId, on) => (on ? enable.promise : false),
    })
    const starting = raw('start_recording', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 0))
    feed(frame(IDR, true))
    loseSession('s1')
    expect((await call('recording_status')).json)
      .toMatchObject({ awaitingUpload: true, interrupted: true, frames: 1 })
    expect((await call('recording_status')).json).not.toHaveProperty('streamLeftOn')
    enable.reject(new Error('WebSocket closed'))
    expect((await starting).isError).toBe(true)
    expect((await call('recording_status')).json)
      .toMatchObject({ awaitingUpload: true, interrupted: true, frames: 1 })
    expect((await call('stop_recording', { sessionId: 's1' })).json)
      .toMatchObject({ url: expect.any(String), interrupted: true })
    expect(setSessionStream.mock.calls).toEqual([['s1', true]])
  })

  it('a loss while a stop waits for the start still uploads that recording, marked interrupted', async () => {
    const enable = deferred<boolean>()
    const { call, raw, feed, loseSession, uploadRecording } = setup({
      stream: async (_sessionId, on) => (on ? enable.promise : false),
    })
    const starting = raw('start_recording', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 0))
    feed(frame(IDR, true))
    const stopping = raw('stop_recording', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 0))
    loseSession('s1')
    enable.reject(new Error('WebSocket closed'))
    expect((await starting).isError).toBe(true)
    const stopped = await stopping
    expect(stopped.isError).toBeUndefined()
    const json = JSON.parse(stopped.content.find((c) => c.type === 'text')!.text!) as Record<string, unknown>
    expect(json).toMatchObject({ url: expect.any(String), interrupted: true, frames: 1 })
    expect(uploadRecording).toHaveBeenCalledTimes(1)
    expect((await call('recording_status')).json).toEqual({ recording: false })
  })

  it('a stop for a newer recording on the same session runs its own upload, never the discarded one', async () => {
    const firstUpload = deferred<string>()
    let attempts = 0
    const { call, raw, feed, uploadRecording } = setup({
      upload: async () => {
        attempts++
        return attempts === 1 ? firstUpload.promise : 'http://relay.test/api/v1/recordings/second.mp4'
      },
    })
    await call('start_recording', { sessionId: 's1' })
    feed(frame(IDR, true))
    const firstStop = raw('stop_recording', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 0))
    await call('disconnect_device', { sessionId: 's1' })
    await call('start_recording', { sessionId: 's1' })
    feed(frame(IDR, true))
    feed(frame(P, false))
    const second = await call('stop_recording', { sessionId: 's1' })
    expect(second.json).toMatchObject({
      url: 'http://relay.test/api/v1/recordings/second.mp4', frames: 2,
    })
    firstUpload.resolve('http://relay.test/api/v1/recordings/first.mp4')
    const first = await firstStop
    expect(first.isError).toBeUndefined()
    expect(uploadRecording).toHaveBeenCalledTimes(2)
    expect((await call('recording_status')).json).toEqual({ recording: false })
  })

  it('a stop for another session is not refused by, or answered with, a discarded recording stop still in flight', async () => {
    const firstUpload = deferred<string>()
    let attempts = 0
    const { call, raw, feed } = setup({
      upload: async () => {
        attempts++
        return attempts === 1 ? firstUpload.promise : 'http://relay.test/api/v1/recordings/second.mp4'
      },
    })
    await call('start_recording', { sessionId: 's1' })
    feed(frame(IDR, true))
    const firstStop = raw('stop_recording', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 0))
    await call('disconnect_device', { sessionId: 's1' })
    // No recording is current, so a stop errors about that rather than sharing the old result.
    expect((await call('stop_recording', { sessionId: 's1' })).res.isError).toBe(true)
    await call('start_recording', { sessionId: 's2' })
    feed(frame(IDR, true))
    const second = await call('stop_recording', { sessionId: 's2' })
    expect(second.json).toMatchObject({
      sessionId: 's2', url: 'http://relay.test/api/v1/recordings/second.mp4',
    })
    firstUpload.resolve('http://relay.test/api/v1/recordings/first.mp4')
    expect((await firstStop).isError).toBeUndefined()
    expect((await call('recording_status')).json).toEqual({ recording: false })
  })

  it('attaches no new listener while an interrupted start may yet turn its stream on', async () => {
    const enable = deferred<boolean>()
    const { call, raw, feed, onFrame, setSessionStream } = setup({
      stream: async (_sessionId, on) => (on ? enable.promise : false),
    })
    const starting = raw('start_recording', { sessionId: 's1' })
    await new Promise((r) => setTimeout(r, 0))
    feed(frame(IDR, true))
    await call('connect_device', { sessionId: 's1' })
    // The interrupted recording uploads and frees the slot, but its stream-on is still in
    // flight and may land after the join turned the stream off.
    expect((await call('stop_recording', { sessionId: 's1' })).json)
      .toMatchObject({ url: expect.any(String), interrupted: true })
    const startingNext = raw('start_recording', { sessionId: 's2' })
    await new Promise((r) => setTimeout(r, 0))
    expect(onFrame).toHaveBeenCalledTimes(1)
    enable.resolve(true)
    expect((await starting).isError).toBe(true)
    // The late enable was confirmed back off before the next listener attached.
    expect(setSessionStream.mock.calls).toEqual([['s1', true], ['s1', false], ['s1', false], ['s2', true]])
    const startedNext = await startingNext
    expect(startedNext.isError).toBeUndefined()
    expect(onFrame).toHaveBeenCalledTimes(2)
    expect((await call('recording_status')).json)
      .toMatchObject({ recording: true, sessionId: 's2' })
  })
})
