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

function setup(opts: { streamError?: Error; uploadFailsOnce?: boolean } = {}) {
  const handlers = new Map<string, Handler>()
  const server = {
    registerTool: (name: string, _config: unknown, handler: Handler) => { handlers.set(name, handler) },
  }
  let listener: ((frame: Buffer) => void) | null = null
  const setSessionStream = vi.fn(async (_sessionId: string, on: boolean) => {
    if (opts.streamError && on) throw opts.streamError
    return on
  })
  let uploads = 0
  const uploadRecording = vi.fn(async (_sessionId: string, _mp4: Buffer) => {
    uploads++
    if (opts.uploadFailsOnce && uploads === 1) throw new Error('relay refused the upload')
    return 'http://relay.test/api/v1/recordings/recording.mp4'
  })
  const client = {
    reconnectIfClosed: vi.fn(async () => {}),
    releasedByReconnect: vi.fn(() => undefined),
    onFrame: vi.fn((fn: (frame: Buffer) => void) => {
      listener = fn
      return () => { listener = null }
    }),
    setSessionStream,
    uploadRecording,
  } as unknown as TapflowClient
  registerTools(server as unknown as McpServer, client)
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await handlers.get(name)!(args)
    const text = res.content.find((c) => c.type === 'text')?.text ?? ''
    return { res, text, json: res.isError ? null : JSON.parse(text) as Record<string, unknown> }
  }
  return { call, feed: (f: Buffer) => listener?.(f), setSessionStream, uploadRecording }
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
})
