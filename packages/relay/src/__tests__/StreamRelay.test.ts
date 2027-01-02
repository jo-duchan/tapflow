import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { CODEC_AUDIO, CODEC_H264, CODEC_JPEG, patchRelayedAt, writeEnvelopeHeader } from '@tapflowio/agent-core/utils'
import { SessionManager } from '../SessionManager'
import { IDR_REQUEST_THROTTLE_MS, StreamRelay } from '../StreamRelay'

// Who gets a frame when a link is slow. A full socket is a number here; over real ones the same relay is driven in
// `RelayServer.test.ts` and `sessionWatchers.test.ts`.

const LIMIT = 1_000
type Fake = WebSocket & { send: ReturnType<typeof vi.fn>; bufferedAmount: number }
const socket = () => ({ readyState: WebSocket.OPEN, bufferedAmount: 0, send: vi.fn() }) as unknown as Fake
const frame = (codec: number, keyframe = false) => writeEnvelopeHeader(Buffer.from('picture'), 1, { codec, keyframe })
const P = () => frame(CODEC_H264)
const IDR = () => frame(CODEC_H264, true)

describe('the frames of a session', () => {
  let now: number
  let sessions: SessionManager
  let agent: Fake
  let stream: Fake
  let holder: Fake
  let id: string
  let other: string
  let relay: StreamRelay

  beforeEach(() => {
    now = 1_000_000
    // The drop warnings, which are the sender's own.
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    ;[agent, stream, holder] = [socket(), socket(), socket()]
    sessions = new SessionManager()
    ;[id, other] = sessions.create(agent, ['devA', 'devB'].map((d) => ({ id: d, name: d, platform: 'ios', status: 'booted' }))) as [string, string]
    sessions.setStreamSocket(id, stream)
    Object.assign(sessions.get(id)!, { browserSocket: holder, holderStream: true })
    relay = new StreamRelay(sessions, LIMIT, () => now)
  })
  afterEach(() => { vi.restoreAllMocks() })

  /** How many of `frames` reach `ws`. */
  const reached = (ws: Fake, ...frames: Buffer[]) => {
    ws.send.mockClear()
    for (const f of frames) relay.forward(stream, f)
    return ws.send.mock.calls.length
  }
  const watcher = () => { const w = socket(); sessions.addWatcher(id, w, 'someone'); return w }
  const asked = () => agent.send.mock.calls.length

  it('reach nobody from a socket that is no session\'s stream', () => {
    relay.forward(socket(), P())
    expect(holder.send).not.toHaveBeenCalled()
  })

  it('carry the time the relay passed them on, video and sound alike', () => {
    for (const codec of [CODEC_H264, CODEC_AUDIO]) {
      const expected = frame(codec)
      patchRelayedAt(expected, now)
      relay.forward(stream, frame(codec))
      expect(holder.send).toHaveBeenLastCalledWith(expected, { binary: true })
    }
  })

  it('stop at a full link until a keyframe, which is asked for once the link has room', () => {
    holder.bufferedAmount = LIMIT
    expect(reached(holder, P())).toBe(0)
    expect(asked()).toBe(0)
    holder.bufferedAmount = 0
    expect(reached(holder, P(), P())).toBe(0)
    expect(agent.send.mock.calls.map(([m]) => JSON.parse(String(m)))).toEqual([{ type: 'stream:request-idr', sessionId: id }])
    expect(reached(holder, IDR(), P())).toBe(2)
  })

  it.each([
    ['a JPEG', () => frame(CODEC_JPEG)],
    ['a frame with no header', () => Buffer.from('picture')],
  ])('start again with %s, which needs no frame before it', (_what, make) => {
    holder.bufferedAmount = LIMIT
    reached(holder, make())
    holder.bufferedAmount = 0
    expect(reached(holder, make())).toBe(1)
  })

  it('keep going to the holder when a watcher\'s link is full, and the agent is asked for nothing', () => {
    const slow = watcher()
    slow.bufferedAmount = LIMIT
    expect(reached(holder, P(), P())).toBe(2)
    slow.bufferedAmount = 0
    expect(reached(slow, P())).toBe(0)
    expect(asked()).toBe(0)
    expect(reached(slow, IDR())).toBe(1)
  })

  it('keep going to one watcher when another\'s link is full', () => {
    const [slow, fast] = [watcher(), watcher()]
    slow.bufferedAmount = LIMIT
    expect(reached(fast, P(), P())).toBe(2)
  })

  it('of sound go to the holder alone, and only over a link with little waiting on it', () => {
    const w = watcher()
    expect(reached(holder, frame(CODEC_AUDIO))).toBe(1)
    expect(w.send).not.toHaveBeenCalled()
    sessions.get(id)!.browserSocket = null
    expect(reached(w, frame(CODEC_AUDIO))).toBe(0)
    sessions.get(id)!.browserSocket = holder
    holder.bufferedAmount = 70_000
    expect(reached(holder, frame(CODEC_AUDIO))).toBe(0)
    // A sound that was dropped has not put the picture into waiting for a keyframe.
    holder.bufferedAmount = 0
    expect(reached(holder, P())).toBe(1)
  })

  it('do not reach a holder that reads no stream, and do reach its watcher', () => {
    sessions.get(id)!.holderStream = false
    const w = watcher()
    expect(reached(w, P())).toBe(1)
    expect(holder.send).not.toHaveBeenCalled()
  })

  it('start afresh once the session is forgotten', () => {
    holder.bufferedAmount = LIMIT
    reached(holder, P())
    holder.bufferedAmount = 0
    relay.forget(id)
    expect(reached(holder, P())).toBe(1)
  })

  // A watcher's own sender is not among them: it goes with the watch, in `forgetWatcher`.
  it('leave none of the records kept under the session\'s id once it is forgotten', () => {
    watcher()
    reached(holder, P(), frame(CODEC_AUDIO))
    const maps = relay as unknown as Record<string, Map<string, unknown>>
    const sizes = () => ['dropHandlers', 'audioDropHandlers', 'droppers', 'idrRequesters'].map((name) => maps[name]!.size)
    expect(sizes()).toEqual([2, 1, 1, 1])
    relay.forget(id)
    expect(sizes()).toEqual([0, 0, 0, 0])
  })

  it.each([
    ['stops watching', (w: Fake) => relay.forgetWatcher(w, id)],
    ['goes away', (w: Fake) => relay.forgetWatcherSocket(w)],
  ])('start afresh for a watcher that %s and comes back, and for no other', (_how, leave) => {
    const [back, stays] = [watcher(), watcher()]
    for (const w of [back, stays]) w.bufferedAmount = LIMIT
    reached(back, P())
    for (const w of [back, stays]) w.bufferedAmount = 0
    leave(back)
    expect(reached(back, P())).toBe(1)
    expect(reached(stays, P())).toBe(0)
  })

  it('go on waiting for a keyframe at a watcher that stops watching another session', () => {
    const w = watcher()
    w.bufferedAmount = LIMIT
    reached(w, P())
    w.bufferedAmount = 0
    relay.forgetWatcher(w, other)
    expect(reached(w, P())).toBe(0)
  })

  describe('a keyframe', () => {
    it('is asked for again only once the window has passed', () => {
      relay.requestIdr(id)
      now += IDR_REQUEST_THROTTLE_MS - 1
      relay.requestIdr(id)
      expect(asked()).toBe(1)
      now += 1
      relay.requestIdr(id)
      expect(asked()).toBe(2)
    })

    it('asked for by a viewer spends the window of a full link too, and not another session\'s', () => {
      relay.requestIdr(id)
      holder.bufferedAmount = LIMIT
      reached(holder, P())
      holder.bufferedAmount = 0
      reached(holder, P())
      expect(asked()).toBe(1)
      relay.requestIdr(other)
      expect(asked()).toBe(2)
    })

    it('is not asked of an agent that is away', () => {
      Object.assign(agent, { readyState: WebSocket.CLOSED })
      relay.requestIdr(id)
      expect(asked()).toBe(0)
    })

    it('can be asked for at once by whoever joins after the session was forgotten', () => {
      relay.requestIdr(id)
      relay.forget(id)
      relay.requestIdr(id)
      expect(asked()).toBe(2)
    })
  })
})
