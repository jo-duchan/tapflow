import { afterEach, describe, expect, it, vi } from 'vitest'
import { createKeyedSerialQueue } from '@tapflowio/agent-core'
import { RunReset } from '../RunReset'

// The steps of a reset and what ends one. `IOSAgent.test.ts` holds both resets through the relay, with what each failure
// is reported as.

function setup() {
  const did: string[] = []
  const sent: unknown[] = []
  const world = { up: 'a' as string | undefined, fresh: true, offline: false, back: true, wrote: async (_go: () => boolean) => {}, boot: async () => {} }
  const note = (what: string) => async (_id: string, app?: unknown) => { did.push(typeof app === 'string' ? `${what} ${app}` : what) }
  const boots = { booting: false, over: false, staleAfterRestart: () => () => boots.over }
  const sessions = new Map([['s', { boots }]])
  const replayPrep = createKeyedSerialQueue()
  const runReset = new RunReset({
    simctl: {
      waitForBootStatus: async () => { did.push('services'); await world.boot() },
      uninstallAppForReset: note('uninstall'), clearAppDataIfInstalled: note('files'), reinstallAppInPlace: note('reinstall'),
      resetKeychain: note('keychain'), resetPrivacy: note('privacy'), clearLocation: note('location'),
      setPasteboard: async (_id, _text, go) => { did.push('pasteboard'); await world.wrote(go!) },
      resetKeyboardLanguage: async (_id, ms) => { did.push(`keyboard within budget ${ms! > 0 && ms! <= 60_000}`) },
    },
    network: { state: () => ({ offline: world.offline }) as never, setOffline: async () => { did.push('online'); return { offline: !world.back } as never } },
    clipboard: { exclusive: (_id, run) => run() },
    captures: { freshRunner: async (id, _stale, ms) => { did.push(`runner ${id} ${ms}`); return world.fresh } },
    rotation: { standUpHeld: async () => { did.push('upright') } },
    session: (id) => sessions.get(id),
    deviceFor: async () => world.up,
    replayPrep,
    runnerWaitMs: 30,
    send: (m) => { sent.push(m) },
  })
  return { runReset, world, did, sent, boots, sessions, replayPrep }
}

const SERVICES = ['keychain', 'privacy', 'pasteboard', 'location']
const KEYBOARD = 'keyboard within budget true'
const RESTARTED = { type: 'device:run-reset-error', message: 'The device was shut down or restarted during the reset' }

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

describe('RunReset', () => {
  it('resets a run\'s apps first and the keyboard last, and leaves the network and the turn to the boot', async () => {
    const s = setup()
    s.world.offline = true
    const report = await s.runReset.reset('a', { uninstall: ['x'], clear: ['y'] }, () => false)
    expect(s.did).toEqual(['services', 'uninstall x', 'files y', ...SERVICES, KEYBOARD])
    expect(report).toEqual({ done: ['app-uninstall', 'app-files', 'keychain', 'privacy-services', 'pasteboard', 'location'], failed: [] })
  })

  it('reinstalls a held device\'s apps in place, and puts it online and upright', async () => {
    const s = setup()
    s.world.offline = true
    expect(await s.runReset.resetHeld('s', ['x'])).toMatchObject({ type: 'device:run-reset-done', report: { failed: [] } })
    expect(s.did).toEqual(['runner a 30', 'services', 'reinstall x', ...SERVICES, 'online', 'upright', KEYBOARD])
    expect(s.sent).toEqual([{ type: 'network:state', sessionId: 's', payload: { offline: false } }])
  })

  it('leaves a device that is online alone, and reports one that stays offline', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const s = setup()
    await s.runReset.resetHeld('s', [])
    expect(s.did).not.toContain('online')
    s.world.offline = true
    s.world.back = false
    expect(await s.runReset.resetHeld('s', [])).toMatchObject({ report: { failed: ['network'] } })
  })

  it('refuses a held reset with no device up, during a boot, or without the runner replaced', async () => {
    const s = setup()
    expect(await s.runReset.resetHeld('none', [])).toEqual({ type: 'device:run-reset-error', message: 'No booted device' })
    s.boots.booting = true
    expect(await s.runReset.resetHeld('s', [])).toEqual({ type: 'device:run-reset-error', message: 'The device is still booting' })
    s.boots.booting = false
    s.world.fresh = false
    expect(await s.runReset.resetHeld('s', [])).toEqual(RESTARTED)
    s.world.up = undefined
    expect(await s.runReset.resetHeld('s', [])).toEqual({ type: 'device:run-reset-error', message: 'No booted device' })
    expect(s.did).toEqual(['runner a 30'])
  })

  it.each(['restarted', 'replaced'])('answers an error, not a partial report, for a device %s meanwhile', async (how) => {
    const s = setup()
    s.world.boot = async () => {
      if (how === 'restarted') s.boots.over = true
      else s.sessions.set('s', { boots: { ...s.boots } })
    }
    expect(await s.runReset.resetHeld('s', ['x'])).toEqual(RESTARTED)
    expect(s.did).toEqual(['runner a 30', 'services'])
  })

  it('goes behind what the device is already asked before a replay', async () => {
    const s = setup()
    let end!: () => void
    const ahead = s.replayPrep('a', () => new Promise<void>((r) => { end = r }))
    const reset = s.runReset.resetHeld('s', [])
    await new Promise((r) => setTimeout(r, 0))
    expect(s.did).toEqual([])
    end()
    await ahead
    expect(await reset).toMatchObject({ type: 'device:run-reset-done' })
  })

  it('gives the pasteboard ten seconds, and stops trying after them', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const s = setup()
    let go!: () => boolean
    s.world.wrote = (g) => { go = g; return new Promise(() => {}) }
    const reset = s.runReset.reset('a', { uninstall: [], clear: [] }, () => false)
    await vi.advanceTimersByTimeAsync(9_999)
    expect(s.did.at(-1)).toBe('pasteboard')
    expect(go()).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(go()).toBe(false)
    expect((await reset).failed).toEqual(['pasteboard'])
    expect(s.did.slice(-2)).toEqual(['location', KEYBOARD])
  })
})
