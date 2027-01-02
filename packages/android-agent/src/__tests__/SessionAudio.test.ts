import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { CODEC_AUDIO, readEnvelopeFlags } from '@tapflowio/agent-core/utils'
import { HostMute } from '../HostMute'
import { SessionAudio } from '../SessionAudio'
import { SessionBoots } from '../SessionBoots'

const fakes = vi.hoisted(() => ({ execFile: vi.fn(), execFileSync: vi.fn(), launch: vi.fn(), supported: true, qemu: 4242 as number | null, asked: [] as string[] }))
vi.mock('child_process', async (orig) => ({ ...(await orig<typeof import('child_process')>()), execFile: fakes.execFile, execFileSync: fakes.execFileSync }))
vi.mock('@tapflowio/audiotap-helper', () => ({
  isAudioSupported: () => fakes.supported, ensureHelperApp: () => '/tmp/audiotap-helper.app', launchMuteOnlyTap: fakes.launch,
}))
vi.mock('../EmulatorLauncher.js', async (orig) => ({
  ...(await orig<typeof import('../EmulatorLauncher.js')>()), findEmulatorPid: (avd: string) => { fakes.asked.push(avd); return fakes.qemu },
}))

// An emulator's sound on its way to the viewer, and the Mac silenced meanwhile, with the real `HostMute` under both.

const tick = () => new Promise((r) => setTimeout(r, 0))
const PKILL = ['pkill', ['-f', 'audiotap-helper.*--mute-only 4242$'], expect.any(Function)]
/** Each stop of a helper still running: call one to let it finish. */
const stops: Array<() => void> = []

function audioStream() {
  const waiting: Array<(r: IteratorResult<{ audio: Buffer; timestamp: number }>) => void> = []
  let fail: ((e: Error) => void) | undefined
  const stream = {
    frames: { [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<{ audio: Buffer; timestamp: number }>>((resolve, reject) => { waiting.push(resolve); fail = reject }) }) },
    cancel: vi.fn(),
  }
  const send = async (text: string) => { await tick(); waiting.shift()?.({ done: false, value: { audio: Buffer.from(text), timestamp: 1 } }); await tick() }
  return { stream, send, asks: () => waiting.length, fail: async () => { await tick(); fail?.(new Error('cancelled')); await tick() } }
}

/** A session on the same Mac as the others `hostMute` serves. */
function setup(hostMute = new HostMute()) {
  const boots = new SessionBoots()
  const audio = new SessionAudio({ deviceId: 'avd:Pixel', boots }, hostMute)
  const ws = { readyState: WebSocket.OPEN as number, bufferedAmount: 0, send: vi.fn() }
  const sound = audioStream()
  const client = { streamAudio: vi.fn(() => sound.stream) }
  const start = async (c = client) => { audio.start(c as never, ws as never); await tick() }
  const heard = () => ws.send.mock.calls.map(([frame]) => ({ codec: readEnvelopeFlags(frame as Buffer).codec, payload: (frame as Buffer).subarray(22) }))
  return { boots, audio, ws, sound, client, start, heard, hostMute }
}

describe('SessionAudio', () => {
  beforeEach(() => {
    for (const f of [fakes.execFile, fakes.execFileSync, fakes.launch]) f.mockReset()
    fakes.execFile.mockImplementation((_cmd: string, _args: string[], cb: () => void) => { stops.push(cb) })
    Object.assign(fakes, { supported: true, qemu: 4242, asked: [] }); stops.length = 0
    for (const how of ['log', 'info', 'debug', 'warn'] as const) vi.spyOn(console, how).mockImplementation(() => {})
  })
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

  describe('sound for the viewer', () => {
    it('goes out on the stream socket as audio', async () => {
      const s = setup()
      await s.start()
      await s.sound.send('one')
      await s.sound.send('two')
      expect(s.heard()).toMatchObject([{ codec: CODEC_AUDIO, payload: Buffer.from('one') }, { codec: CODEC_AUDIO, payload: Buffer.from('two') }])
    })

    it('yields to video on a busy socket, and stops with a closed one', async () => {
      const s = setup()
      await s.start()
      s.ws.bufferedAmount = 1_000_000
      await s.sound.send('dropped')
      s.ws.bufferedAmount = 0
      await s.sound.send('sent')
      s.ws.readyState = WebSocket.CLOSED
      await s.sound.send('late')
      expect(s.heard()).toMatchObject([{ payload: Buffer.from('sent') }])
      expect(s.sound.asks()).toBe(0)
    })

    it('that breaks off is no failure of the session', async () => {
      const s = setup()
      await s.start()
      await s.sound.fail()
      expect(s.heard()).toEqual([])
    })

    it('is off with TAPFLOW_AUDIO=off, and the Mac is left alone', async () => {
      vi.stubEnv('TAPFLOW_AUDIO', 'off')
      const s = setup()
      await s.start()
      expect(s.client.streamAudio).not.toHaveBeenCalled()
      expect(fakes.launch).not.toHaveBeenCalled()
    })

    it('is cancelled once, and nothing is cancelled before a start', async () => {
      const s = setup()
      s.audio.cancel()
      await s.start()
      s.audio.cancel()
      s.audio.cancel()
      expect(s.sound.stream.cancel).toHaveBeenCalledTimes(1)
    })
  })

  describe('the Mac (#341)', () => {
    it('is silenced for that emulator, and heard again once the session is torn down', async () => {
      const s = setup()
      await s.start()
      expect(fakes.asked).toEqual(['Pixel'])
      expect(fakes.launch.mock.calls).toEqual([['/tmp/audiotap-helper.app', [4242]]])
      s.audio.unmuteHost()
      s.audio.unmuteHost()
      expect(fakes.execFile.mock.calls).toEqual([PKILL])
      // A synchronous pkill held the event loop on every device cleanup and relay loss.
      expect(fakes.execFileSync).not.toHaveBeenCalled()
    })

    it('stays silent through a stream that restarts', async () => {
      const s = setup()
      await s.start()
      s.audio.cancel()
      await s.start()
      expect(fakes.launch).toHaveBeenCalledTimes(1)
      // Nor is the emulator looked up again: that reads the process table.
      expect(fakes.asked).toEqual(['Pixel'])
      expect(fakes.execFile).not.toHaveBeenCalled()
    })

    it.each([['it cannot be', { supported: false }], ['the emulator is not found', { qemu: null }]])('is left alone when %s, and the viewer still hears', async (_why, world) => {
      Object.assign(fakes, world)
      const s = setup()
      await s.start()
      await s.sound.send('one')
      expect(fakes.launch).not.toHaveBeenCalled()
      expect(s.heard()).toHaveLength(1)
      s.audio.unmuteHost()
      expect(fakes.execFile).not.toHaveBeenCalled()
    })

    it('not silenced because the helper failed has nothing to stop, and is tried again', async () => {
      const s = setup()
      fakes.launch.mockImplementationOnce(() => { throw new Error('no helper') })
      await s.start()
      s.audio.unmuteHost()
      expect(fakes.execFile).not.toHaveBeenCalled()
      await s.start()
      expect(fakes.launch).toHaveBeenCalledTimes(2)
    })

    // A re-boot of the same emulator keeps its qemu pid, and pkill matches by it: a mute started before the
    // stop finished would be killed by that stop, leaving the Mac's speakers on for the whole session.
    it('waits for a pending stop of the same emulator before it is silenced again, and not for one that finished', async () => {
      const s = setup()
      await s.start()
      s.audio.unmuteHost()
      const next = setup(s.hostMute)
      await next.start()
      expect(fakes.launch).toHaveBeenCalledTimes(1)
      stops[0]!()
      await tick()
      expect(fakes.launch).toHaveBeenCalledTimes(2)
      expect(s.hostMute.pendingStop(4242)).toBeUndefined()
    })

    it('waits for the latest stop when two overlap', async () => {
      const s = setup()
      await s.start()
      s.audio.unmuteHost()
      s.hostMute.stop(4242)
      stops[0]!()
      await tick()
      const next = setup(s.hostMute)
      await next.start()
      expect(fakes.launch).toHaveBeenCalledTimes(1)
      stops[1]!()
      await tick()
      expect(fakes.launch).toHaveBeenCalledTimes(2)
    })

    // While a start waits for the old stop, the session can be shut down or lose the relay; its cleanup finds
    // nothing to stop, so a start that went ahead would mute a device nobody holds.
    it('is not silenced after the session moved on while it waited', async () => {
      const s = setup()
      await s.start()
      s.audio.unmuteHost()
      const next = setup(s.hostMute)
      await next.start()
      next.boots.retire('shut-down')
      stops[0]!()
      await tick()
      expect(fakes.launch).toHaveBeenCalledTimes(1)
    })

    it('is silenced once when two starts wait for the same stop', async () => {
      const s = setup()
      await s.start()
      s.audio.unmuteHost()
      const next = setup(s.hostMute)
      await next.start()
      await next.start()
      stops[0]!()
      await tick()
      expect(fakes.launch).toHaveBeenCalledTimes(2)
    })
  })
})
