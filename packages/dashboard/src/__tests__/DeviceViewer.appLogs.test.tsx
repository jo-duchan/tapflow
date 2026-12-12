import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import type { AndroidChrome, BrowserInbound } from '@/lib/types'
import type { CaptureTap } from '@/lib/flowCapture/tap'
import { fakeAppLogLayout } from './appLogLayout'
import { loadAppLogRows } from '@/components/device/shared/appLogRowsChunk'

const send = vi.fn()
let deliver: ((message: BrowserInbound) => void) | null = null
let captureTap: CaptureTap | null = null

vi.mock('@/hooks/useRelay', () => ({
  useRelay: (onMessage: (message: BrowserInbound) => void) => {
    deliver = onMessage
    return { send, connected: true }
  },
}))
vi.mock('@/hooks/usePerfMode', () => ({
  usePerfMode: () => ({ perfMode: false, visible: false }),
}))
vi.mock('@/hooks/useAudioPlayback', () => ({ useAudioPlayback: () => ({ pushFrame: vi.fn() }) }))
vi.mock('@/lib/decoders/pickDecoder', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decoders/pickDecoder')>()),
  canDecodeH264: () => false,
}))
vi.mock('@/components/flow-capture/FlowCaptureDialog', () => ({
  default: ({ tap }: { tap: CaptureTap }) => {
    captureTap = tap
    return null
  },
}))

const { DeviceViewer } = await import('@/components/DeviceViewer')
let frames: FrameRequestCallback[] = []
let layout: ReturnType<typeof fakeAppLogLayout>

const CHROME = {
  framePng: 'iVBORw0KGgo=',
  bezelWidth: 10,
  bezelHeight: 10,
  compositeWidth: 100,
  compositeHeight: 200,
  padding: { left: 0, right: 0, top: 0, bottom: 0 },
  screenRect: { x: 0, y: 0, width: 100, height: 200 },
  screenCornerRadius: 0,
  logicalWidth: 50,
  logicalHeight: 100,
  buttons: [],
}

const ANDROID_CHROME: AndroidChrome = {
  streamType: 'h264',
  buttons: [{ name: 'home', accessibilityTitle: 'Home', keyCode: 3 }],
  screenWidth: 1080,
  screenHeight: 2400,
}

describe('DeviceViewer app log feed', () => {
  // The log's rows are a lazy chunk; loaded up front so a test can read them in the same frame.
  beforeAll(() => loadAppLogRows())
  beforeEach(() => {
    // Reset, not cleared: a test that has the relay take each send must not leave it doing so for the next.
    send.mockReset()
    deliver = null
    captureTap = null
    frames = []
    layout = fakeAppLogLayout()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback)
      return frames.length
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    layout.restore()
  })
  const flushFrames = () => act(() => frames.splice(0).forEach((callback) => callback(0)))
  const sent = (type: string) => send.mock.calls.map(([message]) => message).findLast((message) => message.type === type)!
  const output = () => screen.queryByRole('region', { name: 'App log output' })
  const lines = () => Array.from(output()!.querySelectorAll('[data-log-line]'), (line) => line.textContent)

  /** A joined, booted, installed session with its frame, ready for Launch. */
  function installed() {
    render(<DeviceViewer sessionId="mine" deviceId="dev-1" buildId={7} />)
    act(() => {
      deliver!({ type: 'session:joined', sessionId: 'mine', capabilities: ['app-logs'] })
    })
    act(() => {
      deliver!({ type: 'device:ready', sessionId: 'mine', payload: { deviceId: 'dev-1' } })
    })
    act(() => {
      deliver!({ type: 'app:install-done', sessionId: 'mine', requestId: sent('app:install').requestId })
      deliver!({ type: 'session:chrome', sessionId: 'mine', payload: CHROME })
    })
  }
  function launch(): string {
    act(() => { screen.getByLabelText('Launch app').click() })
    return sent('app:launch').requestId
  }
  function launched(): string {
    installed()
    const requestId = launch()
    act(() => {
      deliver!({ type: 'app:launch-done', sessionId: 'mine', requestId })
    })
    return requestId
  }

  it('renders only its current launch logs for its own session, one row per line, in arrival order', () => {
    const launchId = launched()
    act(() => {
      deliver!({ type: 'app:log', sessionId: 'other', launchId, text: 'foreign log' })
    })
    act(() => {
      deliver!({ type: 'app:log', sessionId: 'mine', launchId: 'older-launch', text: 'stale log' })
    })
    act(() => {
      deliver!({ type: 'app:log', sessionId: 'mine', launchId, text: 'first\n' })
      deliver!({ type: 'app:log', sessionId: 'mine', launchId, text: 'second\t🚀' })
    })

    flushFrames()
    expect(lines()).toEqual(['first', 'second\t🚀'])
    expect(screen.getByText('2 lines')).toBeTruthy()
  })

  // Shown only between a launch and what ends that app: "waiting" anywhere else promises output that is not coming.
  it('is not shown before a launch, and waits for output once launched', () => {
    installed()
    expect(screen.queryByRole('region', { name: 'App logs' })).toBeNull()
    launch()
    expect(output()!.textContent).toMatch(/Waiting for app logs/)
  })

  it('goes away when the launch fails', () => {
    installed()
    const requestId = launch()
    act(() => {
      deliver!({ type: 'app:launch-error', sessionId: 'mine', requestId, message: 'not installed' })
    })
    expect(screen.queryByRole('region', { name: 'App logs' })).toBeNull()
  })

  it('clears the previous app output when launching again', () => {
    const first = launched()
    act(() => {
      deliver!({ type: 'app:log', sessionId: 'mine', launchId: first, text: 'previous app output' })
    })
    flushFrames()
    expect(lines()).toEqual(['previous app output'])

    const next = launch()
    flushFrames()
    expect(output()!.textContent).toMatch(/Waiting for app logs/)
    act(() => {
      deliver!({ type: 'app:log', sessionId: 'mine', launchId: first, text: 'late previous app output' })
      deliver!({ type: 'app:log', sessionId: 'mine', launchId: next, text: 'new app output' })
    })
    flushFrames()
    expect(lines()).toEqual(['new app output'])
  })

  // Each of these ends the app the logs came from, and a chunk still on its way for that launch is dropped after it.
  // A new boot, the agent going away and a rebound are not here: each drops the frame, which unmounts the whole viewer,
  // so a test of them would pass with their clears deleted.
  it.each([
    ['a re-join', { type: 'session:joined', sessionId: 'mine', capabilities: ['app-logs'] }],
    ['the session ending', { type: 'session:terminated', sessionId: 'mine', reason: 'agent-disconnected' }],
  ] as const)('closes the log on %s, and drops that launch\'s late output', (_case, message) => {
    const launchId = launched()
    act(() => {
      deliver!({ type: 'app:log', sessionId: 'mine', launchId, text: 'running' })
    })
    flushFrames()
    act(() => {
      deliver!(message as BrowserInbound)
    })
    act(() => {
      deliver!({ type: 'app:log', sessionId: 'mine', launchId, text: 'late' })
    })
    flushFrames()
    expect(screen.queryByRole('region', { name: 'App logs' })).toBeNull()
  })

  describe('a watched app', () => {
    const marks = () => Array.from(output()!.querySelectorAll('[data-log-mark]'), (line) => line.textContent)
    const rows = () => Array.from(output()!.querySelectorAll('[data-log-line], [data-log-mark]'), (line) => line.textContent)
    function watchedInstalled() {
      render(<DeviceViewer sessionId="mine" deviceId="dev-1" buildId={7} />)
      act(() => { deliver!({ type: 'session:joined', sessionId: 'mine', capabilities: ['app-logs', 'app-log-watch'] }) })
      act(() => { deliver!({ type: 'device:ready', sessionId: 'mine', payload: { deviceId: 'dev-1' } }) })
      act(() => {
        deliver!({ type: 'app:install-done', sessionId: 'mine', requestId: sent('app:install').requestId })
        deliver!({ type: 'session:chrome', sessionId: 'mine', payload: CHROME })
      })
    }
    const run = (event: 'started' | 'running' | 'exited', pid: number) =>
      act(() => { deliver!({ type: 'app:log:run', sessionId: 'mine', watchId: 'w', event, pid }) })
    const log = (text: string) => act(() => { deliver!({ type: 'app:log', sessionId: 'mine', watchId: 'w', text }) })

    it('opens on the app opened from the home screen, with no Launch, and marks a crash and a relaunch', () => {
      watchedInstalled()
      expect(output()).toBeNull()
      run('started', 100)
      log('hello\n')
      log('crash')
      run('exited', 100)
      run('started', 200)
      log('again\n')
      flushFrames()
      expect(rows()).toEqual(['── App started (pid 100) ──', 'hello', 'crash', '── App exited (pid 100) ──', '── App started (pid 200) ──', 'again'])
      expect(marks()).toHaveLength(3)
    })

    it('keeps the log through a Launch, which neither empties it nor waits on a launch id', () => {
      watchedInstalled()
      run('started', 100)
      log('first run\n')
      flushFrames()
      launch()
      run('exited', 100)
      run('started', 200)
      flushFrames()
      expect(rows()).toEqual(['── App started (pid 100) ──', 'first run', '── App exited (pid 100) ──', '── App started (pid 200) ──'])
    })

    it('shows nothing an install emptied it of, until the next run starts', () => {
      // The viewer empties the log only for a send the relay took.
      send.mockReturnValue(true)
      render(<DeviceViewer sessionId="mine" deviceId="dev-1" buildId={7} />)
      act(() => { deliver!({ type: 'session:joined', sessionId: 'mine', capabilities: ['app-logs', 'app-log-watch'] }) })
      act(() => { deliver!({ type: 'device:ready', sessionId: 'mine', payload: { deviceId: 'dev-1' } }) })
      expect(sent('app:install').keepIfInstalled).toBeUndefined()
      log('the old app, still writing\n')
      run('exited', 50)
      flushFrames()
      expect(output()).toBeNull()
      run('started', 60)
      log('new\n')
      flushFrames()
      expect(rows()).toEqual(['── App started (pid 60) ──', 'new'])
    })

    it('follows Launch again when the agent that comes back does not watch', () => {
      watchedInstalled()
      act(() => { deliver!({ type: 'session:rebound', sessionId: 'mine', capabilities: ['app-logs'] }) })
      act(() => { deliver!({ type: 'device:ready', sessionId: 'mine', payload: { deviceId: 'dev-1' } }) })
      act(() => { deliver!({ type: 'session:chrome', sessionId: 'mine', payload: CHROME }) })
      const launchId = launch()
      act(() => { deliver!({ type: 'app:log', sessionId: 'mine', launchId, text: 'old agent\n' }) })
      flushFrames()
      expect(lines()).toEqual(['old agent'])
    })

    it('is not opened by an exit alone, which is all a cleared app would show', () => {
      watchedInstalled()
      run('exited', 100)
      flushFrames()
      expect(output()).toBeNull()
      run('started', 101)
      flushFrames()
      expect(rows()).toEqual(['── App started (pid 101) ──'])
    })

    it('keeps the log over a reconnect, and marks a device that came up from off', () => {
      watchedInstalled()
      run('started', 100)
      log('before\n')
      flushFrames()
      act(() => { deliver!({ type: 'session:joined', sessionId: 'mine', capabilities: ['app-logs', 'app-log-watch'] }) })
      act(() => { deliver!({ type: 'device:booting', sessionId: 'mine' }) })
      act(() => { deliver!({ type: 'device:ready', sessionId: 'mine', payload: { deviceId: 'dev-1', cold: true } }) })
      run('running', 300)
      flushFrames()
      expect(rows()).toEqual(['── App started (pid 100) ──', 'before', '── Device restarted ──', '── App running (pid 300) ──'])
    })
  })

  describe('focus when the log box closes under it (#1234)', () => {
    function openCaptureTap(): Promise<CaptureTap> {
      act(() => { screen.getByRole('button', { name: 'Capture flow' }).click() })
      return vi.waitFor(() => {
        expect(captureTap).not.toBeNull()
        return captureTap!
      })
    }

    it.each([
      ['the App logs toggle', () => screen.getByRole('button', { name: 'App logs' })],
      ['the Copy button', () => screen.getByRole('button', { name: 'Copy' })],
      ['the scrollable log body', () => output()!],
    ])('moves focus from %s to Launch app when the launch fails', (_label, focusTarget) => {
      installed()
      const requestId = launch()
      act(() => {
        deliver!({ type: 'app:log', sessionId: 'mine', launchId: requestId, text: 'starting…\n' })
      })
      flushFrames()

      const el = focusTarget()
      act(() => { el.focus() })
      expect(el).toHaveFocus()

      act(() => {
        deliver!({ type: 'app:launch-error', sessionId: 'mine', requestId, message: 'not installed' })
      })

      expect(screen.queryByRole('region', { name: 'App logs' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Launch app' })).toHaveFocus()
    })

    it('moves focus to Launch app on launch failure in AndroidViewer too', () => {
      render(<DeviceViewer sessionId="mine" deviceId="dev-1" platform="android" buildId={7} />)
      act(() => { deliver!({ type: 'session:joined', sessionId: 'mine', capabilities: ['app-logs'] }) })
      act(() => { deliver!({ type: 'device:ready', sessionId: 'mine', payload: { deviceId: 'dev-1' } }) })
      act(() => {
        deliver!({ type: 'app:install-done', sessionId: 'mine', requestId: sent('app:install').requestId })
        deliver!({ type: 'session:chrome', sessionId: 'mine', payload: ANDROID_CHROME })
      })
      const requestId = launch()
      act(() => { output()!.focus() })
      expect(output()).toHaveFocus()

      act(() => {
        deliver!({ type: 'app:launch-error', sessionId: 'mine', requestId, message: 'crashed' })
      })

      expect(screen.queryByRole('region', { name: 'App logs' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Launch app' })).toHaveFocus()
    })

    it.each([
      ['a re-join', { type: 'session:joined', sessionId: 'mine', capabilities: ['app-logs'] }],
      ['the session ending', { type: 'session:terminated', sessionId: 'mine', reason: 'agent-disconnected' }],
    ] as const)('moves focus to Launch app when %s closes the log box', (_case, message) => {
      const launchId = launched()
      act(() => { deliver!({ type: 'app:log', sessionId: 'mine', launchId, text: 'running\n' }) })
      flushFrames()

      const toggle = screen.getByRole('button', { name: 'App logs' })
      act(() => { toggle.focus() })
      expect(toggle).toHaveFocus()

      act(() => { deliver!(message as BrowserInbound) })

      expect(screen.queryByRole('region', { name: 'App logs' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Launch app' })).toHaveFocus()
    })

    it.each([
      ['a replay app:launch', { type: 'app:launch', sessionId: 'mine', requestId: 'replay-launch', buildId: 7 }],
      ['a replay app:clear-state', { type: 'app:clear-state', sessionId: 'mine', requestId: 'replay-clear', payload: { bundleId: 'com.example.app' } }],
    ] as const)('moves focus to Launch app when %s closes the log box', async (_case, replayMessage) => {
      send.mockReturnValue(true)
      render(<DeviceViewer sessionId="mine" deviceId="dev-1" buildId={7} capturingSteps />)
      act(() => { deliver!({ type: 'session:joined', sessionId: 'mine', capabilities: ['app-logs'] }) })
      act(() => { deliver!({ type: 'device:ready', sessionId: 'mine', payload: { deviceId: 'dev-1' } }) })
      act(() => {
        deliver!({ type: 'app:install-done', sessionId: 'mine', requestId: sent('app:install').requestId })
        deliver!({ type: 'session:chrome', sessionId: 'mine', payload: CHROME })
      })
      const tap = await openCaptureTap()
      const launchId = launch()
      act(() => { deliver!({ type: 'app:launch-done', sessionId: 'mine', requestId: launchId }) })
      act(() => { deliver!({ type: 'app:log', sessionId: 'mine', launchId, text: 'running\n' }) })
      flushFrames()

      act(() => { output()!.focus() })
      expect(output()).toHaveFocus()

      act(() => { tap.send(replayMessage) })

      expect(screen.queryByRole('region', { name: 'App logs' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Launch app' })).toHaveFocus()
    })

    it('falls back to the first enabled toolbar control when Launch is disabled as the box closes', () => {
      installed()
      launch()
      // Launch is still in flight (disabled) while focus sits inside the log box; a re-join clears the log
      // without clearing `launching`, so focus falls back to the toolbar's next enabled control (Home).
      expect(screen.getByRole('button', { name: 'Launch app' })).toBeDisabled()
      act(() => { output()!.focus() })
      expect(output()).toHaveFocus()

      act(() => { deliver!({ type: 'session:joined', sessionId: 'mine', capabilities: ['app-logs'] }) })

      expect(screen.queryByRole('region', { name: 'App logs' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus()
    })

    it('falls back to the first enabled toolbar control when Launch is not mounted', () => {
      // No buildId: Launch app is not rendered, while a watched app still opens the log box.
      render(<DeviceViewer sessionId="mine" deviceId="dev-1" />)
      act(() => { deliver!({ type: 'session:joined', sessionId: 'mine', capabilities: ['app-logs', 'app-log-watch'] }) })
      act(() => { deliver!({ type: 'device:ready', sessionId: 'mine', payload: { deviceId: 'dev-1' } }) })
      act(() => { deliver!({ type: 'session:chrome', sessionId: 'mine', payload: CHROME }) })
      act(() => { deliver!({ type: 'app:log:run', sessionId: 'mine', watchId: 'w', event: 'started', pid: 42 }) })
      flushFrames()

      expect(screen.queryByRole('button', { name: 'Launch app' })).toBeNull()
      act(() => { output()!.focus() })
      expect(output()).toHaveFocus()

      act(() => { deliver!({ type: 'session:terminated', sessionId: 'mine', reason: 'agent-disconnected' }) })

      expect(screen.queryByRole('region', { name: 'App logs' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus()
    })

    it('does not steal focus from another control when the log box closes on launch error', () => {
      installed()
      const requestId = launch()
      const rotate = screen.getByRole('button', { name: 'Rotate the device' })
      // Focus visits the log box first and then moves away, so a stale focus record would also be caught.
      act(() => {
        output()!.focus()
        rotate.focus()
      })
      expect(rotate).toHaveFocus()

      act(() => {
        deliver!({ type: 'app:launch-error', sessionId: 'mine', requestId, message: 'not installed' })
      })

      expect(screen.queryByRole('region', { name: 'App logs' })).toBeNull()
      expect(rotate).toHaveFocus()
    })

    it('does not steal focus from outside the log box on re-join, termination, or replay clear', async () => {
      send.mockReturnValue(true)
      render(<DeviceViewer sessionId="mine" deviceId="dev-1" buildId={7} capturingSteps />)
      act(() => { deliver!({ type: 'session:joined', sessionId: 'mine', capabilities: ['app-logs'] }) })
      act(() => { deliver!({ type: 'device:ready', sessionId: 'mine', payload: { deviceId: 'dev-1' } }) })
      act(() => {
        deliver!({ type: 'app:install-done', sessionId: 'mine', requestId: sent('app:install').requestId })
        deliver!({ type: 'session:chrome', sessionId: 'mine', payload: CHROME })
      })
      const tap = await openCaptureTap()
      const rotate = screen.getByRole('button', { name: 'Rotate the device' })

      const triggers: Array<() => void> = [
        () => deliver!({ type: 'session:joined', sessionId: 'mine', capabilities: ['app-logs'] }),
        () => deliver!({ type: 'session:terminated', sessionId: 'mine', reason: 'agent-disconnected' }),
        () => tap.send({ type: 'app:launch', sessionId: 'mine', requestId: 'replay-1', buildId: 7 }),
        () => tap.send({ type: 'app:clear-state', sessionId: 'mine', requestId: 'replay-2', payload: { bundleId: 'com.example.app' } }),
      ]
      for (const trigger of triggers) {
        const launchId = launch()
        act(() => { deliver!({ type: 'app:launch-done', sessionId: 'mine', requestId: launchId }) })
        // Focus was inside the log box first, then moved elsewhere — proves moving out clears the record.
        act(() => {
          output()!.focus()
          rotate.focus()
        })
        expect(rotate).toHaveFocus()

        act(trigger)

        expect(screen.queryByRole('region', { name: 'App logs' })).toBeNull()
        expect(rotate).toHaveFocus()
      }
    })

    it('does not reclaim focus after the user blurred out of the log box before it closed', async () => {
      installed()
      const requestId = launch()
      const box = output()!
      act(() => { box.focus() })
      expect(box).toHaveFocus()
      act(() => { box.blur() })
      // Wait for the focusout microtask (Safari/Firefox click on a non-focusing button outside the box).
      await act(async () => { await Promise.resolve() })
      expect(document.body).toHaveFocus()

      act(() => {
        deliver!({ type: 'app:launch-error', sessionId: 'mine', requestId, message: 'not installed' })
      })

      expect(screen.queryByRole('region', { name: 'App logs' })).toBeNull()
      expect(document.body).toHaveFocus()
    })
  })
})

