import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { BreadcrumbProvider } from '@/hooks/useBreadcrumb'
import type { BrowserInbound, SessionInfo } from '@/lib/types'
import { withQuery } from './withQuery'

// #979: an overloaded Mac card must keep a name, a role and a reason for keyboard and screen reader users. The
// mocks are `QASession.deviceList.test.tsx`'s.
const { send } = vi.hoisted(() => ({ send: vi.fn() }))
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
vi.mock('@/components/DeviceViewer', () => ({ DeviceViewer: () => <div /> }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

const { QASession } = await import('../pages/QASession')

const REASON = 'This Mac is currently overloaded. Try again later.'
const listing = (overloaded: boolean): SessionInfo[] => [{
  agentName: 'studio-mac', agentKey: 'mac-1', platform: 'ios', capabilities: [],
  admission: { booting: false, overloaded, memoryRefuses: [] },
  devices: [{ id: 'a', name: 'iPhone 15', platform: 'ios', status: 'shutdown', osVersion: 'iOS 18.3', sessionId: 's-a', busy: false }],
}]

beforeEach(() => {
  send.mockClear()
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    if (String(url).endsWith('/api/v1/auth/me')) return new Response(JSON.stringify({ id: 1, email: 'a@example.test', role: 'QA' }))
    return new Response(JSON.stringify({ ok: true }))
  })
})
afterEach(() => { vi.restoreAllMocks() })

async function showMacs(sessions: SessionInfo[]) {
  const user = userEvent.setup()
  render(withQuery(
    <MemoryRouter initialEntries={['/qa?id=7']}>
      <BreadcrumbProvider><QASession /></BreadcrumbProvider>
    </MemoryRouter>,
  ))
  await vi.waitFor(() => expect(deliver).not.toBeNull())
  await act(async () => { deliver!({ type: 'agents:listed', sessions }) })
  const cards = await screen.findAllByRole('button', { name: /studio-mac/ })
  return { user, card: cards[0], cards }
}

describe('QASession — an overloaded Mac card (#979)', () => {
  it('stays a named button that says why it cannot be picked', async () => {
    const { card } = await showMacs(listing(true))
    expect(card).not.toBeDisabled()
    expect(card).toHaveAttribute('aria-disabled', 'true')
    expect(card).toHaveAccessibleDescription(REASON)
  })

  it('takes focus without a nameless wrapper stop', async () => {
    const { user, card } = await showMacs(listing(true))
    await user.tab()
    expect(document.activeElement).toBe(card)
    expect(card.parentElement).not.toHaveAttribute('tabindex')
  })

  it('describes two Macs with the same name by their own elements', async () => {
    // The second key has a space, which would split `aria-describedby` into two ids.
    const { cards } = await showMacs([...listing(true), { ...listing(true)[0], agentKey: 'mac 2' }])
    expect(cards).toHaveLength(2)
    for (const card of cards) expect(card).toHaveAccessibleDescription(REASON)
    const ids = cards.map((card) => card.getAttribute('aria-describedby'))
    expect(new Set(ids).size).toBe(2)
  })

  it('keeps the descriptions apart when two keys differ only by a space', async () => {
    const { cards } = await showMacs([
      { ...listing(true)[0], agentKey: 'mac-2' }, { ...listing(true)[0], agentKey: 'mac 2' },
    ])
    const ids = cards.map((card) => card.getAttribute('aria-describedby'))
    expect(new Set(ids).size).toBe(2)
  })

  it('says the reason once while the tooltip is open', async () => {
    const { user, card } = await showMacs(listing(true))
    await user.tab()
    expect(await screen.findByRole('tooltip')).toHaveTextContent(REASON)
    expect(document.activeElement).toBe(card)
    expect(card).toHaveAccessibleDescription(REASON)
  })

  it('points at no missing tooltip when a Mac that is not overloaded takes focus', async () => {
    const { user, card } = await showMacs(listing(false))
    await user.tab()
    expect(document.activeElement).toBe(card)
    expect(card).not.toHaveAttribute('aria-describedby')
  })

  it('does not select the Mac when it is clicked', async () => {
    const { user, card } = await showMacs(listing(true))
    await user.click(card)
    expect(screen.getByRole('heading', { name: 'Select Mac' })).toBeInTheDocument()
  })

  it('selects a Mac that is not overloaded', async () => {
    const { user, card } = await showMacs(listing(false))
    expect(card).not.toHaveAttribute('aria-disabled')
    expect(card).not.toHaveAccessibleDescription(REASON)
    await user.click(card)
    expect(screen.queryByRole('heading', { name: 'Select Mac' })).not.toBeInTheDocument()
  })

  it('keeps keyboard focus on the same Mac when the list reorders two Macs with the same name', async () => {
    const overloaded = { ...listing(true)[0], agentKey: 'mac-1' }
    const free = { ...listing(false)[0], agentKey: 'mac-2' }
    const { user } = await showMacs([overloaded, free])
    await user.tab()
    expect(document.activeElement).toHaveAttribute('aria-disabled', 'true')
    await act(async () => { deliver!({ type: 'agents:listed', sessions: [free, overloaded] }) })
    expect(document.activeElement).toHaveAttribute('aria-disabled', 'true')
    expect(document.activeElement).toHaveAccessibleDescription(REASON)
  })
})
