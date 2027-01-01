import { describe, expect, it, vi } from 'vitest'
import { AppInstaller } from '../AppInstaller'

// An install request, and what follows from how it ended. Over the relay: `AndroidAgent.test.ts`; how the build gets there:
// `BuildInstaller.test.ts`.

const tick = () => new Promise((r) => setTimeout(r, 0))
const IDS = { sessionId: 's1', requestId: 'r1' }
const failed = (message: string) => ({ type: 'app:install-error', ...IDS, message })

function setup() {
  const log: string[] = []
  const sent: unknown[] = []
  const builds = { install: vi.fn(async (..._args: unknown[]) => { log.push('install') }) }
  const dataClear = { lateClears: vi.fn(async (_deviceId: string) => { log.push('wait for clears') }) }
  const app = { markInstalled: vi.fn((_deviceId: string, bundleId: string) => { log.push(`under test: ${bundleId}`) }) }
  const device = {
    deviceId: 'avd:Pixel', boots: { staleAfterRestart: () => () => false },
    appLogs: { stop: () => { log.push('logs stop') }, resumeWatch: () => { log.push('logs resume') } },
  }
  const installer = new AppInstaller({ builds, dataClear, app, send: (m) => { log.push(m.type); sent.push(m) } })
  const install = (build: object = {}, where: { on?: typeof device; serial?: string } = { on: device, serial: 'emulator-5554' }) =>
    installer.install(where.on, where.serial, { type: 'app:install', ...IDS, payload: { filePath: '/up/App.apk', bundleId: 'com.a', ...build } })
  return { log, sent, builds, dataClear, app, device, install }
}

describe('AppInstaller', () => {
  it('waits for a clear that could land on the new app, installs, and names it before it answers', async () => {
    const s = setup()
    s.install({ buildTicket: 't1' })
    await tick()
    expect(s.log).toEqual(['logs stop', 'wait for clears', 'install', 'under test: com.a', 'app:install-done', 'logs resume'])
    expect(s.dataClear.lateClears).toHaveBeenCalledWith('avd:Pixel')
    expect(s.builds.install).toHaveBeenCalledWith(s.device, 'emulator-5554', { filePath: '/up/App.apk', bundleId: 'com.a', buildTicket: 't1' })
    expect(s.app.markInstalled).toHaveBeenCalledWith('avd:Pixel', 'com.a')
    expect(s.sent).toEqual([{ type: 'app:install-done', ...IDS }])
  })

  it('of a build that names no app leaves the one under test', async () => {
    const s = setup()
    s.install({ bundleId: null })
    await tick()
    expect(s.log).toEqual(['logs stop', 'wait for clears', 'install', 'app:install-done', 'logs resume'])
  })

  it.each([[new Error('INSTALL_FAILED'), 'INSTALL_FAILED'], ['odd', 'odd']])('that fails is answered with why, and the watch goes on with the app that was there (%s)', async (thrown, message) => {
    const s = setup()
    s.builds.install.mockRejectedValue(thrown)
    s.install()
    await tick()
    expect(s.sent).toEqual([failed(message)])
    expect(s.log).toEqual(['logs stop', 'wait for clears', 'app:install-error', 'logs resume'])
  })

  it('is refused while a clear is still running', async () => {
    const s = setup()
    s.dataClear.lateClears.mockRejectedValue(new Error('still running'))
    s.install()
    await tick()
    expect(s.sent).toEqual([failed('still running')])
    expect(s.builds.install).not.toHaveBeenCalled()
    expect(s.log.at(-1)).toBe('logs resume')
  })

  it.each([['no session here', false, true], ['no device on adb', true, false]])('has nowhere to go with %s', async (_what, session, onAdb) => {
    const s = setup()
    s.install({}, { ...(session && { on: s.device }), ...(onAdb && { serial: 'emulator-5554' }) })
    await tick()
    expect(s.sent).toEqual([failed('No booted device')])
    expect(s.log).toEqual(['app:install-error'])
  })

  it.each([
    [{ filePath: '/up/App.app.zip' }], [{ filePath: '/up/App.app' }], [{ filePath: '/up/1789-abc', buildName: 'App.app.zip' }],
  ])('refuses an iOS build by its name: %j', async (build) => {
    const s = setup()
    s.install(build)
    await tick()
    expect(s.sent).toEqual([failed('.app.zip is an iOS simulator build — upload a .apk file for Android.')])
    expect(s.log).toEqual(['app:install-error'])
  })

  it('goes by the name the relay gave when its path reads like an iOS build', async () => {
    const s = setup()
    s.install({ filePath: '/up/App.app', buildName: 'App.apk' })
    await tick()
    expect(s.sent).toEqual([{ type: 'app:install-done', ...IDS }])
  })
})
