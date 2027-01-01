import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { AndroidAgent } from '../AndroidAgent'
import type { AdbWrapper } from '../AdbWrapper'

// Who waits for a `pm clear` that outran the reset that started it, and what a clear request needs. Messages in, answers and
// adb calls out; no socket and no emulator.

const WAIT_MS = 1000
const APP = 'com.example.app'

function setup(serial: string | undefined = 'emulator-5554') {
  const did: string[] = []
  const sent: Array<Record<string, unknown>> = []
  let land!: () => void
  const landed = new Promise<void>((r) => { land = r })
  const known: Record<string, unknown> = {
    getSerial: () => serial, then: undefined, airplaneMode: async () => false,
    clearAppDataIfInstalled: () => { did.push('reset clear'); return landed },
  }
  const adb = new Proxy(known, { get: (k, name: string) => (name in k ? k[name] : (k[name] = async () => { did.push(name) })) })
  const agent = new AndroidAgent({ runResetCmdTimeoutMs: WAIT_MS }, adb as unknown as AdbWrapper)
  const internals = agent as unknown as { ws: unknown; initDeviceStates(s: object[]): void; handleRelayMessage(m: object): void; standUpHeld(): Promise<void> }
  internals.ws = { readyState: WebSocket.OPEN, send: (d: string) => { sent.push(JSON.parse(d) as Record<string, unknown>) } }
  internals.initDeviceStates([{ deviceId: 'avd:Pixel', sessionId: 's1' }])
  const ask = (type: string, payload: object, requestId: unknown = 'r1') => {
    internals.handleRelayMessage({ type, sessionId: 's1', requestId, payload })
    return vi.advanceTimersByTimeAsync(0)
  }
  const answers = (...types: string[]) => sent.filter((m) => types.includes(m.type as string))
  return { did, sent, land, ask, answers }
}

describe('AndroidAgent: a data clear', () => {
  beforeEach(() => { vi.useFakeTimers(); for (const l of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, l).mockImplementation(() => {}) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it.each([
    ['an install', 'app:install', { filePath: '/builds/app.apk' }, 'installApp'],
    ['a launch', 'app:launch', { bundleId: APP }, 'launchApp'],
    ['a URL', 'open-url', { url: 'myapp://home' }, 'openUrl'],
  ])("%s waits for a reset's clear still running", async (_what, type, payload, call) => {
    const s = setup()
    await s.ask('device:run-reset', { apps: [APP] })
    expect(s.did).toEqual(['reset clear'])
    await vi.advanceTimersByTimeAsync(WAIT_MS)
    await s.ask(type, payload, 'r2')
    await vi.advanceTimersByTimeAsync(WAIT_MS / 2)
    expect(s.did).not.toContain(call)
    s.land()
    await vi.advanceTimersByTimeAsync(0)
    expect(s.did).toContain(call)
  })

  it('a reset on a held device is answered only once its slow clear has landed', async () => {
    const s = setup(), types = ['device:run-reset-done', 'device:run-reset-error']
    await s.ask('device:run-reset', { apps: [APP] })
    await vi.advanceTimersByTimeAsync(WAIT_MS * 1.5)
    expect(s.answers(...types)).toEqual([])
    s.land()
    await vi.advanceTimersByTimeAsync(0)
    expect(s.answers(...types)).toMatchObject([{ type: types[0], requestId: 'r1', report: { failed: ['app-data'] } }])
  })

  it('a request is cleared on the session device and answered', async () => {
    const s = setup()
    await s.ask('app:clear-state', { bundleId: APP })
    expect(s.did).toEqual(['clearAppData'])
    expect(s.sent).toEqual([{ type: 'app:clear-state-done', sessionId: 's1', requestId: 'r1' }])
  })

  it.each([
    ['no device is up', '', { bundleId: APP }, 'No booted device'], ['no app is named', undefined, {}, 'bundleId missing'],
  ])('a request is refused when %s', async (_why, serial, payload, message) => {
    const s = setup(serial)
    await s.ask('app:clear-state', payload)
    expect(s.did).toEqual([])
    expect(s.sent).toEqual([{ type: 'app:clear-state-error', sessionId: 's1', requestId: 'r1', message }])
  })

  it.each([[null], [''], [7]])('a request that cannot be answered (%s) clears nothing', async (requestId) => {
    const s = setup()
    await s.ask('app:clear-state', { bundleId: APP }, requestId)
    expect([s.did, s.sent]).toEqual([[], []])
  })
})
