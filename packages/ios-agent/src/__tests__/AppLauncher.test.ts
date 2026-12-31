import { describe, expect, it } from 'vitest'
import { AppLauncher } from '../AppLauncher'

// Opening a link. `IOSAgent.test.ts` holds it through the relay, and holds the launches.

const tick = () => new Promise((r) => setTimeout(r, 0))

function setup() {
  const did: string[] = []
  const sent: unknown[] = []
  const world = { prepared: Promise.resolve(), open: async () => {} }
  const launcher = new AppLauncher({
    simctl: { launchApp: async () => null, openUrl: async (id, url) => { did.push(`open ${id} ${url}`); await world.open() } },
    network: { target: async () => {}, markLaunched: () => {} }, app: { markLaunched: () => {} }, inApp: { markLaunched: () => {} },
    observeApp: async () => {},
    accessibilityBeforeLaunch: (id) => { did.push(`accessibility ${id}`); return world.prepared },
    relayTakesLogs: () => false,
    send: (m) => { sent.push(m) },
  })
  return { world, did, sent, open: (device?: { deviceId: string }) => launcher.openUrl(device, { url: 'app://x', sessionId: 's', requestId: 'r' }) }
}

describe('AppLauncher opening a link', () => {
  it('waits for the accessibility a cold start would keep, and answers once it opened', async () => {
    const s = setup()
    let ready!: () => void
    s.world.prepared = new Promise((r) => { ready = r })
    s.open({ deviceId: 'a' })
    await tick()
    expect(s.did).toEqual(['accessibility a'])
    ready()
    await tick()
    expect(s.did).toEqual(['accessibility a', 'open a app://x'])
    expect(s.sent).toEqual([{ type: 'open-url:done', sessionId: 's', requestId: 'r' }])
  })

  it.each([[new Error('no scheme'), 'no scheme'], ['odd', 'odd']])('answers %s with what went wrong', async (thrown, message) => {
    const s = setup()
    s.world.open = async () => { throw thrown }
    s.open({ deviceId: 'a' })
    await tick()
    expect(s.sent).toEqual([{ type: 'open-url:error', sessionId: 's', requestId: 'r', message }])
  })

  it('answers for a session with no device, and opens nothing', async () => {
    const s = setup()
    s.open()
    await tick()
    expect(s.did).toEqual([])
    expect(s.sent).toEqual([{ type: 'open-url:error', sessionId: 's', requestId: 'r', message: 'no booted device' }])
  })
})
