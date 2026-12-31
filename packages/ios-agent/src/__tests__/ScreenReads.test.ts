import { describe, expect, it, vi } from 'vitest'
import type { UIElement } from '@tapflowio/agent-core'
import type { ReachResult, ReachTarget } from '@tapflowio/protocol'
import type { ObserverRead, ObserverReachRead } from '../AppObserver'
import { ScreenReads, type ScreenReadsDeps } from '../ScreenReads'
import { SessionBoots } from '../SessionBoots'

// Who is asked for what is on the screen, and what is answered. `IOSAgent.test.ts` holds the same against a relay, and
// `InAppReader`, `AppObserver` and `observerReach` have their own.

const APP = 'com.example.app'
const el = (label: string) => ({ role: 'button', label, frame: { x: 0, y: 0, width: 0.1, height: 0.1 } }) as unknown as UIElement
const ok: ReachResult = { state: 'reachable', x: 0.5, y: 0.5 } as unknown as ReachResult
const IDS = { sessionId: 's', requestId: 'r' }
const target = (identifier: string) => ({ identifier }) as unknown as ReachTarget
const GONE = 'the device was shut down or booted again while'

function setup(over: { multiPanel?: boolean; app?: string | null; installing?: boolean; answersReach?: boolean } = {}) {
  let app = over.app === null ? undefined : over.app ?? APP
  const sent: Array<Record<string, unknown>> = []
  const deps = {
    simctl: { screenshot: vi.fn(async () => Buffer.from('img')), keyboardLanguage: vi.fn(async () => 'ko_KR') },
    devices: { isMultiPanel: vi.fn((id: string) => id === 'dev-1' && (over.multiPanel ?? false)) },
    foldables: { changing: vi.fn(() => false), litPanel: vi.fn((): unknown => ({ screenId: 7 })) },
    app: { current: vi.fn(() => app), markAnswered: vi.fn() },
    inApp: { answersReach: vi.fn(() => over.answersReach ?? true), markReachSilent: vi.fn(), readTree: vi.fn(async (): Promise<unknown> => undefined) },
    appObserver: { read: vi.fn(async (): Promise<ObserverRead> => ({ kind: 'silent' })), reach: vi.fn(async (): Promise<ObserverReachRead> => ({ kind: 'silent' })) },
    runner: {
      readWithTurn: vi.fn(async () => ({ elements: [el('runner')], interfaceTurn: 90, aspect: 2 })),
      reach: vi.fn(async (_id: string, _app: string, targets: ReachTarget[]) => targets.map(() => ok)),
    },
    installs: { isInstalling: vi.fn(() => over.installing ?? false) },
    send: (reply: unknown) => { sent.push(reply as Record<string, unknown>) },
  }
  const boots = new SessionBoots()
  boots.booted = true
  const device = { deviceId: 'dev-1', boots }
  const reply = async () => { await vi.waitFor(() => expect(sent).toHaveLength(1)); return sent[0]! }
  return { deps, device, boots, sent, reply, screen: new ScreenReads(deps as unknown as ScreenReadsDeps), appGoes: () => { app = undefined } }
}
/** A call the test answers when it chooses. */
function held<T>(mock: { mockImplementationOnce(f: () => Promise<T>): unknown }) {
  let release!: (value: T) => void
  const asked = new Promise<void>((started) => {
    mock.mockImplementationOnce(() => { started(); return new Promise<T>((r) => { release = r }) })
  })
  return { asked, release: (value: T) => release(value) }
}

describe('ScreenReads', () => {
  it('answers for no device what each request takes as no answer', () => {
    const { screen, sent, deps } = setup()
    screen.answerTree(undefined, IDS)
    screen.answerReach(undefined, { ...IDS, targets: [target('a'), target('b')] })
    screen.answerField(undefined, IDS)
    screen.answerKeyboard(undefined, IDS)
    screen.answerScreenshot(undefined, IDS)
    expect(sent).toEqual([
      { type: 'ui:tree:error', ...IDS, message: 'No booted device' },
      { type: 'ui:reach:response', ...IDS, results: [{ state: 'unknown', reason: 'no booted device' }, { state: 'unknown', reason: 'no booted device' }] },
      { type: 'ui:field:response', ...IDS, field: null, reason: 'failed' },
      { type: 'ui:keyboard:response', ...IDS, keyboard: { shown: null } },
      { type: 'screenshot:error', ...IDS, message: 'No booted device' },
    ])
    expect([deps.simctl.screenshot.mock.calls.length, deps.runner.reach.mock.calls.length]).toEqual([0, 0])
  })

  describe('the tree', () => {
    it('is the app\'s where it answers', async () => {
      const s = setup()
      s.deps.inApp.readTree.mockResolvedValue({ elements: [el('app')], interfaceTurn: 0, aspect: 2.17 })
      s.screen.answerTree(s.device, IDS)
      expect(await s.reply()).toEqual({ type: 'ui:tree:response', ...IDS, elements: [el('app')], interfaceTurn: 0, aspect: 2.17 })
      expect(s.deps.inApp.readTree).toHaveBeenCalledExactlyOnceWith('dev-1', APP)
      expect(s.deps.runner.readWithTurn).not.toHaveBeenCalled()
    })

    it('is the runner\'s where the app does not', async () => {
      const s = setup()
      s.screen.answerTree(s.device, IDS)
      expect(await s.reply()).toEqual({ type: 'ui:tree:response', ...IDS, elements: [el('runner')], interfaceTurn: 90, aspect: 2 })
      expect(s.deps.runner.readWithTurn).toHaveBeenCalledExactlyOnceWith('dev-1', APP)
    })

    it('leaves out what the reader did not say', async () => {
      const s = setup()
      s.deps.runner.readWithTurn.mockResolvedValue({ elements: [] } as never)
      s.screen.answerTree(s.device, IDS)
      expect(Object.keys(await s.reply())).toEqual(['type', 'sessionId', 'requestId', 'elements'])
    })

    it('is the runner\'s alone on a device with two panels, without the turn', async () => {
      const s = setup({ multiPanel: true })
      s.screen.answerTree(s.device, IDS)
      expect(await s.reply()).toEqual({ type: 'ui:tree:response', ...IDS, elements: [el('runner')], aspect: 2 })
      expect(s.deps.inApp.readTree).not.toHaveBeenCalled()
    })

    it('is refused before an app is launched, and says why the runner failed', async () => {
      const none = setup({ app: null })
      none.screen.answerTree(none.device, IDS)
      expect(await none.reply()).toEqual({ type: 'ui:tree:error', ...IDS, message: 'no app launched — launch an app before querying the UI tree' })
      expect(none.deps.runner.readWithTurn).not.toHaveBeenCalled()
      const s = setup()
      s.deps.runner.readWithTurn.mockRejectedValue(new Error('runner gone'))
      s.screen.answerTree(s.device, IDS)
      expect(await s.reply()).toMatchObject({ type: 'ui:tree:error', message: 'runner gone' })
    })

    it('reads without a relay for the agent\'s own callers', async () => {
      const s = setup()
      expect(await s.screen.readTree(s.device)).toEqual([el('runner')])
      expect(s.sent).toEqual([])
    })
  })

  const goings = [
    ['it is shut down', (s: ReturnType<typeof setup>) => s.boots.retire('shut-down')],
    ['it is quit outside tapflow', (s: ReturnType<typeof setup>) => { s.boots.booted = false }],
    ['a boot takes it down', (s: ReturnType<typeof setup>) => s.appGoes()],
  ] as const
  it.each(goings)('starts no runner for a tree or a reach when %s while the app is asked', async (_what, happen) => {
    const tree = setup()
    const treeRead = held(tree.deps.inApp.readTree)
    tree.screen.answerTree(tree.device, IDS)
    await treeRead.asked
    happen(tree)
    treeRead.release(undefined)
    expect((await tree.reply()).message).toContain(GONE)
    const reach = setup()
    const reachRead = held(reach.deps.appObserver.reach)
    reach.screen.answerReach(reach.device, { ...IDS, targets: [target('a')] })
    await reachRead.asked
    happen(reach)
    reachRead.release({ kind: 'silent' })
    expect((await reach.reply()).results).toEqual([{ state: 'unknown', reason: expect.stringContaining(GONE) }])
    expect([tree.deps.runner.readWithTurn.mock.calls, reach.deps.runner.reach.mock.calls]).toEqual([[], []])
    expect(reach.deps.inApp.markReachSilent).not.toHaveBeenCalled()
  })

  describe('where touches land', () => {
    it.each([
      ['a device with two panels', { multiPanel: true }, APP],
      ['an app that does not answer it', { answersReach: false }, APP],
      ['no app launched', { app: null }, ''],
    ])('asks the runner alone for %s', async (_what, over, app) => {
      const s = setup(over)
      s.screen.answerReach(s.device, { ...IDS, targets: [target('a')] })
      expect(await s.reply()).toEqual({ type: 'ui:reach:response', ...IDS, results: [ok] })
      expect(s.deps.runner.reach).toHaveBeenCalledExactlyOnceWith('dev-1', app, [target('a')])
      expect(s.deps.appObserver.reach).not.toHaveBeenCalled()
    })

    it('asks the app first, and the runner for the targets it handed back, in their places', async () => {
      const s = setup()
      s.deps.appObserver.reach.mockResolvedValue({ kind: 'answer', results: [{ state: 'missing', candidates: 0 }, { state: 'runner' }, { state: 'missing', candidates: 0 }, { state: 'runner' }] } as never)
      s.deps.runner.reach.mockResolvedValue([ok])
      s.screen.answerReach(s.device, { ...IDS, targets: ['a', 'b', 'c', 'd'].map(target) })
      const results = (await s.reply()).results as ReachResult[]
      expect(results.map((r) => r.state)).toEqual(['missing', 'reachable', 'missing', 'unknown'])
      expect(results[3]).toEqual({ state: 'unknown', reason: 'the tree runner answered for other elements' })
      expect(s.deps.appObserver.reach).toHaveBeenCalledExactlyOnceWith('dev-1', APP, ['a', 'b', 'c', 'd'].map(target))
      expect(s.deps.runner.reach).toHaveBeenCalledExactlyOnceWith('dev-1', APP, [target('b'), target('d')])
      expect(s.deps.inApp.markReachSilent).not.toHaveBeenCalled()
    })

    it('does not ask the runner when the app answered for all', async () => {
      const s = setup()
      s.deps.appObserver.reach.mockResolvedValue({ kind: 'answer', results: [{ state: 'missing', candidates: 0 }] } as never)
      s.screen.answerReach(s.device, { ...IDS, targets: [target('a')] })
      expect((await s.reply()).results).toMatchObject([{ state: 'missing', candidates: 0 }])
      expect(s.deps.runner.reach).not.toHaveBeenCalled()
    })

    it('asks the runner for all of them when the app is silent or cannot be asked, and notes only a silence', async () => {
      const silent = setup()
      silent.screen.answerReach(silent.device, { ...IDS, targets: [target('a')] })
      expect((await silent.reply()).results).toEqual([ok])
      expect(silent.deps.inApp.markReachSilent).toHaveBeenCalledExactlyOnceWith('dev-1')
      const failed = setup()
      failed.deps.appObserver.reach.mockRejectedValue(new Error('no container'))
      failed.screen.answerReach(failed.device, { ...IDS, targets: [target('a')] })
      expect((await failed.reply()).results).toEqual([ok])
      expect(failed.deps.inApp.markReachSilent).not.toHaveBeenCalled()
    })

    it('answers unknown for each target with the first line of why the runner failed', async () => {
      const s = setup({ answersReach: false })
      s.deps.runner.reach.mockRejectedValue(new Error('runner gone\nxcodebuild -destination id=dev-1'))
      s.screen.answerReach(s.device, { ...IDS, targets: [target('a'), target('b')] })
      expect((await s.reply()).results).toEqual([{ state: 'unknown', reason: 'runner gone' }, { state: 'unknown', reason: 'runner gone' }])
    })

    it('takes targets that are not a list as none, which the app is not asked for', async () => {
      const s = setup()
      s.screen.answerReach(s.device, { ...IDS, targets: 'all' })
      expect((await s.reply()).results).toEqual([])
      expect(s.deps.appObserver.reach).not.toHaveBeenCalled()
    })
  })

  describe('what the app says of itself', () => {
    const answer = { kind: 'answer', focused: 0, keyboard: { shown: false } } as unknown as ObserverRead

    it('is asked of the app under test, and an answer is noted', async () => {
      const s = setup()
      s.deps.appObserver.read.mockResolvedValue(answer)
      expect(await s.screen.readApp('dev-1')).toBe(answer)
      expect(s.deps.appObserver.read).toHaveBeenCalledExactlyOnceWith('dev-1', APP)
      expect(s.deps.app.markAnswered).toHaveBeenCalledExactlyOnceWith('dev-1')
    })

    it('notes nothing for a silence, a failure, or an answer with no app named', async () => {
      const s = setup()
      await s.screen.readApp('dev-1')
      s.deps.appObserver.read.mockRejectedValueOnce(new Error('no container'))
      await expect(s.screen.readApp('dev-1')).rejects.toThrow('no container')
      const none = setup({ app: null })
      none.deps.appObserver.read.mockResolvedValue(answer)
      await none.screen.readApp('dev-1')
      expect(none.deps.appObserver.read).toHaveBeenCalledExactlyOnceWith('dev-1', '')
      expect([s.deps.app.markAnswered.mock.calls, none.deps.app.markAnswered.mock.calls]).toEqual([[], []])
    })

    it('is that no app is in front while the first one installs, and only then', async () => {
      const first = setup({ app: null, installing: true })
      expect(await first.screen.readApp('dev-1')).toEqual({ kind: 'away' })
      expect(first.deps.appObserver.read).not.toHaveBeenCalled()
      const next = setup({ installing: true })
      expect(await next.screen.readApp('dev-1')).toEqual({ kind: 'silent' })
    })

    it('carries the keyboard\'s language beside the field, and goes without when it cannot be read', async () => {
      const s = setup()
      s.screen.answerField(s.device, IDS)
      expect(await s.reply()).toMatchObject({ type: 'ui:field:response', ...IDS, field: null, language: 'ko_KR' })
      const none = setup()
      none.deps.appObserver.read.mockResolvedValue({ kind: 'away' })
      none.deps.simctl.keyboardLanguage.mockRejectedValue(new Error('no plist'))
      none.screen.answerField(none.device, IDS)
      const reply = await none.reply()
      expect(reply).toMatchObject({ type: 'ui:field:response', field: null })
      expect(reply).not.toHaveProperty('language')
      expect(reply.reason).not.toBe('failed') // the field itself was read
    })

    it('is a failed field and an unknown keyboard when the read fails', async () => {
      const s = setup()
      s.deps.appObserver.read.mockRejectedValue(new Error('the field held a secret'))
      s.screen.answerField(s.device, IDS)
      expect(await s.reply()).toEqual({ type: 'ui:field:response', ...IDS, field: null, reason: 'failed' })
      s.sent.length = 0
      s.screen.answerKeyboard(s.device, IDS)
      expect(await s.reply()).toEqual({ type: 'ui:keyboard:response', ...IDS, keyboard: { shown: null } })
    })
  })

  describe('a screenshot', () => {
    it('is of the device, in the format asked for, png when none was', async () => {
      for (const [format, want] of [['jpeg', 'jpeg'], [undefined, 'png'], [null, 'png']] as const) {
        const s = setup()
        s.screen.answerScreenshot(s.device, { ...IDS, format: format as 'jpeg' })
        expect(await s.reply()).toEqual({ type: 'screenshot:done', ...IDS, format: want, data: Buffer.from('img').toString('base64') })
        expect(s.deps.simctl.screenshot).toHaveBeenCalledExactlyOnceWith('dev-1', want)
      }
    })

    it('leaves the format to simctl for the agent\'s own callers', async () => {
      const s = setup()
      await s.screen.screenshot('dev-1')
      expect(s.deps.simctl.screenshot.mock.calls).toEqual([['dev-1']])
    })

    it('is of the lit panel on a device with two', async () => {
      const s = setup({ multiPanel: true })
      await s.screen.screenshot('dev-1')
      await s.screen.screenshot('dev-1', 'jpeg')
      expect(s.deps.simctl.screenshot.mock.calls).toEqual([['dev-1', 'png', 7], ['dev-1', 'jpeg', 7]])
    })

    it.each([
      ['the panel is not known', (s: ReturnType<typeof setup>) => s.deps.foldables.litPanel.mockReturnValue(null)],
      ['a fold is under way', (s: ReturnType<typeof setup>) => s.deps.foldables.changing.mockReturnValue(true)],
    ])('is refused while %s', async (_what, happen) => {
      const s = setup({ multiPanel: true })
      happen(s)
      s.screen.answerScreenshot(s.device, IDS)
      expect(await s.reply()).toMatchObject({ type: 'screenshot:error', message: expect.stringContaining('is not known yet') })
      expect(s.deps.simctl.screenshot).not.toHaveBeenCalled()
    })

    it('says why it failed', async () => {
      const s = setup()
      s.deps.simctl.screenshot.mockRejectedValue(new Error('no display'))
      s.screen.answerScreenshot(s.device, IDS)
      expect(await s.reply()).toEqual({ type: 'screenshot:error', ...IDS, message: 'no display' })
    })
  })
})
