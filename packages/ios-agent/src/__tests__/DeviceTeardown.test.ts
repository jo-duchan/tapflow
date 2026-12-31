import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WebSocket } from 'ws'
import { SHUTDOWN_NO_SESSION_STATE, SHUTDOWN_OTHER_DEVICE } from '@tapflowio/agent-core'
import { DeviceTeardown } from '../DeviceTeardown'

// What each ending takes down, in order. `IOSAgent.stateResets.test.ts` holds what a person sees of it, over the wire.

function setup() {
  const did: string[] = []
  const world = { shutdown: async () => {}, restore: async () => {}, network: async () => {} }
  const note = (what: string) => (id?: unknown) => { did.push(typeof id === 'string' ? `${what} ${id}` : what) }
  const teardown = new DeviceTeardown({
    simctl: { shutdown: async (id) => { did.push(`shutdown ${id}`); await world.shutdown() } },
    network: { forget: async (id) => { did.push(`network ${id}`); await world.network() } },
    app: { forget: note('app') }, inApp: { forget: note('inApp') }, keyboards: { forget: note('keyboards') },
    runner: { stopIfDevice: note('runner') },
    touches: { stop: note('touches'), stopAndSweep: note('touches swept') },
    appAccessibility: { forget: note('accessibility'), restore: async (id) => { did.push(`accessibility restored ${id}`); await world.restore() } },
    tiers: { revert: note('tier') },
    stopGuest: note('guest'), disown: note('disown'), readListSoon: note('list'),
    send: (m) => { did.push(m.type); sent.push(m) },
  })
  const sent: unknown[] = []
  const state = {
    deviceId: 'a',
    boots: { booted: true, retire: note('boots') },
    appLogs: { stop: note('logs') },
    stream: { stopCapture: note('capture'), forgetCapture: note('capture forgotten'), closeSocket: note('socket'), endSocket: (ws: unknown) => { did.push(ws === socket ? 'its socket' : 'another socket') } },
    audio: { stop: note('audio') },
    input: { stop: note('input'), softKeyboardVisible: true },
  }
  const socket = {} as WebSocket
  return { teardown, world, did, sent, state, socket }
}

const shutDown = (s: ReturnType<typeof setup>, over: object = {}, state: ReturnType<typeof setup>['state'] | undefined = s.state) =>
  s.teardown.shutDown(state, { sessionId: 's', deviceId: 'a', requestId: 'r', ...over })

const BEFORE_SHUTDOWN = [
  'boots shut-down', 'logs', 'inApp a', 'network a', 'capture', 'audio', 'input', 'guest a', 'socket', 'app a', 'keyboards a', 'runner a',
  'touches swept a', 'accessibility a', 'accessibility restored a', 'shutdown a',
]

afterEach(() => { vi.restoreAllMocks() })

describe('DeviceTeardown', () => {
  it('ends a session, and leaves its device to run on', () => {
    const s = setup()
    s.teardown.endSession(s.state)
    expect(s.did).toEqual(['logs', 'touches a', 'inApp a', 'network a', 'capture', 'audio', 'input', 'socket'])
    expect([s.state.boots.booted, s.state.input.softKeyboardVisible]).toEqual([false, true])
  })

  it('shuts a device down, and forgets it once it is off', async () => {
    const s = setup()
    await shutDown(s)
    expect(s.did).toEqual([...BEFORE_SHUTDOWN, 'tier a', 'disown a', 'device:shutdown-done'])
    expect(s.sent).toEqual([{ type: 'device:shutdown-done', sessionId: 's', requestId: 'r', payload: { deviceId: 'a' } }])
    expect([s.state.boots.booted, s.state.input.softKeyboardVisible]).toEqual([false, false])
  })

  it('keeps a device that did not shut down as tapflow\'s, and says so', async () => {
    const s = setup()
    s.world.shutdown = async () => { throw new Error('busy') }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await shutDown(s, { requestId: undefined })
    expect(s.did).toEqual([...BEFORE_SHUTDOWN, 'device:shutdown-error'])
    expect(s.sent).toEqual([{ type: 'device:shutdown-error', sessionId: 's', requestId: undefined, message: 'The simulator did not shut down, and its stream has been stopped: busy' }])
    expect(s.state.input.softKeyboardVisible).toBe(true)
  })

  it('shuts the device down when its settings or its network rule could not be put back', async () => {
    const s = setup()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    s.world.restore = s.world.network = async () => { throw new Error('no') }
    await shutDown(s)
    expect(s.did.at(-1)).toBe('device:shutdown-done')
  })

  it('takes nothing down for another device, or for no session', async () => {
    const s = setup()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await shutDown(s, { deviceId: 'b' })
    await shutDown(s, { deviceId: 'b', requestId: undefined })
    await s.teardown.shutDown(undefined, { sessionId: 's', deviceId: 'a', requestId: 'r' })
    await s.teardown.shutDown(undefined, { sessionId: 's', deviceId: 'a' })
    const error = { type: 'device:shutdown-error', sessionId: 's' }
    expect(s.sent).toEqual([
      { ...error, requestId: 'r', message: SHUTDOWN_OTHER_DEVICE }, { ...error, requestId: undefined, message: SHUTDOWN_OTHER_DEVICE },
      { ...error, requestId: 'r', message: SHUTDOWN_NO_SESSION_STATE },
    ])
    expect(s.did).toEqual(s.sent.map(() => 'device:shutdown-error'))
    expect(s.state.boots.booted).toBe(true)
  })

  it('ends the stream of a device quit outside tapflow, and keeps what only a shutdown of ours puts back', () => {
    const s = setup()
    s.teardown.quit(s.state, s.socket)
    expect(s.did).toEqual([
      'accessibility a', 'capture forgotten', 'audio', 'input', 'guest a', 'app a', 'keyboards a', 'runner a', 'logs', 'touches a', 'inApp a',
      'network a', 'its socket', 'list',
    ])
    expect([s.state.boots.booted, s.state.input.softKeyboardVisible]).toEqual([false, false])
  })
})
