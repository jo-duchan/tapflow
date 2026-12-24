import { StrictMode, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { BreadcrumbProvider, useBreadcrumb } from '@/hooks/useBreadcrumb'
import type { BrowserInbound, DeviceSummary, SessionInfo } from '@/lib/types'
import { withQuery } from './withQuery'

// #1234: where keyboard focus goes when the page swaps what its main region shows — above all when a session ends and
// the whole viewer unmounts under the focused control. The socket and the viewer are stand-ins, as in
// `QASession.resume.test.tsx`. The viewer's stand-in has the two shapes that matter here: before its stream (and while
// the agent is away) only a focusable chip that is no control, as `SimulatorInfoCard`'s Steps chip; with it, a toolbar
// control and one in a portal, the way the real toolbar's menus render.
const { send, toast } = vi.hoisted(() => ({
  send: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))
let deliver: ((msg: BrowserInbound) => void) | null = null
vi.mock('@/hooks/useRelay', () => ({
  useRelay: (onMessage: (msg: BrowserInbound) => void) => {
    deliver = onMessage
    return { send, connected: true }
  },
}))
const { BUILD } = vi.hoisted(() => ({
  BUILD: { id: 7, app_id: 3, name: 'Demo', platform: 'ios', status_label: null, version_name: '1.0', build_number: '1' },
}))
vi.mock('@/hooks/useBuildLoader', () => ({ useBuildLoader: () => ({ build: BUILD }) }))
vi.mock('@/components/SessionPanel', () => ({ SessionPanel: () => <div /> }))
let viewer: { sessionId: string; onSessionEnded?: (r: string) => void } | null = null
let streamOnMount = true
let setStream: ((on: boolean) => void) | null = null
vi.mock('@/components/DeviceViewer', () => ({
  DeviceViewer: (props: NonNullable<typeof viewer>) => {
    viewer = props
    const [stream, set] = useState(streamOnMount)
    setStream = set
    return (
      <div data-testid="viewer">
        {stream ? (
          <>
            <button>Launch app</button>
            {createPortal(<button>Toolbar menu item</button>, document.body)}
          </>
        ) : <div tabIndex={0} role="img" aria-label="Steps" />}
      </div>
    )
  },
}))
vi.mock('sonner', () => ({ toast }))

const { QASession } = await import('../pages/QASession')

function Crumbs() { return <nav>{useBreadcrumb().node}</nav> }

const device = (over: Partial<DeviceSummary> = {}): DeviceSummary =>
  ({ id: 'dev-a', name: 'iPhone 17 Pro', platform: 'ios', status: 'booted', osVersion: 'iOS 26', sessionId: 'sess-a', busy: false, ...over })
const mac = (agentName: string, devices: DeviceSummary[], overloaded = false): SessionInfo => ({
  agentName, platform: 'ios', capabilities: [], admission: { booting: false, overloaded, memoryRefuses: [] }, devices,
})
const listing = (...devices: DeviceSummary[]): SessionInfo[] => [mac('studio-mac', devices)]
const listed = (sessions: SessionInfo[]) => act(async () => { deliver!({ type: 'agents:listed', sessions }) })

async function open(search = '?id=7') {
  render(withQuery(
    <StrictMode>
      <MemoryRouter initialEntries={[`/app-center/build${search}`]}>
        <BreadcrumbProvider>
          <Crumbs />
          <button>Outside</button>
          <QASession />
        </BreadcrumbProvider>
      </MemoryRouter>
    </StrictMode>,
  ))
  await vi.waitFor(() => expect(deliver).not.toBeNull())
}

/** Into a running session the way a tester gets there: a Mac, then a device. */
async function inSession() {
  const user = userEvent.setup()
  await open()
  await listed(listing(device()))
  await user.click(await screen.findByRole('button', { name: /studio-mac/ }))
  await user.click(screen.getByRole('button', { name: /iPhone 17 Pro/ }))
  expect(viewer?.sessionId).toBe('sess-a')
  return user
}

const macCard = () => screen.getByRole('button', { name: /studio-mac/ })
const ended = (reason: string) => act(async () => { viewer!.onSessionEnded!(reason) })

beforeEach(() => {
  send.mockClear(); viewer = null; deliver = null; streamOnMount = true; setStream = null
  for (const f of Object.values(toast)) f.mockClear()
})

describe('QASession — focus when a session ends under it (#1234)', () => {
  it.each(['agent-disconnected', 'mac-overloaded', 'busy-elsewhere'])(
    'puts focus from the viewer on the first Mac after %s',
    async (reason) => {
      await inSession()
      screen.getByRole('button', { name: 'Launch app' }).focus()
      await ended(reason)

      expect(screen.queryByTestId('viewer')).toBeNull()
      expect(document.activeElement).toBe(macCard())
    },
  )

  // The toolbar's menus render in a portal under `body`: outside the region in the DOM, inside it in React's tree.
  it('counts a control in a portal the viewer opened as focus in the viewer', async () => {
    await inSession()
    screen.getByRole('button', { name: 'Toolbar menu item' }).focus()
    await ended('agent-disconnected')

    expect(document.activeElement).toBe(macCard())
  })

  // The agent going away comes first: the relay sends `session:agent-away`, the viewer drops its toolbar and focus falls
  // to `body`, and `session:terminated` follows after the grace period, with the page's device poll committing between.
  // That poll no longer lists the Mac whose agent is away (`SessionManager.list`), so focus lands on another one. Chrome
  // fires `focusout` for the removed toolbar control, which jsdom does not, so it is sent here as Chrome sends it: while
  // the control is still in the document, which is gone by the microtask that reads it.
  it('still owes focus when the agent went away first and the page committed before the end', async () => {
    await inSession()
    const launch = screen.getByRole('button', { name: 'Launch app' })
    launch.focus()
    await act(async () => {
      launch.dispatchEvent(new FocusEvent('focusout', { relatedTarget: null }))
      flushSync(() => setStream!(false))
    })
    expect(document.activeElement).toBe(document.body)
    await listed([mac('desk-mac', [device({ id: 'dev-c', name: 'iPhone 16', sessionId: 'sess-c' })])])
    await ended('agent-disconnected')

    expect(document.activeElement).toBe(screen.getByRole('button', { name: /desk-mac/ }))
  })

  // A Mac short of resources is listed with its card disabled and the card's wrapper as the stop, which says why.
  it('lands on an overloaded Mac\'s card when the session ended for the Mac running short', async () => {
    await inSession()
    await listed([mac('studio-mac', [device()], true)])
    screen.getByRole('button', { name: 'Launch app' }).focus()
    await ended('mac-overloaded')

    expect(document.activeElement?.getAttribute('tabindex')).toBe('0')
    expect(document.activeElement?.contains(macCard())).toBe(true)
  })

  // A record left from a toolbar the agent took away belongs to that session, not to the next one. Clicks that focus
  // nothing, as in Safari, so no `focusin` clears it on the way.
  it('does not carry a lost focus into the next session', async () => {
    await inSession()
    screen.getByRole('button', { name: 'Launch app' }).focus()
    await act(async () => { setStream!(false) })
    await act(async () => { screen.getByRole('button', { name: 'studio-mac' }).click() })
    await act(async () => { screen.getByRole('button', { name: /iPhone 17 Pro/ }).click() })
    expect(viewer?.sessionId).toBe('sess-a')
    expect(document.activeElement).toBe(document.body)
    await ended('agent-disconnected')

    expect(document.activeElement).toBe(document.body)
  })

  it('owes nothing once the tester moved focus elsewhere while the agent was away', async () => {
    await inSession()
    screen.getByRole('button', { name: 'Launch app' }).focus()
    await act(async () => { setStream!(false) })
    const outside = screen.getByRole('button', { name: 'Outside' })
    outside.focus()
    await ended('agent-disconnected')
    expect(document.activeElement).toBe(outside)
  })

  // Moving on is what clears it, not where focus is at the end: from there a click on nothing drops it to `body` too.
  it('owes nothing once the tester moved on, even if focus is on body by the end', async () => {
    await inSession()
    screen.getByRole('button', { name: 'Launch app' }).focus()
    await act(async () => { setStream!(false) })
    const outside = screen.getByRole('button', { name: 'Outside' })
    outside.focus()
    await act(async () => { outside.blur() })
    await ended('agent-disconnected')

    expect(document.activeElement).toBe(document.body)
  })

  // Safari and Firefox on macOS focus nothing on a click, so a click on the page drops focus to `body` with the control
  // still there. That is the tester leaving it, and the end then has no focus to give back.
  it('owes nothing once the tester left the toolbar for nothing in particular', async () => {
    await inSession()
    const launch = screen.getByRole('button', { name: 'Launch app' })
    launch.focus()
    await act(async () => { launch.blur() })
    await act(async () => { setStream!(false) })
    await ended('agent-disconnected')

    expect(document.activeElement).toBe(document.body)
  })

  // Another of the tester's sessions waiting is offered above the list; its Resume would start that session on Enter.
  it('lands on the first Mac, not on the offer of another waiting session', async () => {
    await inSession()
    const waiting = device({ id: 'dev-b', name: 'iPhone SE', sessionId: 'sess-b', resumable: true, waiting: { user: 'me@x', name: 'Me', remainingMs: 200_000, yours: true } })
    await listed(listing(device(), waiting))
    screen.getByRole('button', { name: 'Launch app' }).focus()
    await ended('agent-disconnected')

    expect(screen.getByRole('button', { name: /Resume/ })).toBeTruthy()
    expect(document.activeElement).toBe(macCard())
  })

  it('leaves focus that was outside the viewer where it was', async () => {
    await inSession()
    const outside = screen.getByRole('button', { name: 'Outside' })
    outside.focus()
    await ended('agent-disconnected')

    expect(screen.queryByTestId('viewer')).toBeNull()
    expect(document.activeElement).toBe(outside)
  })

  // A single-Mac team: the relay stops listing the Mac while it holds the session for its agent, so the list the session
  // ends back to is empty. The breadcrumb's app entry takes it, not a heading parked with `tabIndex={-1}`.
  it('goes to the breadcrumb\'s app entry when no Mac is listed', async () => {
    await inSession()
    await listed([])
    screen.getByRole('button', { name: 'Launch app' }).focus()
    await ended('agent-disconnected')

    expect(screen.getByText(/No agents available/)).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Demo' }))
  })

  // The end takes the breadcrumb's build and Mac entries with it: neither is a button once no Mac is picked.
  it.each(['studio-mac', '1.0 · build 1'])('moves focus from the breadcrumb\'s %s entry the end removes', async (name) => {
    await inSession()
    screen.getByRole('button', { name }).focus()
    await ended('agent-disconnected')

    expect(screen.queryByRole('button', { name })).toBeNull()
    expect(document.activeElement).toBe(macCard())
  })

  // No Mac card mounts here, so no tooltip's own update brings the header's along: the entry goes in time only if the
  // page renders the header inside the end's `flushSync`.
  it.each(['studio-mac', '1.0 · build 1'])('moves focus from the %s entry to the app entry when no Mac is listed', async (name) => {
    await inSession()
    await listed([])
    screen.getByRole('button', { name }).focus()
    await ended('agent-disconnected')

    expect(screen.queryByRole('button', { name })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Demo' }))
  })

  it('leaves focus on the breadcrumb\'s app entry, which the end does not remove', async () => {
    await inSession()
    const app = screen.getByRole('button', { name: 'Demo' })
    app.focus()
    await ended('agent-disconnected')

    expect(document.activeElement).toBe(app)
  })

  // A resume whose join met the session still held goes back to waiting: the Mac list first, then, once the listing
  // names the Mac again, its devices under the wait's banner, which announces itself as a status.
  it('ends on the device search when a resumed join meets the session still held', async () => {
    await open('?id=7&session=sess-a&device=dev-a')
    await listed(listing(device({ resumable: true, releasedAgoMs: 500, waiting: { user: 'me@x', name: 'Me', remainingMs: 200_000, yours: true } })))
    expect(viewer?.sessionId).toBe('sess-a')
    screen.getByRole('button', { name: 'Launch app' }).focus()
    await ended('busy-elsewhere')
    await listed(listing(device({ busy: true, heldBySelf: true })))

    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByLabelText('Search devices'))
  })
})

describe('QASession — focus across the other swaps of its main region', () => {
  it('moves from a picked Mac to the device search', async () => {
    const user = userEvent.setup()
    await open()
    await listed(listing(device()))
    await user.click(await screen.findByRole('button', { name: /studio-mac/ }))

    expect(document.activeElement).toBe(screen.getByLabelText('Search devices'))
  })

  // Before its stream the viewer offers only the Steps chip, which is no control and is replaced when the stream comes:
  // moving focus there would open its tooltip and drop focus again a moment later.
  it('does not move focus into a viewer still waiting for its stream', async () => {
    streamOnMount = false
    await inSession()

    expect(screen.getByRole('img', { name: 'Steps' })).toBeTruthy()
    expect(document.activeElement).toBe(document.body)
  })

  // The breadcrumb lives in the header, outside the region, and its entry stops being a button once it is used.
  it('moves from the breadcrumb\'s Mac entry to the device search', async () => {
    const user = await inSession()
    await user.click(screen.getByRole('button', { name: 'studio-mac' }))

    expect(screen.queryByTestId('viewer')).toBeNull()
    expect(document.activeElement).toBe(screen.getByLabelText('Search devices'))
  })

  it('moves from the breadcrumb\'s build entry to the first Mac', async () => {
    const user = await inSession()
    await user.click(screen.getByRole('button', { name: '1.0 · build 1' }))

    expect(document.activeElement).toBe(macCard())
  })

  it('moves from the breadcrumb\'s build entry to its app entry when no Mac is listed', async () => {
    const user = await inSession()
    await listed([])
    await user.click(screen.getByRole('button', { name: '1.0 · build 1' }))

    expect(screen.getByText(/No agents available/)).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Demo' }))
  })

  // A mouse click in Safari or Firefox focuses nothing, and the page then takes nothing from whatever had focus.
  it('takes no focus when the breadcrumb was clicked without being focused', async () => {
    await inSession()
    const outside = screen.getByRole('button', { name: 'Outside' })
    outside.focus()
    await act(async () => { screen.getByRole('button', { name: 'studio-mac' }).click() })

    expect(screen.queryByTestId('viewer')).toBeNull()
    expect(document.activeElement).toBe(outside)
  })
})
