import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, act, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { BrowserToRelay } from '@tapflowio/protocol'
import { BreadcrumbProvider } from '@/hooks/useBreadcrumb'
import type { BrowserInbound, SessionInfo } from '@/lib/types'
import type { MachineTouch } from '@/lib/touchMarks'
import { withQuery } from './withQuery'

/**
 * **The AI session watch page: watching an agent's device, read-only.** What matters most is what these pages
 * never send — a watch page that sent `device:shutdown` or `session:start` could end or take the session an
 * agent is in the middle of — and that a watch, once ended, stays ended across a reconnect.
 */
const { send, relay } = vi.hoisted(() => ({
  send: vi.fn<(msg: BrowserToRelay) => void>(),
  relay: { deliver: null as ((msg: BrowserInbound) => void) | null, setConnected: null as ((c: boolean) => void) | null },
}))

vi.mock('@/hooks/useRelay', async () => {
  const React = await import('react')
  return {
    useRelay: (onMessage: (msg: BrowserInbound) => void) => {
      const [connected, setConnected] = React.useState(true)
      relay.deliver = onMessage
      relay.setConnected = setConnected
      return { send, connected }
    },
  }
})
vi.mock('@/components/device/WatchedDevice', () => ({
  WatchedDevice: ({ platform, touch }: { platform: string; touch?: MachineTouch | null }) => (
    <div
      data-testid="watched-device" data-platform={platform}
      data-touch={touch === undefined ? 'none' : touch === null ? '' : touch.kind === 'tap' ? `tap:${touch.point.x},${touch.point.y}` : 'swipe'}
    />
  ),
}))

const { AISessionWatch } = await import('../pages/AISessionWatch')

const AGENTS: SessionInfo[] = [{
  agentName: 'studio-mac', platform: 'ios', capabilities: [], admission: { booting: false, overloaded: false, memoryRefuses: [] },
  devices: [
    { id: 'dev-a', name: 'iPhone 15', platform: 'ios', status: 'booted', osVersion: 'iOS 18.3', sessionId: 'sess-a', busy: true, holder: { kind: 'mcp', user: 'qa@example.test' } },
    { id: 'dev-b', name: 'iPhone SE', platform: 'ios', status: 'booted', osVersion: 'iOS 18.3', sessionId: 'sess-b', busy: true },
    { id: 'dev-c', name: 'iPhone 14', platform: 'ios', status: 'shutdown', osVersion: 'iOS 18.3', sessionId: 'sess-c', busy: false },
  ],
}]

const sentTypes = () => send.mock.calls.map(([m]) => m.type)

function renderAt(path: string) {
  return render(withQuery(
    <MemoryRouter initialEntries={[path]}>
      <BreadcrumbProvider>
        <Routes>
          <Route path="/automation/sessions/:sessionId" element={<AISessionWatch />} />
        </Routes>
      </BreadcrumbProvider>
    </MemoryRouter>,
  ))
}

const deliver = async (msg: BrowserInbound) => { await act(async () => { relay.deliver!(msg) }) }
const reconnect = async () => {
  await act(async () => { relay.setConnected!(false) })
  await act(async () => { relay.setConnected!(true) })
}

beforeEach(() => {
  send.mockClear()
  relay.deliver = null
  relay.setConnected = null
})

// A2: what the agent does, as it does it — a list beside the device and a mark on it.
describe('the watch page\'s actions', () => {
  const action = (a: Record<string, unknown>, at = 1_700_000_000_000) =>
    deliver({ type: 'watch:action', sessionId: 'sess-a', at, action: a } as BrowserInbound)

  it('lists what the agent does as it happened, under the step it belongs to, and hands its latest touch to the device', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    expect(screen.getByText(/Nothing yet/)).toBeTruthy()
    await action({ kind: 'label', label: 'step 3: tapOn("Sign in")' })
    await action({ kind: 'tap', x: 0.5, y: 0.8 })
    await action({ kind: 'type', chars: 8 })
    // The step is a row that opens onto its actions; the latest step is open.
    const step = screen.getByRole('button', { name: 'step 3: tapOn("Sign in")' })
    expect(step.getAttribute('aria-expanded')).toBe('true')
    const inside = within(document.getElementById(step.getAttribute('aria-controls')!)!).getAllByRole('listitem')
    expect(inside.map((li) => li.textContent)).toEqual(['Tap at 50%, 80%', 'Typed 8 characters'])
    // The time is there for whoever asks, not on every line.
    expect(inside[0]!.firstElementChild!.getAttribute('title')).toMatch(/\d/)
    expect(screen.getByRole('heading', { name: 'Agent activity' })).toBeTruthy()
    // The latest touch is handed to the device to play; how long it shows is the touch marks' own timing.
    expect(screen.getByTestId('watched-device').dataset.touch).toBe('tap:0.5,0.8')
  })

  it('opens every step, and keeps one someone closed closed', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await action({ kind: 'label', label: 'step 1: tapOn("A")' })
    await action({ kind: 'tap', x: 0.1, y: 0.1 })
    await action({ kind: 'label', label: 'step 2: tapOn("B")' })
    await action({ kind: 'tap', x: 0.2, y: 0.2 })
    const first = screen.getByRole('button', { name: 'step 1: tapOn("A")' })
    expect(first.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Tap at 10%, 10%')).toBeTruthy()
    await act(async () => { first.click() })
    expect(screen.queryByText('Tap at 10%, 10%')).toBeNull()
    await action({ kind: 'label', label: 'step 3: tapOn("C")' })
    expect(screen.getByRole('button', { name: 'step 1: tapOn("A")' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('button', { name: 'step 2: tapOn("B")' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('keeps the last picture and the activity once the watch ends', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await action({ kind: 'label', label: 'step 1: launchApp' })
    await action({ kind: 'launch' })
    await deliver({ type: 'watch:ended', sessionId: 'sess-a', reason: 'session-ended' })
    expect(screen.getByTestId('watched-device')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'step 1: launchApp' })).toBeTruthy()
    expect(screen.getByText('Launched the app')).toBeTruthy()
  })

  it('ignores another session\'s actions', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await deliver({ type: 'watch:action', sessionId: 'sess-b', at: 1, action: { kind: 'tap', x: 0.1, y: 0.1 } } as BrowserInbound)
    expect(screen.getByText(/Nothing yet/)).toBeTruthy()
  })

  it('keeps the last hundred', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    for (let i = 0; i < 105; i++) await action({ kind: 'key', key: `F${i}` })
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(100)
    expect(screen.getByText('Key F104')).toBeTruthy()
    expect(screen.queryByText('Key F4')).toBeNull()
  })
})

describe('the watch page', () => {
  it('asks to watch, and sends nothing that would join, boot or shut the device down', async () => {
    renderAt('/automation/sessions/sess-a')
    await vi.waitFor(() => expect(sentTypes()).toContain('watch:start'))
    expect(send).toHaveBeenCalledWith({ type: 'watch:start', sessionId: 'sess-a' })
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await deliver({ type: 'device:ready', payload: { deviceId: 'dev-a' } })
    await reconnect()
    expect(sentTypes().filter((t) => t === 'watch:start')).toHaveLength(2)
    expect(sentTypes().filter((t) => t === 'session:start' || t.startsWith('device:'))).toEqual([])
  })

  it('names the device and who is driving it', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'agents:listed', sessions: AGENTS })
    expect(await screen.findByRole('heading', { name: 'iPhone 15' })).toBeTruthy()
    expect(screen.getByText('AI agent · qa@example.test')).toBeTruthy()
  })

  // Mutation: let a reconnect start a new watch. The relay ended it because the session became someone
  // else's — a fresh watch would be refused at best.
  it('stays ended across a reconnect', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await deliver({ type: 'watch:ended', sessionId: 'sess-a', reason: 'holder-changed' })
    expect(screen.getByRole('status').textContent).toBe('Someone else picked up this device, so the watch ended.')
    // The last picture stays to be looked at (no frames come any more); the activity beside it stays too.
    expect(screen.getByTestId('watched-device')).toBeTruthy()
    send.mockClear()
    await reconnect()
    expect(sentTypes()).not.toContain('watch:start')
  })

  it('says why a watch was refused', async () => {
    renderAt('/automation/sessions/sess-b')
    await deliver({ type: 'watch:refused', sessionId: 'sess-b', reason: 'session-not-found', message: 'x' })
    expect(screen.getByRole('status').textContent).toBe('This session has ended.')
  })

  it('keeps the picture when the agent disconnects, and says so', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await deliver({ type: 'device:ready', payload: { deviceId: 'dev-a' } })
    await deliver({ type: 'watch:holder-left', sessionId: 'sess-a' })
    // A foldable re-sends its chrome on a screen change whoever holds it; that is not the holder coming back.
    await deliver({ type: 'session:chrome', sessionId: 'sess-a', payload: { buttons: [], streamType: 'h264', screenWidth: 1080, screenHeight: 2400 } })
    expect(screen.getByRole('status').textContent).toBe('The AI client disconnected. The device stays as it was until it comes back.')
    expect(screen.getByTestId('watched-device')).toBeTruthy()
  })

  // The relay says nothing to watchers when the same client re-joins, and a booted device sends no chrome or
  // ready — the listing naming a live holder is what says it is back. Mutation: drop that branch.
  it('clears the disconnect notice once the listing shows the driver back', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await deliver({ type: 'device:ready', payload: { deviceId: 'dev-a' } })
    await deliver({ type: 'watch:holder-left', sessionId: 'sess-a' })
    await deliver({ type: 'agents:listed', sessions: AGENTS })
    expect(screen.getByRole('status').textContent).toBe('Watching. Nothing you do here reaches the device.')
  })

  // The driver's name sits mid-sentence. Lowercasing the label printed "ai agent". Mutation: put back
  // `holderKindLabel(...).toLowerCase()` in AISessionWatch.
  it('names an MCP driver as an AI agent inside a sentence', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await deliver({ type: 'agents:listed', sessions: AGENTS })
    expect(screen.getByRole('status').textContent).toBe('Waiting for the AI agent to start the device.')
  })

  it('ignores what another session says', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await deliver({ type: 'watch:ended', sessionId: 'other', reason: 'session-ended' })
    expect(screen.getByTestId('watched-device')).toBeTruthy()
  })
})

// v0.35.0 E2E: a watch page opened before the agent connected said the device was not driven by one and stayed so after
// the agent connected, until reloaded. The agent hands its person the link on `connect_device`, and the page may be open
// already from an earlier connect. "Not driven yet" is now a wait, not an end.
describe('the watch page opened before an AI client connects', () => {
  const listing = (holder: boolean): BrowserInbound => ({
    type: 'agents:listed',
    sessions: [{ ...AGENTS[0]!, devices: AGENTS[0]!.devices.map((d) => d.sessionId !== 'sess-b' ? d
      : { ...d, ...(holder ? { holder: { kind: 'mcp' as const, user: 'qa@example.test' } } : {}) }) }],
  })
  const watchStarts = () => sentTypes().filter((t) => t === 'watch:start').length

  // Mutation: keep `not-watchable` final (drop it from the wait) — no second watch:start goes.
  it('waits for one, and starts watching once the listing shows it driving the device', async () => {
    renderAt('/automation/sessions/sess-b')
    await vi.waitFor(() => expect(watchStarts()).toBe(1))
    await deliver({ type: 'watch:refused', sessionId: 'sess-b', reason: 'not-watchable', message: 'x' })
    expect(screen.getByRole('status').textContent).toBe('No AI agent is driving this device yet. This page starts watching when one connects.')
    expect(screen.queryByTestId('watched-device')).toBeNull()
    // A listing without a holder changes nothing.
    await deliver(listing(false))
    expect(watchStarts()).toBe(1)
    await deliver(listing(true))
    expect(watchStarts()).toBe(2)
    expect(send).toHaveBeenLastCalledWith({ type: 'watch:start', sessionId: 'sess-b' })
    // Asked once: a listing that comes before the answer does not ask again.
    await deliver(listing(true))
    expect(watchStarts()).toBe(2)
    await deliver({ type: 'watch:started', sessionId: 'sess-b' })
    expect(screen.getByRole('status').textContent).toBe('Waiting for the AI agent to start the device.')
    expect(screen.getByTestId('watched-device')).toBeTruthy()
  })

  it('waits again when the client it saw is gone by the time the relay answers', async () => {
    renderAt('/automation/sessions/sess-b')
    await deliver({ type: 'watch:refused', sessionId: 'sess-b', reason: 'not-watchable', message: 'x' })
    await deliver(listing(true))
    await deliver({ type: 'watch:refused', sessionId: 'sess-b', reason: 'not-watchable', message: 'x' })
    expect(screen.getByRole('status').textContent).toMatch(/^No AI agent is driving this device yet/)
    // Not on the listing it already asked on. Mutation: drop `askedOn` — it asks again at once, and on every refusal.
    expect(watchStarts()).toBe(2)
    send.mockClear()
    await deliver(listing(true))
    expect(watchStarts()).toBe(1)
  })

  it('asks again on a reconnect while it waits', async () => {
    renderAt('/automation/sessions/sess-b')
    await deliver({ type: 'watch:refused', sessionId: 'sess-b', reason: 'not-watchable', message: 'x' })
    send.mockClear()
    await reconnect()
    expect(watchStarts()).toBe(1)
    // The relay answers the listing asked with it first, and it can name the agent that connected meanwhile: that is the
    // same ask, not a second. Mutation: leave the phase refused on the reconnect's ask.
    await deliver(listing(true))
    expect(watchStarts()).toBe(1)
    expect(screen.getByRole('status').textContent).toBe('Connecting…')
  })

  // Mutation: poll at 10 s while waiting — the agent's person waits up to 10 s for a page they opened to start.
  it('reads the listing every 3 seconds while it waits, and every 10 once it watches', async () => {
    vi.useFakeTimers()
    try {
      renderAt('/automation/sessions/sess-b')
      await deliver({ type: 'watch:refused', sessionId: 'sess-b', reason: 'not-watchable', message: 'x' })
      send.mockClear()
      await act(async () => { vi.advanceTimersByTime(3_000) })
      expect(sentTypes()).toEqual(['agents:list'])
      await deliver({ type: 'watch:started', sessionId: 'sess-b' })
      send.mockClear()
      await act(async () => { vi.advanceTimersByTime(9_000) })
      expect(sentTypes()).toEqual([])
      await act(async () => { vi.advanceTimersByTime(1_000) })
      expect(sentTypes()).toEqual(['agents:list'])
    } finally {
      vi.useRealTimers()
    }
  })

  // The other refusals are not waits: the session is gone, this page may not watch, or there is no room.
  it('stays refused for any other reason, whatever the listing and a reconnect say', async () => {
    renderAt('/automation/sessions/sess-b')
    await deliver({ type: 'watch:refused', sessionId: 'sess-b', reason: 'watchers-full', message: 'x' })
    send.mockClear()
    await deliver(listing(true))
    await reconnect()
    expect(watchStarts()).toBe(0)
  })
})

// #1400: an MCP capture's Verify is its own row, set apart from what the agent did itself, with its result and, when it
// passed, its YAML for as long as the page is open.
describe('the watch page\'s capture phases', () => {
  const action = (a: Record<string, unknown>) =>
    deliver({ type: 'watch:action', sessionId: 'sess-a', at: 1_700_000_000_000, action: a } as BrowserInbound)
  const phase = (p: Record<string, unknown>) =>
    deliver({ type: 'watch:capture-phase', sessionId: 'sess-a', at: 1_700_000_000_000, phase: p } as BrowserInbound)
  const YAML = 'name: login\nsteps:\n  - launchApp\n'

  async function passedVerify() {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await action({ kind: 'tap', x: 0.5, y: 0.5 })
    await phase({ kind: 'verify-start', attempt: 1, name: 'Log in' })
    await action({ kind: 'label', label: 'Verify: reset the device' })
    await action({ kind: 'clear-state' })
    await action({ kind: 'label', label: 'step 1: launchApp' })
    await action({ kind: 'launch' })
    await phase({ kind: 'verify-end', attempt: 1, result: 'passed', yaml: YAML })
  }

  it('shows the page as before while no Verify has been seen', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await action({ kind: 'tap', x: 0.5, y: 0.5 })
    expect(screen.queryByRole('button', { name: /^Test/ })).toBeNull()
    expect(screen.getByText('Tap at 50%, 50%')).toBeTruthy()
  })

  it('sets the agent\'s actions apart as Test from the first one while a capture is open', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a', capturing: true })
    await action({ kind: 'tap', x: 0.5, y: 0.5 })
    const test = screen.getByRole('button', { name: /^Test/ })
    expect(test.getAttribute('aria-expanded')).toBe('true')
    expect(within(document.getElementById(test.getAttribute('aria-controls')!)!).getByText('Tap at 50%, 50%')).toBeTruthy()
  })

  it('starts the Test when a capture opens mid-watch, and keeps it when the capture closes', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a', capturing: false })
    await action({ kind: 'tap', x: 0.5, y: 0.5 })
    expect(screen.queryByRole('button', { name: /^Test/ })).toBeNull()
    await deliver({ type: 'watch:capturing', sessionId: 'sess-a', capturing: true })
    expect(screen.getByRole('button', { name: /^Test/ })).toBeTruthy()
    await deliver({ type: 'watch:capturing', sessionId: 'sess-a', capturing: false })
    expect(screen.getByRole('button', { name: /^Test/ })).toBeTruthy()
  })

  it('folds the agent\'s own actions into Test, and puts the Verify\'s steps and result under it', async () => {
    await passedVerify()
    const test = screen.getByRole('button', { name: /^Test/ })
    // A Verify came after it, so the Test is closed and the result is what shows.
    expect(test.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Tap at 50%, 50%')).toBeNull()
    const verify = screen.getByRole('button', { name: /Verify · try 1 · Log in.*Passed/ })
    expect(verify.getAttribute('aria-expanded')).toBe('true')
    const inside = within(document.getElementById(verify.getAttribute('aria-controls')!)!)
    expect(inside.getByRole('button', { name: 'Verify: reset the device' })).toBeTruthy()
    expect(inside.getByText('Cleared the app\'s data')).toBeTruthy()
    expect(inside.getByText('log-in.yaml')).toBeTruthy()
    expect(inside.getByText('Available while this page is open.')).toBeTruthy()
    // Opening the Test again shows what the agent did.
    await act(async () => { test.click() })
    expect(screen.getByText('Tap at 50%, 50%')).toBeTruthy()
  })

  it('downloads the YAML it was given, as it was given', async () => {
    await passedVerify()
    const blobs: Blob[] = []
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blobs.push(b as Blob); return 'blob:x' })
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      await act(async () => { screen.getByRole('button', { name: 'Download' }).click() })
      expect(await blobs[0]!.text()).toBe(YAML)
      expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('log-in.yaml')
    } finally {
      create.mockRestore(); revoke.mockRestore(); click.mockRestore()
    }
  })

  it('selects the YAML for a manual copy where the page has no clipboard', async () => {
    await passedVerify()
    const had = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    try {
      await act(async () => { screen.getByRole('button', { name: 'Copy YAML' }).click() })
      const area = screen.getByRole('textbox', { name: 'log-in.yaml contents' }) as HTMLTextAreaElement
      expect(area.value).toBe(YAML)
      expect(document.activeElement).toBe(area)
      expect(screen.getByText(/cannot reach the clipboard/)).toBeTruthy()
      // Clicked again after the selection was lost, it selects the YAML again.
      const copyButton = screen.getByRole('button', { name: 'Copy YAML' })
      copyButton.focus()
      await act(async () => { copyButton.click() })
      expect(document.activeElement).toBe(area)
    } finally {
      if (had) Object.defineProperty(navigator, 'clipboard', had)
      else delete (navigator as { clipboard?: unknown }).clipboard
    }
  })

  it('says where a failed Verify stopped, and offers no YAML', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await phase({ kind: 'verify-start', attempt: 2, name: 'Log in' })
    await action({ kind: 'label', label: 'step 3: tapOn(id="email")' })
    await phase({ kind: 'verify-end', attempt: 2, result: 'failed', stage: 'step', step: 3, reason: 'tapOn(id="email")' })
    expect(screen.getByRole('button', { name: /Verify · try 2 · Log in.*Failed at step 3/ })).toBeTruthy()
    expect(screen.getByText('Step 3: tapOn(id="email")')).toBeTruthy()
    expect(screen.getByText(/No YAML/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull()
    // What the agent does after it is the agent's again, not the Verify's last step's.
    await action({ kind: 'tap', x: 0.2, y: 0.2 })
    const verify = screen.getByRole('button', { name: /Verify · try 2/ })
    const inside = document.getElementById(verify.getAttribute('aria-controls')!)!
    expect(within(inside).queryByText('Tap at 20%, 20%')).toBeNull()
    expect(screen.getByRole('button', { name: /^Test/ }).getAttribute('aria-expanded')).toBe('true')
  })

  it('shows no step of a finished Verify as still running', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await phase({ kind: 'verify-start', attempt: 1, name: 'Log in' })
    await action({ kind: 'label', label: 'step 1: launchApp' })
    await action({ kind: 'launch' })
    const spins = () => screen.getByRole('button', { name: 'step 1: launchApp' }).querySelector('.motion-safe\\:animate-spin')
    expect(spins()).not.toBeNull()
    await phase({ kind: 'verify-end', attempt: 1, result: 'failed', stage: 'step', step: 1, reason: 'launchApp' })
    expect(spins()).toBeNull()
  })

  it('keeps focus on the latest Test when another Verify starts after it', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await phase({ kind: 'verify-start', attempt: 1, name: 'Log in' })
    await phase({ kind: 'verify-end', attempt: 1, result: 'failed', stage: 'error', reason: 'x' })
    await action({ kind: 'tap', x: 0.2, y: 0.2 })
    const test = screen.getByRole('button', { name: /^Test/ })
    test.focus()
    await phase({ kind: 'verify-start', attempt: 2, name: 'Log in' })
    expect(document.activeElement).toBe(test)
    expect(test.isConnected).toBe(true)
  })

  it('ends a Verify whose holder left without an end, rather than leaving it running', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await phase({ kind: 'verify-start', attempt: 1, name: 'Log in' })
    expect(screen.getByRole('button', { name: /Verify · try 1 · Log in.*Running/ })).toBeTruthy()
    await deliver({ type: 'watch:holder-left', sessionId: 'sess-a' })
    expect(screen.getByRole('button', { name: /Verify · try 1 · Log in.*Ended without a result/ })).toBeTruthy()
    // A later Verify is a row of its own. (A late end for attempt 1 would replace that row's "Ended without a result".)
    await phase({ kind: 'verify-start', attempt: 2, name: 'Log in' })
    await phase({ kind: 'verify-end', attempt: 2, result: 'passed', yaml: YAML })
    expect(screen.getByRole('button', { name: /Verify · try 2 · Log in.*Passed/ })).toBeTruthy()
  })

  it('ends a Verify left open across a reconnect, and keeps the Test after it out of that Verify', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await phase({ kind: 'verify-start', attempt: 1, name: 'Log in' })
    await reconnect()
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    expect(screen.getByRole('button', { name: /Verify · try 1 · Log in.*Ended without a result/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Running/ })).toBeNull()
    await action({ kind: 'tap', x: 0.5, y: 0.5 })
    expect(screen.getByRole('button', { name: /^Test/ })).toBeTruthy()
  })

  it('names the device a Verify ran on when it was not this one', async () => {
    renderAt('/automation/sessions/sess-a')
    await deliver({ type: 'watch:started', sessionId: 'sess-a' })
    await phase({ kind: 'verify-start', attempt: 1, name: 'Log in', on: 'Pixel 9' })
    await phase({ kind: 'verify-end', attempt: 1, result: 'passed', yaml: YAML, on: 'Pixel 9' })
    expect(screen.getByRole('button', { name: /Passed on Pixel 9/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Download' })).toBeTruthy()
  })

  it('keeps a passed Verify\'s YAML when a hundred actions have come after it', async () => {
    await passedVerify()
    for (let i = 0; i < 120; i++) await action({ kind: 'tap', x: 0.1, y: 0.1 })
    expect(screen.getByRole('button', { name: 'Download' })).toBeTruthy()
  })
})
