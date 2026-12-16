import { StrictMode } from 'react'
import { createPortal } from 'react-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { BreadcrumbProvider, useBreadcrumb } from '@/hooks/useBreadcrumb'
import type { BrowserInbound, DeviceSummary, SessionInfo } from '@/lib/types'
import { withQuery } from './withQuery'

// #1234: where keyboard focus goes when the page swaps what its main region shows — above all when a session ends and
// the whole viewer unmounts under the focused control. The socket and the viewer are stand-ins, as in
// `QASession.resume.test.tsx`; the viewer's stand-in carries a control of its own and one in a portal, the way the
// real toolbar's menus render.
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
vi.mock('@/components/DeviceViewer', () => ({
  DeviceViewer: (props: NonNullable<typeof viewer>) => {
    viewer = props
    return (
      <div data-testid="viewer">
        <button>Launch app</button>
        {createPortal(<button>Toolbar menu item</button>, document.body)}
      </div>
    )
  },
}))
vi.mock('sonner', () => ({ toast }))

const { QASession } = await import('../pages/QASession')

function Crumbs() { return <nav>{useBreadcrumb().node}</nav> }

const device = (over: Partial<DeviceSummary> = {}): DeviceSummary =>
  ({ id: 'dev-a', name: 'iPhone 17 Pro', platform: 'ios', status: 'booted', osVersion: 'iOS 26', sessionId: 'sess-a', busy: false, ...over })
const listing = (...devices: DeviceSummary[]): SessionInfo[] => [{
  agentName: 'studio-mac', platform: 'ios', capabilities: [], admission: { booting: false, overloaded: false, memoryRefuses: [] }, devices,
}]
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
  send.mockClear(); viewer = null; deliver = null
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

  it('leaves focus that was outside the viewer where it was', async () => {
    await inSession()
    const outside = screen.getByRole('button', { name: 'Outside' })
    outside.focus()
    await ended('agent-disconnected')

    expect(screen.queryByTestId('viewer')).toBeNull()
    expect(document.activeElement).toBe(outside)
  })

  // A Mac that went away with the session leaves nothing to land on, and the page does not park focus on a heading
  // (`useFocusAfterSwap`'s JSDoc): it stays on `body`, as before.
  it('has nowhere to put it when no Mac is listed', async () => {
    await inSession()
    await listed([])
    screen.getByRole('button', { name: 'Launch app' }).focus()
    await ended('agent-disconnected')

    expect(document.activeElement).toBe(document.body)
  })

  // A resume whose join met the session still held goes back to waiting, and the wait's banner is what is left to act on.
  it('ends on the wait banner\'s Cancel when a resumed join meets the session still held', async () => {
    await open('?id=7&session=sess-a&device=dev-a')
    await listed(listing(device({ resumable: true, releasedAgoMs: 500, waiting: { user: 'me@x', name: 'Me', remainingMs: 200_000, yours: true } })))
    expect(viewer?.sessionId).toBe('sess-a')
    screen.getByRole('button', { name: 'Launch app' }).focus()
    await ended('busy-elsewhere')
    await listed(listing(device({ busy: true, heldBySelf: true })))

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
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

  it('moves from a picked device into the viewer', async () => {
    await inSession()

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Launch app' }))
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
